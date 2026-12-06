import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import { z } from 'zod';
import type { Bus } from './bus';
import type { Config } from './config';
import { tx, type Db } from './db';
import { McpError, McpService, serverBody, serverPatch, toolPatch, type McpConfig } from './mcp';
import * as repo from './repo';
import { mapsLink } from './sms';
import { MAX_PCM_BYTES, OUT_RATE, PROMPTS, ProviderError, promptEtag, runVoicePipeline, synthesize, type FetchFn, type VoiceConfig } from './voice';
import { parseWav } from './wav';

declare module 'express-session' {
  interface SessionData { caregiverId?: number }
}
declare global {
  namespace Express {
    interface Request { deviceId?: string }
  }
}

export interface AppDeps {
  db: Db;
  bus: Bus;
  config: Pick<Config, 'sessionSecret' | 'dashboardOrigin' | 'caregiverSmsTo'> & { voice?: VoiceConfig; mcp?: McpConfig }
    & Partial<Pick<Config, 'trustProxy' | 'cookieSecure' | 'appDist' | 'nativeOrigins'>>;
  /** true when FCM push is configured (reported to the app by POST /push/register). */
  pushEnabled?: () => boolean;
  /** express-session store; defaults to MemoryStore (tests). Server passes connect-pg-simple. */
  sessionStore?: session.Store;
  /** fetch used for OpenRouter calls (tests inject a mock). */
  fetch?: FetchFn;
}

/** WAV header + a little slack for extra chunks (LIST etc.) on top of 30 s of 16 kHz mono 16-bit PCM. */
const MAX_WAV_BYTES = MAX_PCM_BYTES + 4096;
const ALERT_TYPES = new Set(['SOS', 'FALL', 'STRAP_OPEN']);
/** Event type -> alert type it cancels (state open -> cancelled, no SMS). */
const CANCELS: Record<string, string> = { FALL_CANCELLED: 'FALL', STRAP_CLOSED: 'STRAP_OPEN' };
const headerText = (s: string | null) => encodeURIComponent((s ?? '').slice(0, 1000));

export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const eventBody = z.object({
  event_id: z.uuid(),
  type: z.enum(['SOS', 'FALL', 'FALL_CANCELLED', 'HEARTBEAT', 'STRAP_OPEN', 'STRAP_CLOSED', 'VITALS', 'BATTERY_LOW', 'STANDUP_WARNING', 'MISSED_CALL']),
  value: z.number().finite().optional(),
  ts: z.iso.datetime({ offset: true }),
  mode: z.enum(['DAY', 'NIGHT', 'ALERT', 'SAFETY']).optional(),
  source: z.enum(['simulated']).optional(),
  hr: z.number().int().min(20).max(250).optional(),
  spo2: z.number().int().min(50).max(100).optional(),
  battery: z.number().int().min(0).max(100).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lon: z.number().finite().min(-180).max(180).optional(),
  fix_age_s: z.number().int().min(0).max(86400).optional(),
}).superRefine((b, ctx) => {
  if ((b.lat === undefined) !== (b.lon === undefined) || (b.fix_age_s !== undefined && b.lat === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['lat'], message: 'lat and lon must be sent together (fix_age_s only with them)' });
  }
  if (b.type === 'VITALS' && (b.hr === undefined || b.spo2 === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['hr'], message: 'VITALS requires integer hr (20..250) and spo2 (50..100)' });
  }
});
const patchDeviceBody = z.object({ language: z.enum(repo.LANGUAGES) }).strict();
const limitQuery = z.coerce.number().int().min(1).max(200).default(50);
const loginBody = z.object({ email: z.string().min(1), password: z.string().min(1), client: z.enum(['web', 'native']).optional() });
const pushRegisterBody = z.object({ token: z.string().min(1).max(4096), platform: z.enum(['android', 'ios']) });
const pushUnregisterBody = z.object({ token: z.string().min(1).max(4096) });
/** Native app bearer token lifetime (the web session cookie stays 7 days). */
export const NATIVE_TOKEN_DAYS = 30;

/** Caregiver for a native-app bearer token (valid, not revoked, not expired), or null. */
export async function caregiverByToken(q: Db['query'], raw: string): Promise<{ id: number; email: string; name: string } | null> {
  const { rows } = await q(
    `SELECT c.id, c.email, c.name FROM caregiver_tokens t JOIN caregivers c ON c.id = t.caregiver_id
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > $2`,
    [hashToken(raw), new Date()],
  );
  return rows[0] ?? null;
}

// Valid bcrypt hash used to keep login timing similar for unknown emails.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 8);

export function createApp(deps: AppDeps) {
  const { db, bus, config } = deps;
  const q = db.query.bind(db) as Db['query'];
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ?? false);
  // Web dashboard: cookies, credentialed CORS for DASHBOARD_ORIGIN only. Native app webview origins:
  // CORS without credentials (they authenticate with a bearer token, never the cookie).
  const nativeOrigins = new Set(config.nativeOrigins ?? []);
  app.use(cors((req, cb) => {
    const origin = req.headers.origin;
    if (origin && origin !== config.dashboardOrigin && nativeOrigins.has(origin)) return cb(null, { origin, credentials: false });
    cb(null, { origin: config.dashboardOrigin, credentials: true });
  }));
  app.use(express.json({ limit: '32kb' }));
  const sessionMw = session({
    store: deps.sessionStore,
    secret: config.sessionSecret,
    name: 'bindu.sid',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure ?? 'auto', maxAge: 7 * 24 * 3600 * 1000 },
  });
  app.use(sessionMw);
  // Shared with the call WebSocket upgrade handler (src/call.ts).
  app.locals.sessionMiddleware = sessionMw;
  const mcp = new McpService(q, bus, config.mcp);
  app.locals.mcp = mcp;
  if (config.mcp && !mcp.enabled) console.warn(`[mcp] ${mcp.disabledReason}`);

  const api = express.Router();

  // ---- device ingestion ----
  const deviceAuth = async (req: Request, _res: Response, next: NextFunction) => {
    const m = /^Bearer (.+)$/.exec(req.header('authorization') ?? '');
    if (!m) throw new HttpError(401, 'Missing bearer token');
    const { rows } = await q('SELECT device_id FROM device_tokens WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(m[1].trim())]);
    if (!rows[0]) throw new HttpError(401, 'Invalid or revoked token');
    req.deviceId = rows[0].device_id;
    next();
  };

  api.post('/events', deviceAuth, async (req, res) => {
    const parsed = eventBody.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid body: ' + parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
    const b = parsed.data;
    const deviceId = req.deviceId!;
    const source = b.source ?? 'device';

    const result = await tx(db, async (tq) => {
      // Check first (pg-mem mishandles ON CONFLICT DO NOTHING); the unique index still guards races.
      const existing = await tq('SELECT id FROM events WHERE device_id = $1 AND event_id = $2', [deviceId, b.event_id]);
      if (existing.rows[0]) return { duplicate: true as const };
      const ins = await tq(
        `INSERT INTO events (device_id, event_id, type, value, mode, source, device_ts, received_at, lat, lon, fix_age_s)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [deviceId, b.event_id, b.type, b.value ?? null, b.mode ?? null, source, new Date(b.ts), new Date(), b.lat ?? null, b.lon ?? null, b.fix_age_s ?? null],
      );
      const event = repo.mapEvent(ins.rows[0]);
      await tq('UPDATE devices SET last_seen = $2 WHERE id = $1', [deviceId, new Date()]);

      let vitals: repo.Vitals | null = null;
      if (b.type === 'VITALS') {
        const v = await tq(
          'INSERT INTO vitals (device_id, event_id, hr, spo2, measured_at, received_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
          [deviceId, b.event_id, b.hr, b.spo2, new Date(b.ts), new Date()],
        );
        vitals = repo.mapVitals(v.rows[0]);
      }
      const lowValue = b.type === 'BATTERY_LOW' && Number.isInteger(b.value) && b.value! >= 0 && b.value! <= 100 ? b.value : undefined;
      const battery = b.battery ?? lowValue;
      if (battery !== undefined) {
        // Keep the newest reading by device timestamp (late offline-queued events must not overwrite it).
        await tq('UPDATE devices SET battery = $2, battery_at = $3 WHERE id = $1 AND (battery_at IS NULL OR battery_at <= $3)', [deviceId, battery, new Date(b.ts)]);
      }

      const changed: number[] = [];
      if (ALERT_TYPES.has(b.type)) {
        const a = await tq(
          `INSERT INTO alerts (device_id, event_id, type, value, source, state, created_at, lat, lon, fix_age_s)
           VALUES ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9) RETURNING id`,
          [deviceId, b.event_id, b.type, b.value ?? null, source, new Date(), b.lat ?? null, b.lon ?? null, b.fix_age_s ?? null],
        );
        changed.push(a.rows[0].id);
        if (config.caregiverSmsTo) {
          let content = `Bindu ${b.type} from ${deviceId} at ${b.ts}`;
          if (b.type === 'STRAP_OPEN') {
            const d = await tq('SELECT name FROM devices WHERE id = $1', [deviceId]);
            content = `${d.rows[0]?.name || deviceId}: watch strap opened / watch removed`;
          } else if (b.lat !== undefined && b.lon !== undefined) {
            const age = b.fix_age_s !== undefined ? ` (GPS fix ${b.fix_age_s} s old)` : '';
            content += ` Location: ${mapsLink(b.lat, b.lon)}${age}`;
          }
          await tq(
            'INSERT INTO sms_outbox (alert_id, to_number, content, next_attempt_at) VALUES ($1,$2,$3,$4)',
            [a.rows[0].id, config.caregiverSmsTo, content, new Date()],
          );
        }
      } else if (CANCELS[b.type]) {
        const u = await tq(
          `UPDATE alerts SET state = 'cancelled' WHERE device_id = $1 AND type = $2 AND state = 'open' RETURNING id`,
          [deviceId, CANCELS[b.type]],
        );
        changed.push(...u.rows.map((r: any) => r.id));
      }
      return { duplicate: false as const, event, changed, vitals };
    }).catch((e) => { if (e?.code === '23505') return { duplicate: true as const }; throw e; });

    if (result.duplicate) {
      const { rows } = await q('SELECT * FROM events WHERE device_id = $1 AND event_id = $2', [deviceId, b.event_id]);
      const alert = await repo.getAlertByEvent(q, deviceId, b.event_id);
      return res.status(200).json({ event: repo.mapEvent(rows[0]), alert });
    }

    const device = await repo.getDevice(q, deviceId);
    bus.publish({ kind: 'event', deviceId, data: result.event });
    if (result.vitals) bus.publish({ kind: 'vitals', deviceId, data: result.vitals });
    bus.publish({ kind: 'device', deviceId, data: device });
    for (const id of result.changed) {
      const alert = await repo.getAlert(q, id);
      if (alert) bus.publish({ kind: 'alert', deviceId, data: alert });
    }
    const own = await repo.getAlertByEvent(q, deviceId, b.event_id);
    res.status(201).json({ event: result.event, alert: own });
  });

  // ---- AI voice assistant (device) ----
  const rawWav = express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'], limit: MAX_WAV_BYTES });
  api.post('/voice/ask', deviceAuth, (_req, _res, next) => {
    if (!config.voice?.apiKey) throw new HttpError(503, 'Voice assistant not configured (OPENROUTER_API_KEY unset)');
    next();
  }, rawWav, async (req, res) => {
    const deviceId = req.deviceId!;
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Content-Type must be audio/wav');
    let pcm;
    try { pcm = parseWav(req.body); } catch (e) { throw new HttpError(400, `Invalid WAV: ${(e as Error).message}`); }
    if (pcm.sampleRate !== OUT_RATE || pcm.channels !== 1 || pcm.bitsPerSample !== 16) {
      throw new HttpError(400, `Invalid WAV: need 16000 Hz mono 16-bit PCM, got ${pcm.sampleRate} Hz ${pcm.channels} ch ${pcm.bitsPerSample}-bit`);
    }
    if (pcm.data.length > MAX_PCM_BYTES) throw new HttpError(413, 'Audio longer than 30 s');
    if (pcm.data.length < OUT_RATE / 10 * 2) throw new HttpError(400, 'Audio shorter than 0.1 s');

    await q('UPDATE devices SET last_seen = $2 WHERE id = $1', [deviceId, new Date()]);
    const device = (await repo.getDevice(q, deviceId))!;
    bus.publish({ kind: 'device', deviceId, data: device });
    const ctx = { language: device.language, vitals: device.vitals, battery: device.battery, battery_at: device.battery_at };

    const tools = await mcp.voiceHost(deviceId).catch((e) => { console.warn('[mcp] tools unavailable:', (e as Error).message); return null; });

    try {
      const out = await runVoicePipeline(req.body, config.voice!, deps.fetch ?? fetch, ctx, tools);
      const ex = await repo.insertVoice(q, deviceId, { transcript: out.transcript, reply: out.reply, error: null, action: out.action });
      bus.publish({ kind: 'voice', deviceId, data: ex });
      res.set({
        'Content-Type': 'audio/wav', 'X-Transcript': headerText(out.transcript), 'X-Reply': headerText(out.reply),
        'X-Action': out.action, 'Content-Language': device.language,
      });
      res.status(200).send(out.audio);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      console.warn('[voice]', e.message);
      const ex = await repo.insertVoice(q, deviceId, { transcript: e.transcript, reply: e.reply, error: e.message.slice(0, 500), action: e.action });
      bus.publish({ kind: 'voice', deviceId, data: ex });
      res.set('X-Action', e.action).status(502).json({ error: 'Voice provider failed', stage: e.stage, action: e.action });
    }
  });

  // ---- fixed spoken prompts (device): generated once per name+language+model+voice, cached in the DB ----
  api.get('/voice/prompt/:name', deviceAuth, async (req, res) => {
    const name = String(req.params.name);
    if (!Object.hasOwn(PROMPTS, name)) throw new HttpError(404, `Unknown prompt "${name}"; known: ${Object.keys(PROMPTS).join(', ')}`);
    const v = config.voice;
    const device = (await repo.getDevice(q, req.deviceId!))!;
    const lang = req.query.lang === undefined ? device.language : repo.asLanguage(req.query.lang);
    const etag = promptEtag(name, lang, { ttsModel: v?.ttsModel ?? '', ttsVoice: v?.ttsVoice ?? '' });
    const inm = req.header('if-none-match');
    if (inm && inm.split(/\s*,\s*/).includes(etag)) {
      return res.set({ ETag: etag, 'Cache-Control': 'private, max-age=86400' }).status(304).end();
    }
    const hit = await q('SELECT audio_b64 FROM voice_prompts WHERE etag = $1', [etag]);
    let audio: Buffer;
    if (hit.rows[0]) {
      audio = Buffer.from(hit.rows[0].audio_b64, 'base64');
    } else {
      if (!v?.apiKey) throw new HttpError(503, 'Voice assistant not configured (OPENROUTER_API_KEY unset)');
      try {
        audio = await synthesize(PROMPTS[name][lang], v, deps.fetch ?? fetch);
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        console.warn('[voice prompt]', e.message);
        return res.status(502).json({ error: 'Voice provider failed', stage: e.stage });
      }
      const exists = await q('SELECT 1 FROM voice_prompts WHERE etag = $1', [etag]);
      if (!exists.rows[0]) {
        await q('INSERT INTO voice_prompts (etag, name, lang, audio_b64) VALUES ($1,$2,$3,$4)', [etag, name, lang, audio.toString('base64')])
          .catch((e) => { if (e?.code !== '23505') throw e; });
      }
    }
    res.set({ 'Content-Type': 'audio/wav', ETag: etag, 'Cache-Control': 'private, max-age=86400', 'Content-Language': lang });
    res.status(200).send(audio);
  });

  // ---- caregiver auth ----
  api.post('/auth/login', async (req, res) => {
    const p = loginBody.safeParse(req.body);
    if (!p.success) throw new HttpError(400, 'email and password required');
    const { rows } = await q('SELECT id, email, name, password_hash FROM caregivers WHERE email = $1', [p.data.email.trim().toLowerCase()]);
    const c = rows[0];
    const ok = await bcrypt.compare(p.data.password, c ? c.password_hash : DUMMY_HASH);
    if (!c || !ok) throw new HttpError(401, 'Invalid email or password');
    const caregiver = { id: c.id, email: c.email, name: c.name };
    if (p.data.client === 'native') {
      // Native app: bearer token (shown once, stored hashed); no session cookie.
      const token = crypto.randomBytes(32).toString('base64url');
      await q('INSERT INTO caregiver_tokens (caregiver_id, token_hash, expires_at) VALUES ($1,$2,$3)',
        [c.id, hashToken(token), new Date(Date.now() + NATIVE_TOKEN_DAYS * 86400_000)]);
      return res.json({ caregiver, token });
    }
    await new Promise<void>((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    req.session.caregiverId = c.id;
    res.json({ caregiver });
  });

  api.post('/auth/logout', async (req, res, next) => {
    const bearer = /^Bearer (.+)$/.exec(req.header('authorization') ?? '');
    if (bearer) {
      await q('UPDATE caregiver_tokens SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(bearer[1].trim()), new Date()]);
      return res.status(204).end();
    }
    req.session.destroy((e) => {
      if (e) return next(e);
      res.clearCookie('bindu.sid');
      res.status(204).end();
    });
  });

  /** Session cookie (web) or `Authorization: Bearer` native token. `allowQueryToken`: also
   *  ?access_token= (only GET /stream: EventSource can't send headers). */
  const caregiverAuthWith = (allowQueryToken: boolean) => async (req: Request, res: Response, next: NextFunction) => {
    const id = req.session.caregiverId;
    if (id) {
      const { rows } = await q('SELECT id, email, name FROM caregivers WHERE id = $1', [id]);
      if (rows[0]) { res.locals.caregiver = rows[0]; return next(); }
    }
    const bearer = /^Bearer (.+)$/.exec(req.header('authorization') ?? '')?.[1].trim()
      ?? (allowQueryToken && typeof req.query.access_token === 'string' ? req.query.access_token : undefined);
    const c = bearer ? await caregiverByToken(q, bearer) : null;
    if (c) { res.locals.caregiver = c; return next(); }
    throw new HttpError(401, 'Not signed in');
  };
  const caregiverAuth = caregiverAuthWith(false);
  const cg = (res: Response) => res.locals.caregiver as { id: number; email: string; name: string };

  api.get('/auth/me', caregiverAuth, (_req, res) => {
    const c = cg(res);
    res.json({ caregiver: { id: c.id, email: c.email, name: c.name } });
  });

  // ---- caregiver data (ownership enforced; unassigned = 404) ----
  const ownedDevice = async (req: Request, res: Response) => {
    const id = String(req.params.deviceId);
    const device = (await repo.caregiverOwnsDevice(q, cg(res).id, id)) ? await repo.getDevice(q, id) : null;
    if (!device) throw new HttpError(404, 'Device not found');
    return device;
  };

  api.get('/devices', caregiverAuth, async (_req, res) => {
    res.json({ devices: await repo.listDevices(q, cg(res).id) });
  });
  api.get('/devices/:deviceId', caregiverAuth, async (req, res) => {
    res.json({ device: await ownedDevice(req, res) });
  });
  api.get('/devices/:deviceId/events', caregiverAuth, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ events: await repo.listEvents(q, device.id, limit.data) });
  });
  api.get('/devices/:deviceId/alerts', caregiverAuth, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ alerts: await repo.listAlerts(q, device.id, limit.data) });
  });
  api.get('/devices/:deviceId/voice', caregiverAuth, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit ?? 20);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ exchanges: await repo.listVoice(q, device.id, limit.data) });
  });

  api.get('/devices/:deviceId/vitals', caregiverAuth, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ vitals: await repo.listVitals(q, device.id, limit.data) });
  });
  api.patch('/devices/:deviceId', caregiverAuth, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = patchDeviceBody.safeParse(req.body);
    if (!p.success) throw new HttpError(400, 'Invalid body: language must be one of ' + repo.LANGUAGES.join(', '));
    await q('UPDATE devices SET language = $2 WHERE id = $1', [device.id, p.data.language]);
    const fresh = await repo.getDevice(q, device.id);
    bus.publish({ kind: 'device', deviceId: device.id, data: fresh });
    res.json({ device: fresh });
  });

  api.post('/alerts/:alertId/acknowledge', caregiverAuth, async (req, res) => {
    const id = Number(req.params.alertId);
    const alert = Number.isInteger(id) ? await repo.getAlert(q, id) : null;
    if (!alert || !(await repo.caregiverOwnsDevice(q, cg(res).id, alert.device_id))) throw new HttpError(404, 'Alert not found');
    if (alert.state !== 'open') return res.json({ alert });
    const upd = await q(
      `UPDATE alerts SET state = 'acknowledged', acknowledged_at = $2, acknowledged_by = $3 WHERE id = $1 AND state = 'open' RETURNING id`,
      [id, new Date(), cg(res).id],
    );
    const fresh = (await repo.getAlert(q, id))!;
    if (upd.rows[0]) {
      bus.publish({ kind: 'alert', deviceId: fresh.device_id, data: fresh });
      bus.publish({ kind: 'device', deviceId: fresh.device_id, data: await repo.getDevice(q, fresh.device_id) });
    }
    res.json({ alert: fresh });
  });

  // ---- MCP integrations (remote MCP servers the voice assistant may use; secrets never returned) ----
  const mcpOn = (_req: Request, _res: Response, next: NextFunction) => { mcp.assertEnabled(); next(); };
  const invalid = (e: z.ZodError) => new HttpError(400, 'Invalid body: ' + e.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
  const ownedServer = async (req: Request, res: Response) => {
    const row = await mcp.ownedServerRow(cg(res).id, Number(req.params.serverId));
    if (!row) throw new HttpError(404, 'Server not found');
    return row;
  };
  api.get('/devices/:deviceId/mcp/servers', caregiverAuth, mcpOn, async (req, res) => {
    const device = await ownedDevice(req, res);
    res.json({ servers: await mcp.listServers(device.id) });
  });
  api.post('/devices/:deviceId/mcp/servers', caregiverAuth, mcpOn, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = serverBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    res.status(201).json({ server: await mcp.createServer(device.id, cg(res).id, p.data) });
  });
  api.patch('/mcp/servers/:serverId', caregiverAuth, mcpOn, async (req, res) => {
    const row = await ownedServer(req, res);
    const p = serverPatch.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    res.json({ server: await mcp.updateServer(row, p.data) });
  });
  api.delete('/mcp/servers/:serverId', caregiverAuth, mcpOn, async (req, res) => {
    await mcp.deleteServer(await ownedServer(req, res));
    res.status(204).end();
  });
  api.post('/mcp/servers/:serverId/refresh', caregiverAuth, mcpOn, async (req, res) => {
    res.json({ server: await mcp.refresh(await ownedServer(req, res)) });
  });
  api.patch('/mcp/tools/:toolId', caregiverAuth, mcpOn, async (req, res) => {
    const p = toolPatch.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const tool = await mcp.updateTool(cg(res).id, Number(req.params.toolId), p.data);
    if (!tool) throw new HttpError(404, 'Tool not found');
    res.json({ tool });
  });

  // ---- push (native app FCM tokens) ----
  api.post('/push/register', caregiverAuth, async (req, res) => {
    const p = pushRegisterBody.safeParse(req.body);
    if (!p.success) throw new HttpError(400, 'Invalid body: token (string) and platform (android|ios) required');
    const { token, platform } = p.data;
    // Check first (pg-mem mishandles ON CONFLICT); a phone that switches account moves to the new caregiver.
    const upd = await q('UPDATE push_tokens SET caregiver_id = $2, platform = $3, updated_at = $4 WHERE token = $1 RETURNING token',
      [token, cg(res).id, platform, new Date()]);
    if (!upd.rows[0]) {
      await q('INSERT INTO push_tokens (token, caregiver_id, platform) VALUES ($1,$2,$3)', [token, cg(res).id, platform])
        .catch((e) => { if (e?.code !== '23505') throw e; });
    }
    res.json({ push_enabled: deps.pushEnabled?.() ?? false });
  });
  api.delete('/push/register', caregiverAuth, async (req, res) => {
    const p = pushUnregisterBody.safeParse(req.body);
    if (!p.success) throw new HttpError(400, 'Invalid body: token required');
    await q('DELETE FROM push_tokens WHERE token = $1 AND caregiver_id = $2', [p.data.token, cg(res).id]);
    res.status(204).end();
  });

  // ---- SSE ----
  api.get('/stream', caregiverAuthWith(true), async (req, res) => {
    const ids = new Set(await repo.caregiverDeviceIds(q, cg(res).id));
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    let seq = 0;
    res.write('retry: 3000\n\n');
    const unsub = bus.subscribe((m) => {
      if (!ids.has(m.deviceId)) return;
      res.write(`id: ${++seq}\nevent: ${m.kind}\ndata: ${JSON.stringify(m.data)}\n\n`);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => { clearInterval(ping); unsub(); });
  });

  app.use('/api/v1', api);
  app.get('/health', (_req, res) => { res.json({ ok: true }); });
  app.use('/api/v1', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // Production: serve the built dashboard (app/dist) on the same origin, SPA fallback to index.html.
  if (config.appDist) {
    const dist = path.resolve(config.appDist);
    const index = path.join(dist, 'index.html');
    if (!fs.existsSync(index)) throw new Error(`APP_DIST=${dist} has no index.html (build app/ first)`);
    app.use(express.static(dist, {
      index: false,
      setHeaders: (r, p) => { if (p.includes(`${path.sep}assets${path.sep}`)) r.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); },
    }));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(index);
    });
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err instanceof McpError) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    if (err?.type === 'entity.too.large' || err?.status === 413) return res.status(413).json({ error: 'Request body too large' });
    if (err?.type === 'entity.parse.failed' || err?.status === 400) return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
