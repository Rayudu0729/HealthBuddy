import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { pushMessageFor, startPushNotifier, type PushMessage, type PushSender } from '../src/push';
import { processOutboxOnce } from '../src/outbox';
import { ev, setup } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let devToken: string;

const nativeLogin = async (email = 'a@x.io') => {
  const res = await request(c.app).post('/api/v1/auth/login').send({ email, password: 'pw12345', client: 'native' });
  expect(res.status).toBe(200);
  return res.body.token as string;
};
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/** GET /api/v1/stream status code (the stream itself stays open, so abort after the headers). */
function streamStatus(path: string) {
  return new Promise<number>((resolve, reject) => {
    const server = http.createServer(c.app).listen(0, '127.0.0.1', () => {
      const req = http.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, (res) => {
        resolve(res.statusCode!);
        req.destroy();
        server.close();
      });
      req.on('error', reject);
    });
  });
}

beforeEach(async () => {
  c = await setup();
  devToken = await c.addDevice('dev-a');
  await c.addDevice('dev-b');
  await c.addCaregiver('a@x.io', ['dev-a']);
  await c.addCaregiver('b@x.io', ['dev-b']);
});

describe('native app bearer auth', () => {
  it('native login returns a token (stored hashed) and no cookie; web login unchanged', async () => {
    const res = await request(c.app).post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345', client: 'native' });
    expect(res.body.caregiver).toMatchObject({ email: 'a@x.io' });
    expect(res.body.token).toMatch(/^[\w-]{40,}$/);
    expect(res.headers['set-cookie']).toBeUndefined();
    const stored = (await c.q('SELECT token_hash FROM caregiver_tokens')).rows;
    expect(stored).toHaveLength(1);
    expect(stored[0].token_hash).not.toBe(res.body.token);

    const web = await request(c.app).post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
    expect(web.body.token).toBeUndefined();
    expect(web.headers['set-cookie']).toBeDefined();
  });

  it('bearer token reaches caregiver endpoints with the same ownership rules', async () => {
    const t = await nativeLogin();
    expect((await request(c.app).get('/api/v1/auth/me').set(auth(t))).body.caregiver.email).toBe('a@x.io');
    const list = await request(c.app).get('/api/v1/devices').set(auth(t));
    expect(list.body.devices.map((d: { id: string }) => d.id)).toEqual(['dev-a']);
    expect((await request(c.app).get('/api/v1/devices/dev-b').set(auth(t))).status).toBe(404);
    expect((await request(c.app).get('/api/v1/devices').set(auth('nope'))).status).toBe(401);
    // a device token is not a caregiver token
    expect((await request(c.app).get('/api/v1/devices').set(auth(devToken))).status).toBe(401);
  });

  it('?access_token= works only on /stream', async () => {
    const t = await nativeLogin();
    expect((await request(c.app).get(`/api/v1/devices?access_token=${t}`)).status).toBe(401);
    expect(await streamStatus(`/api/v1/stream?access_token=${t}`)).toBe(200);
    expect(await streamStatus('/api/v1/stream?access_token=wrong')).toBe(401);
  });

  it('logout revokes the token; expired tokens are rejected', async () => {
    const t = await nativeLogin();
    expect((await request(c.app).post('/api/v1/auth/logout').set(auth(t))).status).toBe(204);
    expect((await request(c.app).get('/api/v1/auth/me').set(auth(t))).status).toBe(401);

    const t2 = await nativeLogin();
    await c.q('UPDATE caregiver_tokens SET expires_at = $1 WHERE revoked_at IS NULL', [new Date(Date.now() - 1000)]);
    expect((await request(c.app).get('/api/v1/auth/me').set(auth(t2))).status).toBe(401);
  });
});

describe('CORS', () => {
  it('dashboard origin gets credentialed CORS; native origins get CORS without credentials; others none', async () => {
    const web = await request(c.app).get('/health').set('Origin', 'http://localhost:5173');
    expect(web.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(web.headers['access-control-allow-credentials']).toBe('true');

    for (const origin of ['capacitor://localhost', 'https://localhost']) {
      const pre = await request(c.app).options('/api/v1/devices').set('Origin', origin)
        .set('Access-Control-Request-Method', 'GET').set('Access-Control-Request-Headers', 'authorization');
      expect(pre.status).toBe(204);
      expect(pre.headers['access-control-allow-origin']).toBe(origin);
      expect(pre.headers['access-control-allow-credentials']).toBeUndefined();
      expect(pre.headers['access-control-allow-headers']).toMatch(/authorization/i);
    }

    const evil = await request(c.app).get('/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('native origins cannot use the session cookie (no credentials allowed for them)', async () => {
    const pre = await request(c.app).options('/api/v1/devices').set('Origin', 'capacitor://localhost').set('Access-Control-Request-Method', 'GET');
    expect(pre.headers['access-control-allow-credentials']).toBeUndefined();
  });
});

describe('push token registration', () => {
  it('requires sign-in and a valid body', async () => {
    expect((await request(c.app).post('/api/v1/push/register').send({ token: 'x', platform: 'android' })).status).toBe(401);
    const t = await nativeLogin();
    expect((await request(c.app).post('/api/v1/push/register').set(auth(t)).send({ token: 'x', platform: 'web' })).status).toBe(400);
    expect((await request(c.app).post('/api/v1/push/register').set(auth(t)).send({ platform: 'android' })).status).toBe(400);
  });

  it('stores one row per phone token, moves it on account switch, and unregisters', async () => {
    const ta = await nativeLogin('a@x.io');
    const tb = await nativeLogin('b@x.io');
    const r1 = await request(c.app).post('/api/v1/push/register').set(auth(ta)).send({ token: 'fcm-1', platform: 'android' });
    expect(r1.status).toBe(200);
    expect(r1.body).toEqual({ push_enabled: false });
    await request(c.app).post('/api/v1/push/register').set(auth(ta)).send({ token: 'fcm-1', platform: 'android' });
    expect((await c.q('SELECT * FROM push_tokens')).rows).toHaveLength(1);

    await request(c.app).post('/api/v1/push/register').set(auth(tb)).send({ token: 'fcm-1', platform: 'android' });
    const rows = (await c.q('SELECT p.token, c.email FROM push_tokens p JOIN caregivers c ON c.id = p.caregiver_id')).rows;
    expect(rows).toEqual([{ token: 'fcm-1', email: 'b@x.io' }]);

    // a's unregister can't remove b's row
    expect((await request(c.app).delete('/api/v1/push/register').set(auth(ta)).send({ token: 'fcm-1' })).status).toBe(204);
    expect((await c.q('SELECT * FROM push_tokens')).rows).toHaveLength(1);
    await request(c.app).delete('/api/v1/push/register').set(auth(tb)).send({ token: 'fcm-1' });
    expect((await c.q('SELECT * FROM push_tokens')).rows).toHaveLength(0);
  });

  it('reports push_enabled when FCM is configured', async () => {
    c = await setup({ pushEnabled: true });
    await c.addCaregiver('a@x.io', []);
    const t = await nativeLogin();
    const r = await request(c.app).post('/api/v1/push/register').set(auth(t)).send({ token: 'fcm-1', platform: 'ios' });
    expect(r.body).toEqual({ push_enabled: true });
  });
});

describe('push notifier', () => {
  function fakeSender(invalid: string[] = []) {
    const sent: { tokens: string[]; msg: PushMessage }[] = [];
    let done: () => void = () => {};
    const sender: PushSender = { async send(tokens, msg) { sent.push({ tokens, msg }); return { invalid }; } };
    const next = () => new Promise<void>((r) => { done = r; });
    return { sent, sender, onDone: () => done(), next };
  }
  const register = async (email: string, token: string) => {
    const t = await nativeLogin(email);
    await request(c.app).post('/api/v1/push/register').set(auth(t)).send({ token, platform: 'android' });
  };
  const post = (type: string) => request(c.app).post('/api/v1/events').set(auth(devToken)).send(ev(type));

  it('pushes new SOS/STRAP_OPEN/FALL alerts once to the owning caregiver only, not updates', async () => {
    await register('a@x.io', 'fcm-a');
    await register('b@x.io', 'fcm-b');
    const f = fakeSender();
    startPushNotifier({ db: c.db, bus: c.bus, sender: f.sender, onDone: f.onDone });

    let wait = f.next();
    const sos = await post('SOS');
    await wait;
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].tokens).toEqual(['fcm-a']);
    expect(f.sent[0].msg).toMatchObject({
      title: 'Bindu: SOS',
      data: { device_id: 'dev-a', deviceId: 'dev-a', alert_id: String(sos.body.alert.id), alertId: String(sos.body.alert.id), eventId: sos.body.event.event_id, type: 'SOS' },
      tag: `alert-${sos.body.alert.id}`,
    });

    wait = f.next();
    await post('STRAP_OPEN');
    await wait;
    // acknowledging re-publishes the SOS alert (state acknowledged): no second push
    const t = await nativeLogin('a@x.io');
    await request(c.app).post(`/api/v1/alerts/${sos.body.alert.id}/acknowledge`).set(auth(t));
    wait = f.next();
    await post('FALL');
    await wait;
    expect(f.sent.map((s) => s.msg.data.type)).toEqual(['SOS', 'STRAP_OPEN', 'FALL']);
  });

  it('pushes to the owner and every shared caregiver, and for BATTERY_LOW events', async () => {
    await c.addCaregiver('s@x.io', ['dev-a'], 'caregiver');
    await register('a@x.io', 'fcm-a');
    await register('a@x.io', 'fcm-a2');
    await register('s@x.io', 'fcm-s');
    await register('b@x.io', 'fcm-b');
    const f = fakeSender();
    startPushNotifier({ db: c.db, bus: c.bus, sender: f.sender, onDone: f.onDone });
    const wait = f.next();
    const r = await request(c.app).post('/api/v1/events').set(auth(devToken)).send({ ...ev('BATTERY_LOW'), value: 12 });
    expect(r.status).toBe(201);
    await wait;
    expect(f.sent).toHaveLength(1);
    expect([...f.sent[0].tokens].sort()).toEqual(['fcm-a', 'fcm-a2', 'fcm-s']);
    expect(f.sent[0].msg.data).toEqual({ device_id: 'dev-a', deviceId: 'dev-a', type: 'BATTERY_LOW', eventId: r.body.event.event_id });
  });

  it('a throwing push sender never blocks the event response or the SMS', async () => {
    await register('a@x.io', 'fcm-a');
    let done: () => void = () => {};
    const finished = new Promise<void>((r) => { done = r; });
    const sender: PushSender = { async send() { throw new Error('fcm down'); } };
    startPushNotifier({ db: c.db, bus: c.bus, sender, onDone: () => done() });
    const r = await post('SOS');
    expect(r.status).toBe(201);
    await finished;
    expect(await processOutboxOnce(c.outboxOpts)).toBe(1);
    expect(c.sms.sent).toHaveLength(1);
  });

  it('deletes tokens FCM reports as invalid', async () => {
    await register('a@x.io', 'fcm-dead');
    const f = fakeSender(['fcm-dead']);
    startPushNotifier({ db: c.db, bus: c.bus, sender: f.sender, onDone: f.onDone });
    const wait = f.next();
    await post('SOS');
    await wait;
    expect((await c.q('SELECT * FROM push_tokens')).rows).toHaveLength(0);
  });

  it('message text per alert type', () => {
    const base = { id: 7, device_id: 'dev-a' } as Parameters<typeof pushMessageFor>[0];
    expect(pushMessageFor({ ...base, type: 'MISSED_CALL' }, 'Grandma').body).toBe('Grandma tried to call you');
    expect(pushMessageFor({ ...base, type: 'FALL' }, 'Grandma').title).toBe('Bindu: Possible fall');
  });
});
