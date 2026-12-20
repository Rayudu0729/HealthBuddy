import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { BusMessage } from '../src/bus';
import { attachCallServer } from '../src/call';
import { NATIVE_ORIGINS, setup } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let server: http.Server;
let calls: ReturnType<typeof attachCallServer>;
let base: string;
let token: string;
let cookie: string;
let busLog: BusMessage[];
const open: WebSocket[] = [];

/** WS client that queues messages so tests can await them in order. */
function client(ws: WebSocket) {
  const queue: (object | Buffer)[] = [];
  const waiters: ((m: object | Buffer) => void)[] = [];
  ws.on('message', (d, isBinary) => {
    const m = isBinary ? Buffer.from(d as Buffer) : JSON.parse(d.toString());
    const w = waiters.shift();
    if (w) w(m); else queue.push(m);
  });
  return {
    ws,
    next: (ms = 2000) => new Promise<any>((resolve, reject) => {
      if (queue.length) return resolve(queue.shift());
      const t = setTimeout(() => reject(new Error('timeout waiting for message')), ms);
      waiters.push((m) => { clearTimeout(t); resolve(m); });
    }),
    send: (m: object) => ws.send(JSON.stringify(m)),
    pending: () => queue.length,
  };
}

function connect(headers: Record<string, string>, query = '') {
  return new Promise<ReturnType<typeof client>>((resolve, reject) => {
    const ws = new WebSocket(`${base}/api/v1/call/ws${query}`, { headers });
    open.push(ws);
    const cl = client(ws);
    ws.once('open', () => resolve(cl));
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once('error', reject);
  });
}
const device = (t = token) => connect({ Authorization: 'Bearer ' + t });
const caregiver = (dev = 'dev-a', ck = cookie) => connect({ Cookie: ck, Origin: 'http://localhost:5173' }, `?device=${dev}`);
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const callStates = () => busLog.filter((m) => m.kind === 'call').map((m) => (m.data as { state: string }).state);

async function loginCookie(email: string) {
  const res = await request(c.app).post('/api/v1/auth/login').send({ email, password: 'pw12345' });
  return (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
}

beforeEach(async () => {
  c = await setup();
  token = await c.addDevice('dev-a');
  await c.addDevice('dev-b');
  await c.addCaregiver('a@x.io', ['dev-a']);
  await c.addCaregiver('b@x.io', ['dev-b']);
  busLog = [];
  c.bus.subscribe((m) => busLog.push(m));
  server = http.createServer(c.app);
  calls = attachCallServer(server, { db: c.db, bus: c.bus, sessionMiddleware: c.app.locals.sessionMiddleware, dashboardOrigin: 'http://localhost:5173', nativeOrigins: NATIVE_ORIGINS, caregiverSmsTo: '+15550001111', ringTimeoutMs: 300 });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cookie = await loginCookie('a@x.io');
});

afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  calls.close();
  await new Promise((r) => server.close(r));
});

describe('call websocket auth', () => {
  it('rejects bad device tokens, missing sessions, foreign devices and foreign origins', async () => {
    await expect(device('bad')).rejects.toThrow('HTTP 401');
    await expect(connect({}, '?device=dev-a')).rejects.toThrow('HTTP 401');
    await expect(caregiver('dev-b')).rejects.toThrow('HTTP 404');
    await expect(connect({ Cookie: cookie, Origin: 'https://evil.example' }, '?device=dev-a')).rejects.toThrow('HTTP 403');
    const d = await device();
    const g = await caregiver();
    expect(d.ws.readyState).toBe(WebSocket.OPEN);
    expect(g.ws.readyState).toBe(WebSocket.OPEN);
    expect(calls.isDeviceConnected('dev-a')).toBe(true);
  });

  it('native app origin authenticates with ?access_token= and never with the cookie', async () => {
    const res = await request(c.app).post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345', client: 'native' });
    const t = res.body.token as string;
    const native = { Origin: 'capacitor://localhost' };
    await expect(connect({ ...native, Cookie: cookie }, '?device=dev-a')).rejects.toThrow('HTTP 401');
    await expect(connect(native, '?device=dev-a&access_token=wrong')).rejects.toThrow('HTTP 401');
    await expect(connect(native, `?device=dev-b&access_token=${t}`)).rejects.toThrow('HTTP 404');
    // the query token is not accepted from the web origin (cookie only there)
    await expect(connect({ Origin: 'http://localhost:5173' }, `?device=dev-a&access_token=${t}`)).rejects.toThrow('HTTP 401');
    const g = await connect({ Origin: 'https://localhost' }, `?device=dev-a&access_token=${t}`);
    expect(g.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe('call flow', () => {
  it('caregiver calls, device accepts, audio relays both ways, hangup ends and logs', async () => {
    const d = await device();
    const g = await caregiver();
    g.send({ type: 'call' });
    expect(await d.next()).toEqual({ type: 'ring' });
    expect(calls.state('dev-a')).toBe('ringing');

    // no relay while ringing
    g.ws.send(Buffer.alloc(640, 1));
    await tick();
    expect(d.pending()).toBe(0);

    d.send({ type: 'accept' });
    expect(await g.next()).toEqual({ type: 'accept' });
    expect(calls.state('dev-a')).toBe('active');

    const up = Buffer.alloc(640, 7);
    d.ws.send(up);
    expect(Buffer.compare(await g.next(), up)).toBe(0);
    const down = Buffer.alloc(640, 9);
    g.ws.send(down);
    expect(Buffer.compare(await d.next(), down)).toBe(0);

    g.send({ type: 'hangup' });
    expect(await d.next()).toEqual({ type: 'hangup' });
    expect(calls.state('dev-a')).toBe('idle');
    await tick();
    const types = (await c.q('SELECT type FROM events ORDER BY id')).rows.map((r) => r.type);
    expect(types).toEqual(['CALL_STARTED', 'CALL_ENDED']);
    expect((await c.q('SELECT * FROM alerts')).rows).toHaveLength(0);
    expect(callStates()).toEqual(['ringing', 'active', 'ended']);
  });

  it('device-initiated call notifies via SSE bus; a caregiver connecting later gets ring and can accept', async () => {
    const d = await device();
    d.send({ type: 'call' });
    await tick();
    expect(busLog.find((m) => m.kind === 'call')).toMatchObject({ deviceId: 'dev-a', data: { device_id: 'dev-a', state: 'ringing' } });
    const g = await caregiver();
    expect(await g.next()).toEqual({ type: 'ring' });
    g.send({ type: 'accept' });
    expect(await d.next()).toEqual({ type: 'accept' });
    d.send({ type: 'hangup' });
    expect(await g.next()).toEqual({ type: 'hangup' });
  });

  it('rejects, busy for a second call, offline device and ring timeout', async () => {
    const g = await caregiver();
    g.send({ type: 'call' });
    expect(await g.next()).toEqual({ type: 'error', message: 'Device is offline' });

    const d = await device();
    g.send({ type: 'call' });
    expect(await d.next()).toEqual({ type: 'ring' });
    d.send({ type: 'call' });
    expect(await d.next()).toEqual({ type: 'busy' });
    d.send({ type: 'reject' });
    expect(await g.next()).toEqual({ type: 'reject' });
    expect(calls.state('dev-a')).toBe('idle');

    g.send({ type: 'call' });
    expect(await d.next()).toEqual({ type: 'ring' });
    // ringTimeoutMs = 300 in tests (30 s in production)
    expect(await d.next()).toEqual({ type: 'hangup' });
    expect(await g.next()).toEqual({ type: 'hangup' });
    expect(calls.state('dev-a')).toBe('idle');
    await tick();
    // never active -> no CALL_STARTED/ENDED; the timeout is a missed incoming call (no alert, no SMS)
    const evs = (await c.q('SELECT type, direction FROM events')).rows;
    expect(evs).toEqual([{ type: 'MISSED_CALL', direction: 'incoming' }]);
    expect((await c.q('SELECT * FROM alerts')).rows).toHaveLength(0);
    const missed = busLog.find((m) => m.kind === 'event');
    expect(missed?.data).toMatchObject({ type: 'MISSED_CALL', direction: 'incoming', device_id: 'dev-a' });
  });

  it('wearer call nobody answers -> MISSED_CALL outgoing, alert and SMS with last known location', async () => {
    await c.q(
      `INSERT INTO events (device_id, event_id, type, device_ts, lat, lon, fix_age_s) VALUES ('dev-a', 'e1', 'SOS', now(), 17.385, 78.4867, 12)`,
    );
    const d = await device();
    d.send({ type: 'call' });
    expect(await d.next()).toEqual({ type: 'hangup' }); // ring timeout
    const alerted = () => busLog.some((m) => m.kind === 'alert' && (m.data as { type: string }).type === 'MISSED_CALL');
    await vi.waitFor(() => expect(alerted()).toBe(true), { timeout: 5000 });
    const ev = (await c.q("SELECT type, direction FROM events WHERE type = 'MISSED_CALL'")).rows;
    expect(ev).toEqual([{ type: 'MISSED_CALL', direction: 'outgoing' }]);
    const alerts = (await c.q('SELECT * FROM alerts')).rows;
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ type: 'MISSED_CALL', state: 'open' });
    const sms = (await c.q('SELECT * FROM sms_outbox')).rows;
    expect(sms).toHaveLength(1);
    expect(sms[0].content).toMatch(/^Bindu \(Watch dev-a\) tried to call you\. Last known location: https:\/\/maps\.google\.com\/\?q=17\.385000,78\.486700 /);
  });

  it('caregiver rejecting the wearer call is a missed outgoing call; wearer cancelling is not', async () => {
    const d = await device();
    const g = await caregiver();
    d.send({ type: 'call' });
    expect(await g.next()).toEqual({ type: 'ring' });
    d.send({ type: 'hangup' }); // wearer gave up
    expect(await g.next()).toEqual({ type: 'hangup' });
    await tick();
    expect((await c.q('SELECT * FROM events')).rows).toHaveLength(0);

    d.send({ type: 'call' });
    expect(await g.next()).toEqual({ type: 'ring' });
    g.send({ type: 'reject' });
    expect(await d.next()).toEqual({ type: 'reject' });
    await tick(100);
    expect((await c.q('SELECT type, direction FROM events')).rows).toEqual([{ type: 'MISSED_CALL', direction: 'outgoing' }]);
    const sms = (await c.q('SELECT content FROM sms_outbox')).rows;
    expect(sms).toEqual([{ content: 'Bindu (Watch dev-a) tried to call you' }]);
  });

  it('missed outgoing call SMS goes to every emergency contact (not the fallback)', async () => {
    await c.q("INSERT INTO emergency_contacts (device_id, position, name, phone) VALUES ('dev-a', 0, 'Ravi', '+919800000001'), ('dev-a', 1, 'Sita', '+919800000002')");
    const d = await device();
    d.send({ type: 'call' });
    expect(await d.next()).toEqual({ type: 'hangup' }); // ring timeout
    await tick(100);
    const sms = (await c.q('SELECT to_number, content FROM sms_outbox ORDER BY id')).rows;
    expect(sms.map((s) => s.to_number)).toEqual(['+919800000001', '+919800000002']);
    expect(new Set(sms.map((s) => s.content)).size).toBe(1);
  });

  it('a dropped connection hangs up the other side', async () => {
    const d = await device();
    const g = await caregiver();
    g.send({ type: 'call' });
    await d.next();
    d.send({ type: 'accept' });
    await g.next();
    d.ws.close();
    expect(await g.next()).toEqual({ type: 'hangup' });
    expect(calls.state('dev-a')).toBe('idle');
  });

  it('a watch reconnecting mid-call (old socket silently dead) ends the call', async () => {
    const d = await device();
    const g = await caregiver();
    g.send({ type: 'call' });
    await d.next();
    d.send({ type: 'accept' });
    await g.next();
    const d2 = await device();
    expect(await g.next()).toEqual({ type: 'hangup' });
    expect(calls.state('dev-a')).toBe('idle');
    expect(d2.pending()).toBe(0);
    await tick();
    const ended = (await c.q("SELECT value FROM events WHERE type = 'CALL_ENDED'")).rows;
    expect(ended).toHaveLength(1);
  });
});
