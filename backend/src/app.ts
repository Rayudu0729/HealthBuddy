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
import * as geo from './geofence';
import * as loc from './location';
import { LogMailer, type Mailer } from './mail';
import { McpError, McpService, serverBody, serverPatch, toolPatch, type McpConfig } from './mcp';
import { RateLimiter } from './ratelimit';
import * as repo from './repo';
import { mapsLink } from './sms';
import { MAX_PCM_BYTES, OUT_RATE, PROMPTS, ProviderError, promptEtag, runVoicePipeline, synthesize, type FetchFn, type VoiceConfig } from './voice';
import { parseWav } from './wav';

declare module 'express-session' {
  /** pwAt: caregivers.password_changed_at (ms, 0 = never) at sign-in; a later password reset signs the session out. */
  interface SessionData { caregiverId?: number; pwAt?: number }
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
    & Partial<Pick<Config, 'trustProxy' | 'cookieSecure' | 'appDist' | 'nativeOrigins' | 'pairTestCode' | 'rateLimitPerMin' | 'mapsApiKey'>>;
  /** true when FCM push is configured (reported to the app by POST /push/register). */
  pushEnabled?: () => boolean;
  /** express-session store; defaults to MemoryStore (tests). Server passes connect-pg-simple. */
  sessionStore?: session.Store;
  /** fetch used for OpenRouter calls (tests inject a mock). */
  fetch?: FetchFn;
  /** Password reset / invite mail; defaults to LogMailer (links only in the server log). */
  mailer?: Mailer;
  /** Clock (ms) for pairing / invite / reset expiry and rate limits; tests inject one. */
  now?: () => number;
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
/** Wearer SOS from the app: optional phone GPS fix (lat and lon together). */
const appSosBody = z.object({
  lat: z.number().finite().min(-90).max(90).optional(),
  lon: z.number().finite().min(-180).max(180).optional(),
  fix_age_s: z.number().int().min(0).max(86400).optional(),
}).strict().refine((b) => (b.lat === undefined) === (b.lon === undefined) && (b.fix_age_s === undefined || b.lat !== undefined), {
  path: ['lat'], message: 'lat and lon must be sent together (fix_age_s only with them)',
});
const patchDeviceBody = z.object({
  language: z.enum(repo.LANGUAGES).optional(),
  name: z.string().trim().min(1).max(60).optional(),
  age: z.number().int().min(0).max(130).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, { message: 'at least one field required' });
const limitQuery = z.coerce.number().int().min(1).max(200).default(50);
/** R3 history filter: type=SOS,FALL (up to 10), from/to as ISO datetime or YYYY-MM-DD (to = end of that UTC day). */
const day = /^\d{4}-\d{2}-\d{2}$/;
const when = (end: boolean) => z.string().trim().refine((s) => day.test(s) || z.iso.datetime({ offset: true }).safeParse(s).success, 'must be ISO datetime or YYYY-MM-DD')
  .transform((s) => new Date(day.test(s) ? `${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : s));
const eventsQuery = z.object({
  limit: limitQuery,
  type: z.string().trim().regex(/^[A-Z_]{2,30}(,[A-Z_]{2,30}){0,9}$/, 'comma-separated event types').optional(),
  from: when(false).optional(),
  to: when(true).optional(),
});
const loginBody = z.object({ email: z.string().min(1), password: z.string().min(1), client: z.enum(['web', 'native']).optional() });
const pushRegisterBody = z.object({ token: z.string().min(1).max(4096), platform: z.enum(['android', 'ios']) });
const pushUnregisterBody = z.object({ token: z.string().min(1).max(4096) });
export const E164 = /^\+[1-9]\d{7,14}$/;
const email = z.string().trim().max(254).pipe(z.email());
const password = z.string().min(8).max(128);
const signupBody = z.object({
  name: z.string().trim().min(1).max(80), email, phone: z.string().trim().regex(E164, 'must be E.164, e.g. +919876543210'),
  password, client: z.enum(['web', 'native']).optional(),
});
const forgotBody = z.object({ email });
const resetBody = z.object({ token: z.string().min(1).max(200), password });
const HWID = z.string().regex(/^[0-9a-f]{12}$/, 'must be 12 lowercase hex chars');
const pairStartBody = z.object({ hardware_id: HWID });
const pairStatusBody = z.object({ hardware_id: HWID, secret: z.string().min(1).max(100) });
const pairDeviceBody = z.object({
  code: z.string().regex(/^\d{6}$/, 'must be 6 digits'), name: z.string().trim().min(1).max(60), language: z.enum(repo.LANGUAGES),
  age: z.number().int().min(0).max(130).optional(), notes: z.string().max(500).optional(),
});
const contactsBody = z.object({
  contacts: z.array(z.object({ name: z.string().trim().min(1).max(60), phone: z.string().trim().regex(E164, 'must be E.164, e.g. +919876543210') })).max(5),
}).superRefine((b, ctx) => {
  if (new Set(b.contacts.map((c) => c.phone)).size !== b.contacts.length) ctx.addIssue({ code: 'custom', path: ['contacts'], message: 'duplicate phone' });
});
const inviteBody = z.object({ email });
const acceptBody = z.object({ code: z.string().trim().min(1).max(20) });
const invalid = (e: z.ZodError) => new HttpError(400, 'Invalid body: ' + e.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
/** password_changed_at as ms (0 = never changed); stored in the web session at sign-in. */
const pwStamp = (v: unknown) => (v == null ? 0 : new Date(v as string | Date).getTime());
const RESET_MINUTES = 30;
const PAIR_TTL_S = 600;
/** Re-polling /pair/status this long after the claim still returns (a new) token. */
const PAIR_REPOLL_MS = 10 * 60_000;
const INVITE_DAYS = 7;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const OWNER_ONLY = 'Only the watch owner can do this';
const ROLE_ORDER: Record<repo.Role, number> = { owner: 0, caregiver: 1, wearer: 2 };
const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Native app bearer token lifetime (the web session cookie stays 7 days). */
export const NATIVE_TOKEN_DAYS = 30;

/** Caregiver for a native-app bearer token (valid, not revoked, not expired), or null. */
export async function caregiverByToken(q: Db['query'], raw: string): Promise<Account | null> {
  const { rows } = await q(
    `SELECT c.id, c.email, c.name, c.phone, c.role FROM caregiver_tokens t JOIN caregivers c ON c.id = t.caregiver_id
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > $2`,
    [hashToken(raw), new Date()],
  );
  return rows[0] ? { ...rows[0], role: repo.asAccountRole(rows[0].role) } : null;
}
/** Signed-in account (caregiver, wearer or admin). */
export interface Account { id: number; email: string; name: string; phone: string | null; role: repo.AccountRole }
const publicAccount = (c: any) => ({ id: c.id, email: c.email, name: c.name, phone: c.phone ?? null, role: repo.asAccountRole(c.role) });
const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  action: z.string().trim().max(60).regex(/^[a-z_.]+$/).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
const wearerBody = z.object({ name: z.string().trim().min(1).max(80), email, password });
/** R5 read-aloud fallback: the app sends its own translated alert/status text (no device data looked up here). */
const speakBody = z.object({ text: z.string().trim().min(1).max(400), lang: z.enum(['en', 'hi', 'te', 'mr', 'ta', 'kn']) });

// Valid bcrypt hash used to keep login timing similar for unknown emails.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 8);

export function createApp(deps: AppDeps) {
  const { db, bus, config } = deps;
  const q = db.query.bind(db) as Db['query'];
  const mailer = deps.mailer ?? new LogMailer();
  const nowMs = deps.now ?? Date.now;
  const now = () => new Date(nowMs());
  const limiter = new RateLimiter(nowMs);
  // PAIR_TEST_CODE: fixed pairing code for bench testing (never logged).
  let pairTestCode = '';
  if (config.pairTestCode) {
    if (/^\d{6}$/.test(config.pairTestCode)) {
      pairTestCode = config.pairTestCode;
      console.warn('[pair] PAIR_TEST_CODE set: fixed pairing code for testing only');
    } else console.warn('[pair] PAIR_TEST_CODE ignored: must be exactly 6 digits');
  }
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
  // R4: every API route is rate limited per client IP (429 + Retry-After); some routes add stricter limits.
  const perMin = config.rateLimitPerMin ?? 300;
  if (perMin > 0) api.use(limiter.limit('api-ip', (req) => req.ip ?? 'unknown', perMin, 60_000));

  /** Audit log entry for a critical action (never throws; never stores secrets, phones or coordinates). */
  const audit = (req: Request, res: Response | null, action: string, extra: Partial<Omit<repo.AuditEntry, 'action'>> = {}) => {
    const me = res?.locals.caregiver as Account | undefined;
    return repo.writeAudit(q, { actor: me ? { id: me.id, email: me.email, role: me.role } : null, ip: req.ip ?? null, action, ...extra }, now())
      .catch((e) => console.error('[audit] write failed:', (e as Error).message));
  };

  // ---- device ingestion ----
  const deviceAuth = async (req: Request, _res: Response, next: NextFunction) => {
    const m = /^Bearer (.+)$/.exec(req.header('authorization') ?? '');
    if (!m) throw new HttpError(401, 'Missing bearer token');
    const { rows } = await q('SELECT device_id FROM device_tokens WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(m[1].trim())]);
    if (!rows[0]) throw new HttpError(401, 'Invalid or revoked token');
    req.deviceId = rows[0].device_id;
    next();
  };

  api.post('/events', deviceAuth, limiter.limit('events-device', (req) => req.deviceId, 120, 60_000), async (req, res) => {
    const parsed = eventBody.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid body: ' + parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
    const b = parsed.data;
    const r = await ingest(req.deviceId!, b, b.source ?? 'device');
    res.status(r.status).json(r.body);
  });

  /** Store one event (idempotent by event_id), open/cancel alerts, queue SMS, publish to the stream. */
  const ingest = async (deviceId: string, b: z.infer<typeof eventBody>, source: string) => {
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
        let content = `Bindu ${b.type} from ${deviceId} at ${b.ts}`;
        if (b.type === 'STRAP_OPEN') {
          const d = await tq('SELECT name FROM devices WHERE id = $1', [deviceId]);
          content = `${d.rows[0]?.name || deviceId}: watch strap opened / watch removed`;
        } else if (b.lat !== undefined && b.lon !== undefined) {
          const age = b.fix_age_s !== undefined ? ` (GPS fix ${b.fix_age_s} s old)` : '';
          content += ` Location: ${mapsLink(b.lat, b.lon)}${age}`;
        }
        // One SMS per emergency contact, else per linked account phone, else CAREGIVER_SMS_TO (fallback).
        await repo.queueAlertSms(tq, a.rows[0].id, deviceId, content, config.caregiverSmsTo);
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
      return { status: 200, body: { event: repo.mapEvent(rows[0]), alert } };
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
    return { status: 201, body: { event: result.event, alert: own } };
  };

  // ---- AI voice assistant (device) ----
  const rawWav = express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'], limit: MAX_WAV_BYTES });
  api.post('/voice/ask', deviceAuth, (_req, _res, next) => {
    if (!config.voice?.apiKey) throw new HttpError(503, 'Voice assistant not configured (OPENROUTER_API_KEY or GEMINI_API_KEY unset)');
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
      if (!v?.apiKey) throw new HttpError(503, 'Voice assistant not configured (OPENROUTER_API_KEY or GEMINI_API_KEY unset)');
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
  /** Sign the caregiver in: native -> {caregiver, token} (bearer, stored hashed), web -> session cookie + {caregiver}. */
  const issueLogin = async (req: Request, res: Response, c: any, client: 'web' | 'native' | undefined, status = 200) => {
    const caregiver = publicAccount(c);
    if (client === 'native') {
      // Native app: bearer token (shown once, stored hashed); no session cookie.
      const token = crypto.randomBytes(32).toString('base64url');
      await q('INSERT INTO caregiver_tokens (caregiver_id, token_hash, expires_at) VALUES ($1,$2,$3)',
        [c.id, hashToken(token), new Date(Date.now() + NATIVE_TOKEN_DAYS * 86400_000)]);
      return res.status(status).json({ caregiver, token });
    }
    await new Promise<void>((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    req.session.caregiverId = c.id;
    req.session.pwAt = pwStamp(c.password_changed_at);
    res.status(status).json({ caregiver });
  };

  const loginEmailKey = (req: Request) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : null);
  api.post('/auth/login', limiter.limit('login-ip', (req) => req.ip, 20, 15 * 60_000), limiter.limit('login-email', loginEmailKey, 10, 15 * 60_000), async (req, res) => {
    const p = loginBody.safeParse(req.body);
    if (!p.success) throw new HttpError(400, 'email and password required');
    const emailIn = p.data.email.trim().toLowerCase();
    const { rows } = await q('SELECT id, email, name, phone, role, password_hash, password_changed_at FROM caregivers WHERE email = $1', [emailIn]);
    const c = rows[0];
    const ok = await bcrypt.compare(p.data.password, c ? c.password_hash : DUMMY_HASH);
    if (!c || !ok) {
      await audit(req, null, 'auth.login_failed', { target: emailIn.slice(0, 254), outcome: 'failed' });
      throw new HttpError(401, 'Invalid email or password');
    }
    await audit(req, null, 'auth.login', { actor: { id: c.id, email: c.email, role: repo.asAccountRole(c.role) } });
    await issueLogin(req, res, c, p.data.client);
  });

  api.post('/auth/signup', limiter.limit('signup-ip', (req) => req.ip, 5, 3600_000), async (req, res) => {
    const p = signupBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const email = p.data.email.toLowerCase();
    const exists = await q('SELECT 1 FROM caregivers WHERE email = $1', [email]);
    if (exists.rows[0]) throw new HttpError(409, 'Email already registered');
    const hash = await bcrypt.hash(p.data.password, 10);
    const ins = await q('INSERT INTO caregivers (email, name, phone, password_hash) VALUES ($1,$2,$3,$4) RETURNING id, email, name, phone, role, password_changed_at',
      [email, p.data.name, p.data.phone, hash])
      .catch((e) => { if (e?.code === '23505') throw new HttpError(409, 'Email already registered'); throw e; });
    const n = ins.rows[0];
    await audit(req, null, 'auth.signup', { actor: { id: n.id, email: n.email, role: repo.asAccountRole(n.role) } });
    await issueLogin(req, res, ins.rows[0], p.data.client, 201);
  });

  api.post('/auth/password/forgot', limiter.limit('forgot-ip', (req) => req.ip, 5, 15 * 60_000), async (req, res) => {
    const p = forgotBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const email = p.data.email.toLowerCase();
    // Same answer and timing for known / unknown / rate-limited emails: the work happens after the response.
    res.status(202).json({ ok: true });
    if (!limiter.hit(`forgot-email:${email}`, 3, 3600_000).ok) return;
    setImmediate(() => {
      void (async () => {
        const { rows } = await q('SELECT id, name FROM caregivers WHERE email = $1', [email]);
        if (!rows[0]) return;
        const token = crypto.randomBytes(32).toString('base64url');
        await q('INSERT INTO password_resets (caregiver_id, token_hash, expires_at) VALUES ($1,$2,$3)',
          [rows[0].id, hashToken(token), new Date(nowMs() + RESET_MINUTES * 60_000)]);
        const link = `${config.dashboardOrigin}/reset-password?token=${token}`;
        await mailer.send({
          to: email, subject: 'Reset your Bindu password',
          text: `Hello ${rows[0].name},\n\nOpen this link within ${RESET_MINUTES} minutes to choose a new Bindu password:\n${link}\n\nIf you did not ask for this, ignore this email; your password stays the same.\n`,
        });
      })().catch((e) => console.error('[auth] password reset mail failed:', (e as Error).message));
    });
  });

  api.post('/auth/password/reset', limiter.limit('reset-ip', (req) => req.ip, 10, 15 * 60_000), async (req, res) => {
    const p = resetBody.safeParse(req.body);
    if (!p.success) {
      if (p.error.issues.some((i) => i.path[0] === 'password')) throw invalid(p.error);
      throw new HttpError(400, 'Invalid or expired link');
    }
    const hash = await bcrypt.hash(p.data.password, 10);
    const t = now();
    const ok = await tx(db, async (tq) => {
      // Single use: only the first UPDATE that sees used_at NULL wins.
      const u = await tq('UPDATE password_resets SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING caregiver_id',
        [hashToken(p.data.token), t]);
      const id = u.rows[0]?.caregiver_id;
      if (!id) return false;
      await tq('UPDATE caregivers SET password_hash = $2, password_changed_at = $3 WHERE id = $1', [id, hash, t]);
      await tq('UPDATE caregiver_tokens SET revoked_at = $2 WHERE caregiver_id = $1 AND revoked_at IS NULL', [id, t]);
      return id as number;
    });
    if (!ok) throw new HttpError(400, 'Invalid or expired link');
    await audit(req, null, 'auth.password_reset', { target: `account ${ok}` });
    res.status(204).end();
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
      const { rows } = await q('SELECT id, email, name, phone, role, password_changed_at FROM caregivers WHERE id = $1', [id]);
      // A password reset after this sign-in invalidates the session.
      if (rows[0] && pwStamp(rows[0].password_changed_at) === (req.session.pwAt ?? 0)) {
        res.locals.caregiver = publicAccount(rows[0]) satisfies Account;
        return next();
      }
    }
    const bearer = /^Bearer (.+)$/.exec(req.header('authorization') ?? '')?.[1].trim()
      ?? (allowQueryToken && typeof req.query.access_token === 'string' ? req.query.access_token : undefined);
    const c = bearer ? await caregiverByToken(q, bearer) : null;
    if (c) { res.locals.caregiver = c; return next(); }
    throw new HttpError(401, 'Not signed in');
  };
  const caregiverAuth = caregiverAuthWith(false);
  const cg = (res: Response) => res.locals.caregiver as Account;

  /** R4: account-role check; a wrong role gets 403 and an `access.denied` audit entry. */
  const requireRole = (...roles: repo.AccountRole[]) => async (req: Request, res: Response, next: NextFunction) => {
    if (roles.includes(cg(res).role)) return next();
    await audit(req, res, 'access.denied', { target: `${req.method} ${req.originalUrl.split('?')[0].slice(0, 200)}`, outcome: 'denied' });
    throw new HttpError(403, 'Your role cannot do this');
  };
  /** Watch data (read): caregivers and the watch's wearer. */
  const VIEW = requireRole('caregiver', 'wearer');
  /** Caregiver actions (locate, settings, contacts, sharing, integrations). */
  const CARE = requireRole('caregiver');

  api.get('/auth/me', caregiverAuth, (_req, res) => {
    res.json({ caregiver: publicAccount(cg(res)) });
  });

  // ---- caregiver data (ownership enforced; unassigned = 404) ----
  const ownedDevice = async (req: Request, res: Response) => {
    const id = String(req.params.deviceId);
    const device = (await repo.caregiverOwnsDevice(q, cg(res).id, id)) ? await repo.getDevice(q, id) : null;
    if (!device) throw new HttpError(404, 'Device not found');
    return device;
  };

  api.get('/devices', caregiverAuth, VIEW, async (_req, res) => {
    res.json({ devices: await repo.listDevices(q, cg(res).id) });
  });
  api.get('/devices/:deviceId', caregiverAuth, VIEW, async (req, res) => {
    res.json({ device: await ownedDevice(req, res) });
  });
  api.get('/devices/:deviceId/events', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = eventsQuery.safeParse(req.query);
    if (!p.success) throw new HttpError(400, p.error.issues[0]?.path[0] === 'limit' ? 'Invalid limit' : 'Invalid filter: ' + p.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
    const { limit, type, from, to } = p.data;
    res.json({ events: await repo.listEvents(q, device.id, limit, { types: type?.split(','), from, to }) });
  });
  api.get('/devices/:deviceId/alerts', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ alerts: await repo.listAlerts(q, device.id, limit.data) });
  });
  api.get('/devices/:deviceId/voice', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit ?? 20);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ exchanges: await repo.listVoice(q, device.id, limit.data) });
  });

  api.get('/devices/:deviceId/vitals', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ vitals: await repo.listVitals(q, device.id, limit.data) });
  });
  // ---- on-demand location (caregiver): locate now, tracking sessions ----
  api.get('/devices/:deviceId/location', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    const limit = limitQuery.safeParse(req.query.limit ?? 100);
    if (!limit.success) throw new HttpError(400, 'Invalid limit');
    res.json({ state: await loc.getState(q, device.id, now()), fixes: await loc.listFixes(q, device.id, limit.data) });
  });
  const publishLocState = async (deviceId: string) => {
    const state = await loc.getState(q, deviceId, now());
    bus.publish({ kind: 'location_state', deviceId, data: state });
    return state;
  };
  api.post('/devices/:deviceId/location/locate', caregiverAuth, CARE, async (req, res) => {
    const device = await ownedDevice(req, res);
    await loc.requestLocate(q, device.id, cg(res).id, now());
    await audit(req, res, 'location.locate', { deviceId: device.id });
    res.status(202).json({ state: await publishLocState(device.id) });
  });
  api.post('/devices/:deviceId/location/track', caregiverAuth, CARE, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = loc.trackBody.safeParse(req.body ?? {});
    if (!p.success) throw invalid(p.error);
    await loc.startTracking(q, device.id, cg(res).id, now(),
      p.data.interval_s ?? loc.TRACK_DEFAULT_INTERVAL_S, p.data.duration_s ?? loc.TRACK_DEFAULT_DURATION_S);
    await audit(req, res, 'location.track_start', { deviceId: device.id });
    res.json({ state: await publishLocState(device.id) });
  });
  api.delete('/devices/:deviceId/location/track', caregiverAuth, CARE, async (req, res) => {
    const device = await ownedDevice(req, res);
    await loc.stopTracking(q, device.id);
    await audit(req, res, 'location.track_stop', { deviceId: device.id });
    res.json({ state: await publishLocState(device.id) });
  });

  // ---- safe / unsafe zones ----
  api.get('/devices/:deviceId/zones', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    res.json({ zones: await geo.listZones(q, device.id) });
  });
  api.post('/devices/:deviceId/zones', caregiverAuth, CARE, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = geo.zoneBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    if ((await geo.listZones(q, device.id)).length >= geo.MAX_ZONES) throw new HttpError(409, `At most ${geo.MAX_ZONES} zones per watch`);
    const zone = await geo.createZone(q, device.id, p.data, now());
    await audit(req, res, 'zone.create', { deviceId: device.id, target: `zone ${zone.id} (${zone.kind})` });
    res.status(201).json({ zone });
  });
  api.delete('/devices/:deviceId/zones/:zoneId', caregiverAuth, CARE, async (req, res) => {
    const device = await ownedDevice(req, res);
    const id = Number(req.params.zoneId);
    if (!Number.isInteger(id) || !(await geo.deleteZone(q, device.id, id))) throw new HttpError(404, 'Zone not found');
    await audit(req, res, 'zone.remove', { deviceId: device.id, target: `zone ${id}` });
    res.status(204).end();
  });

  api.patch('/devices/:deviceId', caregiverAuth, CARE, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = patchDeviceBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const cols: Record<string, unknown> = {};
    if (p.data.language !== undefined) cols.language = p.data.language;
    if (p.data.name !== undefined) cols.name = p.data.name;
    if (p.data.age !== undefined) cols.wearer_age = p.data.age;
    if (p.data.notes !== undefined) cols.notes = p.data.notes;
    const keys = Object.keys(cols);
    await q(`UPDATE devices SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [device.id, ...keys.map((k) => cols[k])]);
    const fresh = await repo.getDevice(q, device.id);
    bus.publish({ kind: 'device', deviceId: device.id, data: fresh });
    await audit(req, res, 'device.update', { deviceId: device.id, target: keys.join(',') });
    res.json({ device: fresh });
  });

  api.post('/alerts/:alertId/acknowledge', caregiverAuth, CARE, async (req, res) => {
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
      await audit(req, res, 'alert.acknowledge', { deviceId: fresh.device_id, target: `alert ${id} (${fresh.type})` });
    }
    res.json({ alert: fresh });
  });

  // ---- wearer: SOS from the app (same path as a watch SOS: alert, SMS, push) ----
  api.post('/devices/:deviceId/sos', caregiverAuth, requireRole('wearer'), limiter.limit('app-sos', (_req, res) => String(cg(res).id), 5, 60_000), async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = appSosBody.safeParse(req.body ?? {});
    if (!p.success) throw invalid(p.error);
    const r = await ingest(device.id, { event_id: crypto.randomUUID(), type: 'SOS', ts: now().toISOString(), ...p.data }, 'app');
    await audit(req, res, 'sos.app', { deviceId: device.id });
    res.status(r.status).json(r.body);
  });

  // ---- R5: read aloud (server TTS for phones without a Telugu/Hindi voice); cached per text + language ----
  api.post('/speak', caregiverAuth, VIEW, limiter.limit('speak-cg', (_req, res) => String(cg(res).id), 20, 60_000), async (req, res) => {
    const p = speakBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const { text, lang } = p.data;
    const v = config.voice;
    if (!v?.apiKey) throw new HttpError(503, 'Voice not configured (OPENROUTER_API_KEY or GEMINI_API_KEY unset)');
    const etag = 'say-' + crypto.createHash('sha256').update([lang, text, v.ttsModel, v.ttsVoice].join('\n')).digest('hex').slice(0, 32);
    const hit = await q('SELECT audio_b64 FROM voice_prompts WHERE etag = $1', [etag]);
    let audio: Buffer;
    if (hit.rows[0]) {
      audio = Buffer.from(hit.rows[0].audio_b64, 'base64');
    } else {
      try {
        audio = await synthesize(text, v, deps.fetch ?? fetch);
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        console.warn('[speak]', e.message);
        return res.status(502).json({ error: 'Voice provider failed', stage: e.stage });
      }
      await q('INSERT INTO voice_prompts (etag, name, lang, audio_b64) VALUES ($1,$2,$3,$4) ON CONFLICT (etag) DO NOTHING', [etag, 'say', lang, audio.toString('base64')]);
    }
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'private, max-age=86400', 'Content-Language': lang }).status(200).send(audio);
  });

  // ---- admin: audit log ----
  api.get('/admin/audit', caregiverAuth, requireRole('admin'), async (req, res) => {
    const p = auditQuery.safeParse(req.query);
    if (!p.success) throw invalid(p.error);
    const { limit, action, from, to } = p.data;
    res.json({ entries: await repo.listAudit(q, { limit, action, from: from ? new Date(from) : undefined, to: to ? new Date(to) : undefined }) });
  });

  // ---- MCP integrations (remote MCP servers the voice assistant may use; secrets never returned) ----
  const mcpOn = (_req: Request, _res: Response, next: NextFunction) => { mcp.assertEnabled(); next(); };
  const ownedServer = async (req: Request, res: Response) => {
    const row = await mcp.ownedServerRow(cg(res).id, Number(req.params.serverId));
    if (!row) throw new HttpError(404, 'Server not found');
    return row;
  };
  api.get('/devices/:deviceId/mcp/servers', caregiverAuth, CARE, mcpOn, async (req, res) => {
    const device = await ownedDevice(req, res);
    res.json({ servers: await mcp.listServers(device.id) });
  });
  api.post('/devices/:deviceId/mcp/servers', caregiverAuth, CARE, mcpOn, async (req, res) => {
    const device = await ownedDevice(req, res);
    const p = serverBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const server = await mcp.createServer(device.id, cg(res).id, p.data);
    await audit(req, res, 'integration.add', { deviceId: device.id });
    res.status(201).json({ server });
  });
  api.patch('/mcp/servers/:serverId', caregiverAuth, CARE, mcpOn, async (req, res) => {
    const row = await ownedServer(req, res);
    const p = serverPatch.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    res.json({ server: await mcp.updateServer(row, p.data) });
  });
  api.delete('/mcp/servers/:serverId', caregiverAuth, CARE, mcpOn, async (req, res) => {
    await mcp.deleteServer(await ownedServer(req, res));
    await audit(req, res, 'integration.remove', { target: `server ${Number(req.params.serverId)}` });
    res.status(204).end();
  });
  api.post('/mcp/servers/:serverId/refresh', caregiverAuth, CARE, mcpOn, async (req, res) => {
    res.json({ server: await mcp.refresh(await ownedServer(req, res)) });
  });
  api.patch('/mcp/tools/:toolId', caregiverAuth, CARE, mcpOn, async (req, res) => {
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

  // ---- watch pairing (watch side, no auth; contract in API.md) ----
  const hwKey = (req: Request) => (typeof req.body?.hardware_id === 'string' ? req.body.hardware_id.slice(0, 40) : null);
  const TEN_MIN = 10 * 60_000;

  api.post('/pair/start', limiter.limit('pair-start-ip', (req) => req.ip, 20, TEN_MIN), limiter.limit('pair-start-hw', hwKey, 5, TEN_MIN), async (req, res) => {
    const p = pairStartBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const t = now();
    let code = '';
    if (pairTestCode) {
      // Codes are unique among pending requests: expire older pending requests with the fixed code.
      await q('UPDATE pairing_requests SET expires_at = $2 WHERE code = $1 AND claimed_at IS NULL AND expires_at > $2', [pairTestCode, t]);
      code = pairTestCode;
    }
    for (let i = 0; i < 20 && !code; i++) {
      const c = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      const clash = await q('SELECT 1 FROM pairing_requests WHERE code = $1 AND claimed_at IS NULL AND expires_at > $2', [c, t]);
      if (!clash.rows[0]) code = c;
    }
    if (!code) throw new HttpError(503, 'Try again');
    const secret = crypto.randomBytes(32).toString('base64url');
    await q('INSERT INTO pairing_requests (hardware_id, code, secret_hash, ip, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [p.data.hardware_id, code, hashToken(secret), req.ip ?? null, t, new Date(t.getTime() + PAIR_TTL_S * 1000)]);
    res.status(201).json({ code, secret, expires_in: PAIR_TTL_S, poll_s: 5 });
  });

  /** The watch's pairing request for hardware_id + secret (constant-time secret compare), or null. */
  const pairingRequest = async (hardwareId: string, secret: string) => {
    const h = hashToken(secret);
    const { rows } = await q('SELECT * FROM pairing_requests WHERE hardware_id = $1 ORDER BY id DESC LIMIT 50', [hardwareId]);
    let hit: any = null;
    for (const r of rows) if (sameHash(r.secret_hash, h) && !hit) hit = r;
    return hit;
  };
  const isPending = (r: any, t: Date) => !r.claimed_at && new Date(r.expires_at).getTime() > t.getTime();

  api.post('/pair/status', limiter.limit('pair-status-ip', (req) => req.ip, 600, TEN_MIN), limiter.limit('pair-status-hw', hwKey, 150, TEN_MIN), async (req, res) => {
    const p = pairStatusBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await pairingRequest(p.data.hardware_id, p.data.secret);
      const t = now();
      if (r && isPending(r, t)) {
        return res.json({ status: 'pending', expires_in: Math.max(1, Math.ceil((new Date(r.expires_at).getTime() - t.getTime()) / 1000)) });
      }
      if (!r || !r.claimed_at || !r.device_id || t.getTime() - new Date(r.claimed_at).getTime() > PAIR_REPOLL_MS) break;
      // Unpaired since the claim (no caregivers left): no new token.
      if (!(await q('SELECT 1 FROM caregiver_devices WHERE device_id = $1', [r.device_id])).rows[0]) break;
      // Claimed: mint a device token; a re-poll (lost response) revokes the previous one and mints a new one.
      const token = crypto.randomBytes(32).toString('base64url');
      const minted = await tx(db, async (tq) => {
        const ins = await tq('INSERT INTO device_tokens (device_id, token_hash) VALUES ($1,$2) RETURNING id', [r.device_id, hashToken(token)]);
        const newId = ins.rows[0].id;
        const u = r.token_id == null
          ? await tq('UPDATE pairing_requests SET token_id = $2 WHERE id = $1 AND token_id IS NULL RETURNING id', [r.id, newId])
          : await tq('UPDATE pairing_requests SET token_id = $2 WHERE id = $1 AND token_id = $3 RETURNING id', [r.id, newId, r.token_id]);
        if (!u.rows[0]) throw new Error('pairing raced');
        if (r.token_id != null) await tq('UPDATE device_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL', [r.token_id, t]);
        return true;
      }).catch((e) => { if ((e as Error).message === 'pairing raced') return false; throw e; });
      if (minted) return res.json({ status: 'paired', device_id: r.device_id, token });
    }
    throw new HttpError(410, 'Pairing expired');
  });

  api.post('/pair/audio', limiter.limit('pair-audio-hw', hwKey, 3, TEN_MIN), async (req, res) => {
    const p = pairStatusBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const r = await pairingRequest(p.data.hardware_id, p.data.secret);
    if (!r || !isPending(r, now())) throw new HttpError(410, 'Pairing expired');
    if (!config.voice?.apiKey) throw new HttpError(503, 'Voice assistant not configured (OPENROUTER_API_KEY or GEMINI_API_KEY unset)');
    const digits = String(r.code).split('').join(', ');
    let audio: Buffer;
    try {
      audio = await synthesize(`Your Bindu pairing code is ${digits}. Again: ${digits}.`, config.voice, deps.fetch ?? fetch);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      console.warn('[pair audio]', e.message);
      return res.status(502).json({ error: 'Voice provider failed', stage: 'tts' });
    }
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Content-Language': 'en' }).status(200).send(audio);
  });

  // Numbers the watch may dial and accept modem (LTE) calls from: emergency contacts in order, else linked accounts' phones,
  // else CAREGIVER_SMS_TO. POST because the LTE transport only sends POST.
  api.post('/device/call-numbers', deviceAuth, async (req, res) => {
    res.json({ numbers: await repo.smsRecipients(q, req.deviceId!, config.caregiverSmsTo) });
  });

  // ---- on-demand location (device): command poll + fix upload ----
  /** Event (and alert + SMS for leaving a safe / entering an unsafe zone) for one zone change. */
  const raiseZoneChange = async (deviceId: string, c: geo.ZoneChange, fix: loc.LocationFix, source: string) => {
    const t = now();
    const r = await tx(db, async (tq) => {
      const eventId = crypto.randomUUID();
      const at = [t, fix.lat, fix.lon, fix.fix_age_s];
      const ev = await tq(
        `INSERT INTO events (device_id, event_id, type, source, device_ts, received_at, lat, lon, fix_age_s, detail)
         VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9) RETURNING *`,
        [deviceId, eventId, c.type, source, ...at, JSON.stringify({ zone: c.zone.name })],
      );
      const event = repo.mapEvent(ev.rows[0]);
      if (c.type === 'ZONE_BACK') return { event, alertId: null };
      const a = await tq(
        `INSERT INTO alerts (device_id, event_id, type, source, state, created_at, lat, lon, fix_age_s, zone)
         VALUES ($1,$2,$3,$4,'open',$5,$6,$7,$8,$9) RETURNING id`,
        [deviceId, eventId, c.type, source, ...at, c.zone.name],
      );
      const d = await tq('SELECT name FROM devices WHERE id = $1', [deviceId]);
      const what = c.type === 'ZONE_LEFT' ? 'left the safe zone' : 'entered the unsafe zone';
      await repo.queueAlertSms(tq, a.rows[0].id, deviceId,
        `Bindu: ${d.rows[0]?.name || deviceId} ${what} "${c.zone.name}". Location: ${mapsLink(fix.lat!, fix.lon!)}`, config.caregiverSmsTo);
      return { event, alertId: a.rows[0].id as number };
    });
    bus.publish({ kind: 'event', deviceId, data: r.event });
    if (r.alertId !== null) bus.publish({ kind: 'alert', deviceId, data: await repo.getAlert(q, r.alertId) });
    bus.publish({ kind: 'device', deviceId, data: await repo.getDevice(q, deviceId) });
  };
  const zoneInterval = async (deviceId: string) => ((await geo.hasZones(q, deviceId)) ? geo.ZONE_INTERVAL_S : null);

  api.post('/device/location/poll', deviceAuth, async (req, res) => {
    const t = now();
    res.json(loc.commands(await loc.getState(q, req.deviceId!, t), t, await zoneInterval(req.deviceId!)));
  });
  api.post('/device/location', deviceAuth, async (req, res) => {
    const p = loc.fixBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const deviceId = req.deviceId!;
    const t = now();
    const before = await loc.getState(q, deviceId, t);
    const zones = await zoneInterval(deviceId);
    // Stored only while the matching request is active (a late upload after "Stop" is dropped) or the watch has zones.
    let wanted = p.data.reason === 'locate' ? before.locate_pending : before.tracking || zones !== null;
    if (wanted && p.data.reason === 'track' && !before.tracking && p.data.status !== 'fix') {
      // Zone tracking never ends: keep only the first of a run of "no fix" answers.
      wanted = (await loc.listFixes(q, deviceId, 1))[0]?.status !== p.data.status;
    }
    let fix: loc.LocationFix | null = null;
    if (wanted) {
      fix = await loc.insertFix(q, deviceId, p.data, t);
      // Any stored upload answers a pending locate request.
      if (before.locate_pending) await loc.clearLocate(q, deviceId);
      const changes = zones === null ? [] : await geo.checkFix(q, fix);
      bus.publish({ kind: 'location', deviceId, data: fix });
      for (const c of changes) await raiseZoneChange(deviceId, c, fix, p.data.source ?? 'device');
    }
    const after = await loc.getState(q, deviceId, t);
    if (after.locate_pending !== before.locate_pending) bus.publish({ kind: 'location_state', deviceId, data: after });
    // Small reply (the watch reads it into a few hundred bytes): stored flag + commands.
    res.status(fix ? 201 : 200).json({ stored: !!fix, ...loc.commands(after, t, zones) });
  });

  api.post('/pair/release', deviceAuth, async (req, res) => {
    await q('UPDATE device_tokens SET revoked_at = $2 WHERE device_id = $1 AND revoked_at IS NULL', [req.deviceId!, now()]);
    res.status(204).end();
  });

  // ---- watch pairing (caregiver), unpair ----
  const cgKey = (_req: Request, res: Response) => String(cg(res).id);
  const newDeviceId = async () => {
    for (;;) {
      const id = `bindu-${crypto.randomBytes(3).toString('hex')}`;
      if (!(await q('SELECT 1 FROM devices WHERE id = $1', [id])).rows[0]) return id;
    }
  };

  api.post('/devices/pair', caregiverAuth, CARE, limiter.limit('pair-claim-cg', cgKey, 10, TEN_MIN), limiter.limit('pair-claim-ip', (req) => req.ip, 30, TEN_MIN), async (req, res) => {
    const p = pairDeviceBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const t = now();
    const deviceId = await newDeviceId();
    const claimed = await tx(db, async (tq) => {
      const { rows } = await tq('SELECT id, hardware_id FROM pairing_requests WHERE code = $1 AND claimed_at IS NULL AND expires_at > $2 ORDER BY id DESC LIMIT 1', [p.data.code, t]);
      if (!rows[0]) return false;
      // Single use: only the first claim sees claimed_at NULL.
      const u = await tq('UPDATE pairing_requests SET claimed_at = $2, claimed_by = $3 WHERE id = $1 AND claimed_at IS NULL RETURNING id', [rows[0].id, t, cg(res).id]);
      if (!u.rows[0]) return false;
      await tq('INSERT INTO devices (id, name, language, hardware_id, wearer_age, notes) VALUES ($1,$2,$3,$4,$5,$6)',
        [deviceId, p.data.name, p.data.language, rows[0].hardware_id, p.data.age ?? null, p.data.notes ?? null]);
      await tq("INSERT INTO caregiver_devices (caregiver_id, device_id, role) VALUES ($1,$2,'owner')", [cg(res).id, deviceId]);
      await tq('UPDATE pairing_requests SET device_id = $2 WHERE id = $1', [rows[0].id, deviceId]);
      return true;
    });
    if (!claimed) throw new HttpError(404, 'Code not found or expired');
    const device = await repo.getDevice(q, deviceId);
    bus.publish({ kind: 'access', deviceId, data: null });
    await audit(req, res, 'device.pair', { deviceId });
    res.status(201).json({ device });
  });

  /** Device of the route for its owner; 404 not a caregiver, 403 caregiver but not owner. */
  const ownerDevice = async (req: Request, res: Response) => {
    const id = String(req.params.deviceId);
    const role = await repo.caregiverRole(q, cg(res).id, id);
    if (!role) throw new HttpError(404, 'Device not found');
    if (role !== 'owner') throw new HttpError(403, OWNER_ONLY);
    return (await repo.getDevice(q, id))!;
  };

  api.delete('/devices/:deviceId', caregiverAuth, CARE, async (req, res) => {
    const device = await ownerDevice(req, res);
    const t = now();
    // Unpair: the watch's tokens stop working (it gets 401 and pairs again); history is kept.
    await tx(db, async (tq) => {
      await tq('UPDATE device_tokens SET revoked_at = $2 WHERE device_id = $1 AND revoked_at IS NULL', [device.id, t]);
      const wearers = await tq("SELECT caregiver_id FROM caregiver_devices WHERE device_id = $1 AND role = 'wearer'", [device.id]);
      await tq('DELETE FROM caregiver_devices WHERE device_id = $1', [device.id]);
      // The wearer login exists only for this watch.
      for (const w of wearers.rows) await tq("DELETE FROM caregivers WHERE id = $1 AND role = 'wearer'", [w.caregiver_id]);
      await tq('DELETE FROM emergency_contacts WHERE device_id = $1', [device.id]);
      await tq('UPDATE device_invites SET revoked_at = $2 WHERE device_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL', [device.id, t]);
    });
    bus.publish({ kind: 'access', deviceId: device.id, data: null });
    await audit(req, res, 'device.remove', { deviceId: device.id });
    res.status(204).end();
  });

  // ---- emergency contacts ----
  api.get('/devices/:deviceId/contacts', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    res.json({ contacts: await repo.listContacts(q, device.id) });
  });
  api.put('/devices/:deviceId/contacts', caregiverAuth, CARE, async (req, res) => {
    const device = await ownerDevice(req, res);
    const p = contactsBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    await tx(db, async (tq) => {
      await tq('DELETE FROM emergency_contacts WHERE device_id = $1', [device.id]);
      for (const [i, c] of p.data.contacts.entries()) {
        await tq('INSERT INTO emergency_contacts (device_id, position, name, phone) VALUES ($1,$2,$3,$4)', [device.id, i, c.name, c.phone]);
      }
    });
    await audit(req, res, 'contacts.update', { deviceId: device.id, target: `${p.data.contacts.length} contacts` });
    res.json({ contacts: await repo.listContacts(q, device.id) });
  });

  // ---- sharing ----
  api.get('/devices/:deviceId/access', caregiverAuth, VIEW, async (req, res) => {
    const device = await ownedDevice(req, res);
    const role = (await repo.caregiverRole(q, cg(res).id, device.id))!;
    const { rows } = await q('SELECT c.id, c.name, c.email, cd.role FROM caregiver_devices cd JOIN caregivers c ON c.id = cd.caregiver_id WHERE cd.device_id = $1 ORDER BY c.id', [device.id]);
    const caregivers = rows
      .map((r) => ({ id: r.id as number, name: r.name as string, email: r.email as string, role: repo.asRole(r.role) }))
      .sort((a, b) => (ROLE_ORDER[a.role] - ROLE_ORDER[b.role]) || a.id - b.id);
    let invites: { id: number; email: string; expires_at: string }[] = [];
    if (role === 'owner') {
      const inv = await q('SELECT id, email, expires_at FROM device_invites WHERE device_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2 ORDER BY id',
        [device.id, now()]);
      invites = inv.rows.map((r) => ({ id: r.id, email: r.email, expires_at: new Date(r.expires_at).toISOString() }));
    }
    res.json({ role, caregivers, invites });
  });

  api.post('/devices/:deviceId/invites', caregiverAuth, CARE, limiter.limit('invite-cg', cgKey, 20, 3600_000), async (req, res) => {
    const device = await ownerDevice(req, res);
    const p = inviteBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const email = p.data.email.toLowerCase();
    const already = await q('SELECT 1 FROM caregiver_devices cd JOIN caregivers c ON c.id = cd.caregiver_id WHERE cd.device_id = $1 AND c.email = $2', [device.id, email]);
    if (already.rows[0]) throw new HttpError(409, 'Already a caregiver of this watch');
    const code = Array.from({ length: 8 }, () => INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)]).join('');
    const expires = new Date(nowMs() + INVITE_DAYS * 86400_000);
    const ins = await q('INSERT INTO device_invites (device_id, email, code_hash, invited_by, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [device.id, email, hashToken(code), cg(res).id, now(), expires]);
    const link = `${config.dashboardOrigin}/invite?code=${code}`;
    let emailed = false;
    try {
      await mailer.send({
        to: email, subject: `${cg(res).name} shared a Bindu watch with you`,
        text: `Hello,\n\n${cg(res).name} invited you to follow the Bindu watch "${device.name}" as a caregiver.\n\n`
          + `Sign in or create a Bindu account with this email address, then open:\n${link}\n(or enter the code ${code}). The invite expires in ${INVITE_DAYS} days.\n`,
      });
      emailed = mailer.delivers;
    } catch (e) { console.error('[invite] mail failed:', (e as Error).message); }
    await audit(req, res, 'invite.create', { deviceId: device.id, target: `invite ${ins.rows[0].id}` });
    res.status(201).json({ invite: { id: ins.rows[0].id, email, expires_at: expires.toISOString() }, code, link, emailed });
  });

  api.delete('/invites/:inviteId', caregiverAuth, CARE, async (req, res) => {
    const id = Number(req.params.inviteId);
    const { rows } = Number.isInteger(id) ? await q('SELECT device_id FROM device_invites WHERE id = $1', [id]) : { rows: [] as any[] };
    if (!rows[0] || (await repo.caregiverRole(q, cg(res).id, rows[0].device_id)) !== 'owner') throw new HttpError(404, 'Invite not found');
    await q('UPDATE device_invites SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL', [id, now()]);
    await audit(req, res, 'invite.revoke', { deviceId: rows[0].device_id, target: `invite ${id}` });
    res.status(204).end();
  });

  api.post('/invites/accept', caregiverAuth, CARE, limiter.limit('invite-accept-cg', cgKey, 10, TEN_MIN), async (req, res) => {
    const p = acceptBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const me = cg(res);
    const t = now();
    const { rows } = await q('SELECT * FROM device_invites WHERE code_hash = $1', [hashToken(p.data.code.toUpperCase())]);
    const inv = rows[0];
    const usable = inv && !inv.revoked_at && new Date(inv.expires_at).getTime() > t.getTime()
      && String(inv.email).toLowerCase() === me.email.toLowerCase()
      && (inv.accepted_by == null || inv.accepted_by === me.id);
    if (!usable) throw new HttpError(404, 'Invite not found or expired');
    await tx(db, async (tq) => {
      const has = await tq('SELECT 1 FROM caregiver_devices WHERE caregiver_id = $1 AND device_id = $2', [me.id, inv.device_id]);
      if (!has.rows[0]) await tq("INSERT INTO caregiver_devices (caregiver_id, device_id, role) VALUES ($1,$2,'caregiver')", [me.id, inv.device_id]);
      if (inv.accepted_by == null) await tq('UPDATE device_invites SET accepted_by = $2, accepted_at = $3 WHERE id = $1', [inv.id, me.id, t]);
    }).catch((e) => { if (e?.code !== '23505') throw e; });
    bus.publish({ kind: 'access', deviceId: inv.device_id, data: null });
    await audit(req, res, 'invite.accept', { deviceId: inv.device_id, target: `invite ${inv.id}` });
    res.json({ device: await repo.getDevice(q, inv.device_id) });
  });

  api.delete('/devices/:deviceId/caregivers/:caregiverId', caregiverAuth, CARE, async (req, res) => {
    const deviceId = String(req.params.deviceId);
    const me = cg(res).id;
    const target = Number(req.params.caregiverId);
    const role = await repo.caregiverRole(q, me, deviceId);
    if (!role) throw new HttpError(404, 'Device not found');
    if (role === 'owner' && target === me) throw new HttpError(403, 'The owner cannot leave; remove the watch instead');
    if (role !== 'owner' && target !== me) throw new HttpError(403, OWNER_ONLY);
    const d = Number.isInteger(target)
      ? await q('DELETE FROM caregiver_devices WHERE caregiver_id = $1 AND device_id = $2 RETURNING caregiver_id', [target, deviceId])
      : { rows: [] as any[] };
    if (!d.rows[0]) throw new HttpError(404, 'Caregiver not found');
    // A wearer login exists only for this watch: removing it deletes the account.
    await q("DELETE FROM caregivers WHERE id = $1 AND role = 'wearer'", [target]);
    bus.publish({ kind: 'access', deviceId, data: null });
    await audit(req, res, target === me ? 'access.leave' : 'access.remove', { deviceId, target: `account ${target}` });
    res.status(204).end();
  });

  // ---- wearer login (created by the watch owner; sees the watch, can send SOS, cannot change anything) ----
  api.post('/devices/:deviceId/wearer', caregiverAuth, CARE, limiter.limit('wearer-cg', cgKey, 10, 3600_000), async (req, res) => {
    const device = await ownerDevice(req, res);
    const p = wearerBody.safeParse(req.body);
    if (!p.success) throw invalid(p.error);
    const email = p.data.email.toLowerCase();
    const has = await q("SELECT 1 FROM caregiver_devices WHERE device_id = $1 AND role = 'wearer'", [device.id]);
    if (has.rows[0]) throw new HttpError(409, 'This watch already has a wearer login');
    if ((await q('SELECT 1 FROM caregivers WHERE email = $1', [email])).rows[0]) throw new HttpError(409, 'Email already registered');
    const hash = await bcrypt.hash(p.data.password, 10);
    const id = await tx(db, async (tq) => {
      const ins = await tq("INSERT INTO caregivers (email, name, password_hash, role) VALUES ($1,$2,$3,'wearer') RETURNING id", [email, p.data.name, hash]);
      await tq("INSERT INTO caregiver_devices (caregiver_id, device_id, role) VALUES ($1,$2,'wearer')", [ins.rows[0].id, device.id]);
      return ins.rows[0].id as number;
    }).catch((e) => { if (e?.code === '23505') throw new HttpError(409, 'Email already registered'); throw e; });
    bus.publish({ kind: 'access', deviceId: device.id, data: null });
    await audit(req, res, 'wearer.create', { deviceId: device.id, target: `account ${id}` });
    res.status(201).json({ wearer: { id, name: p.data.name, email, role: 'wearer' } });
  });

  // ---- SSE ----
  api.get('/stream', caregiverAuthWith(true), VIEW, async (req, res) => {
    const caregiverId = cg(res).id;
    const wearer = cg(res).role === 'wearer';
    let ids = new Set(await repo.caregiverDeviceIds(q, caregiverId));
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    let seq = 0;
    res.write('retry: 3000\n\n');
    const unsub = bus.subscribe((m) => {
      if (m.kind === 'access') {
        // Device list changed somewhere (pair / accept / remove / leave / unpair): reload; never forwarded.
        repo.caregiverDeviceIds(q, caregiverId).then((x) => { ids = new Set(x); }, (e) => console.error('[stream] reload', e));
        return;
      }
      if (!ids.has(m.deviceId)) return;
      // Watch calls ring caregivers only: a wearer login cannot join the call socket.
      if (m.kind === 'call' && wearer) return;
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
    // Runtime config for the dashboard (index.html loads it before the app): the Maps key comes from
    // GOOGLE_MAPS_API_KEY so it can change without a rebuild. A browser key is public anyway; restrict it by referrer.
    const runtimeConfig = `window.__BINDU_CONFIG__=${JSON.stringify({ mapsApiKey: config.mapsApiKey || '' }).replace(/</g, '\\u003c')};\n`;
    app.get('/config.js', (_req, res) => {
      res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
      res.send(runtimeConfig);
    });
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
