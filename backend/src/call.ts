import crypto from 'crypto';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import type { RequestHandler } from 'express';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { caregiverByToken, hashToken } from './app';
import type { Bus } from './bus';
import { tx, type Db } from './db';
import * as repo from './repo';
import { mapsLink } from './sms';

/**
 * Live caregiver <-> watch call over WebSocket at /api/v1/call/ws (contract in API.md).
 * Text frames: JSON control. Binary frames: raw PCM s16le 16 kHz mono (640 B / 20 ms), relayed only while active.
 * State is in memory (single API process).
 */
export const CALL_PATH = '/api/v1/call/ws';
export const MAX_AUDIO_FRAME = 6400;

type Role = 'device' | 'caregiver';
interface Peer { ws: WebSocket; role: Role; deviceId: string; caregiverId?: number; alive: boolean }
interface Call {
  deviceId: string;
  state: 'ringing' | 'active';
  initiator: Role;
  caregiver: Peer | null;
  timer: NodeJS.Timeout | null;
  startedAt: number;
}

export interface CallOptions {
  db: Db;
  bus: Bus;
  sessionMiddleware: RequestHandler;
  dashboardOrigin: string;
  /** Capacitor app origins: caregiver auth by ?access_token= (native bearer token) instead of the cookie. */
  nativeOrigins?: string[];
  /** Fallback number for the "tried to call you" SMS when the watch has no emergency contacts ('' = none). */
  caregiverSmsTo?: string;
  ringTimeoutMs?: number;
  pingIntervalMs?: number;
}

const send = (p: Peer | null | undefined, msg: object) => {
  if (p && p.ws.readyState === WebSocket.OPEN) p.ws.send(JSON.stringify(msg));
};

/** Log label for a peer, e.g. "device bindu-001" or "caregiver 12". */
const who = (p: Peer) => (p.role === 'device' ? `device ${p.deviceId}` : `caregiver ${p.caregiverId ?? '?'}`);

function reject(socket: Duplex, status: number, text: string) {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function attachCallServer(server: Server, o: CallOptions) {
  const { db, bus } = o;
  const q = db.query.bind(db) as Db['query'];
  const ringTimeoutMs = o.ringTimeoutMs ?? 30_000;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const devices = new Map<string, Peer>();
  const caregivers = new Map<string, Set<Peer>>();
  const calls = new Map<string, Call>();
  const peers = new Map<WebSocket, Peer>();

  /** Everyone who should hear about the end of `call`, except `except`. */
  function parties(call: Call, except?: Peer): Peer[] {
    const out: Peer[] = [];
    const d = devices.get(call.deviceId);
    if (d) out.push(d);
    if (call.caregiver) out.push(call.caregiver);
    else if (call.initiator === 'device') out.push(...(caregivers.get(call.deviceId) ?? []));
    return out.filter((x) => x !== except);
  }

  const publishState = (deviceId: string, state: 'ringing' | 'active' | 'ended', initiator: Role) =>
    bus.publish({ kind: 'call', deviceId, data: { device_id: deviceId, state, initiator } });

  const logEvent = async (deviceId: string, type: 'CALL_STARTED' | 'CALL_ENDED', value: number | null) => {
    try {
      const ev = await repo.insertServerEvent(q, deviceId, type, value, crypto.randomUUID());
      bus.publish({ kind: 'event', deviceId, data: ev });
    } catch (e) { console.error('[call] log event', e); }
  };

  /**
   * Unanswered call -> MISSED_CALL event (direction from the watch's view). Outgoing (wearer called,
   * nobody answered) also opens a MISSED_CALL alert with a "tried to call you" SMS to the caregiver.
   */
  const logMissed = async (call: Call) => {
    const deviceId = call.deviceId;
    const direction = call.initiator === 'caregiver' ? 'incoming' : 'outgoing';
    try {
      const r = await tx(db, async (tq) => {
        const eventId = crypto.randomUUID();
        const ev = await repo.insertServerEvent(tq, deviceId, 'MISSED_CALL', null, eventId, direction);
        if (direction === 'incoming') return { ev, alertId: null };
        const a = await tq(
          `INSERT INTO alerts (device_id, event_id, type, value, source, state, created_at)
           VALUES ($1,$2,'MISSED_CALL',NULL,'device','open',$3) RETURNING id`,
          [deviceId, eventId, new Date()],
        );
        const d = await tq('SELECT name FROM devices WHERE id = $1', [deviceId]);
        const loc = await repo.lastLocation(tq, deviceId);
        let content = `Bindu (${d.rows[0]?.name || deviceId}) tried to call you`;
        if (loc) content += `. Last known location: ${mapsLink(loc.lat, loc.lon)} (${loc.at})`;
        // Emergency contacts, else linked accounts' phones, else the CAREGIVER_SMS_TO fallback.
        await repo.queueAlertSms(tq, a.rows[0].id, deviceId, content, o.caregiverSmsTo ?? '');
        return { ev, alertId: a.rows[0].id as number };
      });
      bus.publish({ kind: 'event', deviceId, data: r.ev });
      if (r.alertId !== null) {
        const alert = await repo.getAlert(q, r.alertId);
        if (alert) bus.publish({ kind: 'alert', deviceId, data: alert });
        bus.publish({ kind: 'device', deviceId, data: await repo.getDevice(q, deviceId) });
      }
    } catch (e) { console.error('[call] log missed call', e); }
  };

  /**
   * `missed`: the call ended while still ringing because nobody answered (timeout / reject / ...).
   * `why`: what ended it, for the log.
   */
  function endCall(call: Call, notify: Peer[], missed: boolean, why: string) {
    if (calls.get(call.deviceId) !== call) return;
    calls.delete(call.deviceId);
    const age = call.state === 'active' ? `, active ${Date.now() - call.startedAt} ms` : '';
    console.log(`[call] ${call.deviceId} ended (${call.initiator} call, was ${call.state}${age}): ${why}`);
    if (call.timer) clearTimeout(call.timer);
    for (const p of notify) send(p, { type: 'hangup' });
    if (call.state === 'active') void logEvent(call.deviceId, 'CALL_ENDED', Math.round((Date.now() - call.startedAt) / 1000));
    else if (missed) void logMissed(call);
    publishState(call.deviceId, 'ended', call.initiator);
  }

  function startRinging(call: Call) {
    calls.set(call.deviceId, call);
    call.timer = setTimeout(() => endCall(call, parties(call), true, 'ring timeout'), ringTimeoutMs);
    publishState(call.deviceId, 'ringing', call.initiator);
  }

  function activate(call: Call) {
    if (call.timer) clearTimeout(call.timer);
    call.timer = null;
    call.state = 'active';
    call.startedAt = Date.now();
    void logEvent(call.deviceId, 'CALL_STARTED', null);
    publishState(call.deviceId, 'active', call.initiator);
  }

  /** The other party of `p` in `call` (null if not a participant / not joined yet). */
  function other(call: Call, p: Peer): Peer | null {
    if (p.role === 'device') return call.caregiver;
    return call.caregiver === p ? devices.get(call.deviceId) ?? null : null;
  }

  function onControl(p: Peer, msg: { type?: unknown }) {
    const call = calls.get(p.deviceId);
    const device = devices.get(p.deviceId);
    if (typeof msg.type === 'string') console.log(`[call] ${p.deviceId} <- ${msg.type.slice(0, 20)} from ${who(p)} (call: ${call?.state ?? 'none'})`);
    switch (msg.type) {
      case 'call': {
        if (call) return send(p, { type: 'busy' });
        if (p.role === 'caregiver') {
          if (!device) return send(p, { type: 'error', message: 'Device is offline' });
          const c: Call = { deviceId: p.deviceId, state: 'ringing', initiator: 'caregiver', caregiver: p, timer: null, startedAt: 0 };
          startRinging(c);
          send(device, { type: 'ring' });
        } else {
          const c: Call = { deviceId: p.deviceId, state: 'ringing', initiator: 'device', caregiver: null, timer: null, startedAt: 0 };
          startRinging(c);
          for (const cg of caregivers.get(p.deviceId) ?? []) send(cg, { type: 'ring' });
        }
        return;
      }
      case 'accept': {
        if (!call || call.state !== 'ringing') return send(p, { type: 'error', message: 'No call to accept' });
        if (call.initiator === p.role) return send(p, { type: 'error', message: 'Caller cannot accept' });
        if (p.role === 'caregiver') {
          if (!device) { endCall(call, [p], false, 'device offline on accept'); return; }
          call.caregiver = p;
          activate(call);
          send(device, { type: 'accept' });
          for (const cg of caregivers.get(p.deviceId) ?? []) if (cg !== p) send(cg, { type: 'busy' });
        } else {
          activate(call);
          send(call.caregiver, { type: 'accept' });
        }
        return;
      }
      case 'reject':
      case 'busy': {
        if (!call || call.state !== 'ringing' || call.initiator === p.role) return;
        const to = p.role === 'device' ? call.caregiver : device;
        send(to, { type: msg.type });
        // Caregiver declined the wearer's call = missed outgoing call; a busy watch is not a missed call.
        endCall(call, [], p.role === 'caregiver', `${msg.type} from ${who(p)}`);
        return;
      }
      case 'hangup': {
        if (!call) return;
        // A caregiver dashboard that is not the one in this call cannot end it.
        if (p.role === 'caregiver' && call.caregiver !== p && !(call.state === 'ringing' && call.initiator === 'device')) return;
        // Caregiver's call stopped ringing on the watch without an answer (caregiver gave up / watch
        // timed out locally) = missed incoming call. The wearer cancelling their own call is not missed.
        endCall(call, parties(call, p), call.initiator === 'caregiver', `hangup from ${who(p)}`);
        return;
      }
      default:
        send(p, { type: 'error', message: 'Unknown message type' });
    }
  }

  function onClose(p: Peer, code: number, reason: string) {
    peers.delete(p.ws);
    const call = calls.get(p.deviceId);
    const why = `${who(p)} socket closed (code ${code}${reason ? `, ${reason.slice(0, 80)}` : ''})`;
    console.log(`[call] ${p.deviceId} ${why}`);
    if (p.role === 'device') {
      if (devices.get(p.deviceId) !== p) return; // an older, replaced connection
      if (call) endCall(call, parties(call, p), false, why);
      devices.delete(p.deviceId);
    } else {
      caregivers.get(p.deviceId)?.delete(p);
      if (call && call.caregiver === p) endCall(call, parties(call, p), false, why);
    }
  }

  wss.on('connection', (ws: WebSocket, p: Peer) => {
    peers.set(ws, p);
    console.log(`[call] ${p.deviceId} ${who(p)} connected`);
    ws.on('pong', () => { p.alive = true; });
    ws.on('message', (data: RawData, isBinary: boolean) => {
      p.alive = true;
      if (isBinary) {
        const call = calls.get(p.deviceId);
        if (!call || call.state !== 'active') return;
        const peer = other(call, p);
        const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
        if (peer && buf.length <= MAX_AUDIO_FRAME && peer.ws.readyState === WebSocket.OPEN) peer.ws.send(buf, { binary: true });
        return;
      }
      let msg: { type?: unknown };
      try { msg = JSON.parse(data.toString()); } catch { return send(p, { type: 'error', message: 'Invalid JSON' }); }
      if (!msg || typeof msg !== 'object') return send(p, { type: 'error', message: 'Invalid message' });
      onControl(p, msg);
    });
    ws.on('close', (code: number, reason: Buffer) => onClose(p, code, reason.toString()));
    ws.on('error', () => {});

    if (p.role === 'device') {
      const old = devices.get(p.deviceId);
      // A watch that reconnects has already dropped its call locally (socket lost), so end it here
      // too instead of leaving the caregiver in a silent "active" call on the new socket.
      const call = calls.get(p.deviceId);
      if (old && call) endCall(call, parties(call, old), false, 'device reconnected during the call');
      devices.set(p.deviceId, p);
      if (old) old.ws.close(4000, 'replaced by a newer connection');
    } else {
      let set = caregivers.get(p.deviceId);
      if (!set) caregivers.set(p.deviceId, (set = new Set()));
      set.add(p);
      const call = calls.get(p.deviceId);
      if (call?.state === 'ringing' && call.initiator === 'device') send(p, { type: 'ring' });
      else if (call) send(p, { type: 'busy' });
    }
  });

  async function authenticate(req: IncomingMessage): Promise<Peer | { status: number; text: string }> {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (m) {
      const { rows } = await q('SELECT device_id FROM device_tokens WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(m[1].trim())]);
      if (!rows[0]) return { status: 401, text: 'Unauthorized' };
      return { ws: null as unknown as WebSocket, role: 'device', deviceId: rows[0].device_id, alive: true };
    }
    const url = new URL(req.url ?? '', 'http://x');
    const deviceId = url.searchParams.get('device') ?? '';
    const origin = req.headers.origin;
    // Native app: bearer token in ?access_token= (browsers can't set WebSocket headers); never the cookie.
    if (origin && origin !== o.dashboardOrigin && o.nativeOrigins?.includes(origin)) {
      const token = url.searchParams.get('access_token');
      const c = token ? await caregiverByToken(q, token) : null;
      if (!c) return { status: 401, text: 'Unauthorized' };
      if (!deviceId || !(await repo.caregiverCanCare(q, c.id, deviceId))) return { status: 404, text: 'Not Found' };
      return { ws: null as unknown as WebSocket, role: 'caregiver', deviceId, caregiverId: c.id, alive: true };
    }
    // Caregiver: session cookie + ?device=<id>. Reject foreign origins (cross-site WebSocket hijacking).
    if (origin && origin !== o.dashboardOrigin) {
      let host = '';
      try { host = new URL(origin).host; } catch { /* invalid */ }
      if (host !== req.headers.host) return { status: 403, text: 'Forbidden' };
    }
    await new Promise<void>((resolve) => o.sessionMiddleware(req as any, {} as any, () => resolve()));
    const caregiverId = (req as any).session?.caregiverId as number | undefined;
    if (!caregiverId) return { status: 401, text: 'Unauthorized' };
    if (!deviceId || !(await repo.caregiverCanCare(q, caregiverId, deviceId))) return { status: 404, text: 'Not Found' };
    return { ws: null as unknown as WebSocket, role: 'caregiver', deviceId, caregiverId, alive: true };
  }

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? '', 'http://x').pathname !== CALL_PATH) return; // not ours: leave for other handlers
    socket.on('error', () => {});
    authenticate(req).then(
      (r) => {
        if (!('role' in r)) return reject(socket, r.status, r.text);
        wss.handleUpgrade(req, socket, head, (ws) => { r.ws = ws; wss.emit('connection', ws, r); });
      },
      (e) => { console.error('[call] upgrade', e); reject(socket, 500, 'Internal Server Error'); },
    );
  };
  server.on('upgrade', onUpgrade);

  // Keepalive: ping every 25 s, drop peers that did not answer the previous ping.
  const ping = setInterval(() => {
    for (const [ws, p] of peers) {
      if (!p.alive) { console.log(`[call] ${p.deviceId} ${who(p)} missed keepalive, terminating`); ws.terminate(); continue; }
      p.alive = false;
      ws.ping();
    }
  }, o.pingIntervalMs ?? 25_000);
  ping.unref();

  return {
    wss,
    /** current call state per device (for tests / diagnostics) */
    state: (deviceId: string) => calls.get(deviceId)?.state ?? 'idle',
    isDeviceConnected: (deviceId: string) => devices.has(deviceId),
    close() {
      clearInterval(ping);
      server.off('upgrade', onUpgrade);
      for (const c of calls.values()) if (c.timer) clearTimeout(c.timer);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
