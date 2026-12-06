import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { BusMessage } from '../src/bus';
import { attachCallServer } from '../src/call';
import { setup } from './helpers';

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
  calls = attachCallServer(server, { db: c.db, bus: c.bus, sessionMiddleware: c.app.locals.sessionMiddleware, dashboardOrigin: 'http://localhost:5173', ringTimeoutMs: 300 });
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
    expect((await c.q('SELECT * FROM events')).rows).toHaveLength(0); // never active -> nothing logged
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
});
