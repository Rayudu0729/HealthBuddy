import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BusMessage } from '../src/bus';
import { mapVitals } from '../src/repo';
import { ev, setup } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let token: string;
let busLog: BusMessage[];

const post = (body: object, t = token) => request(c.app).post('/api/v1/events').set('Authorization', 'Bearer ' + t).send(body);
async function login(email = 'a@x.io', app = c.app) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password: 'pw12345' });
  return agent;
}

beforeEach(async () => {
  c = await setup();
  token = await c.addDevice('dev-a');
  await c.addDevice('dev-b');
  await c.addCaregiver('a@x.io', ['dev-a']);
  await c.addCaregiver('b@x.io', ['dev-b']);
  busLog = [];
  c.bus.subscribe((m) => busLog.push(m));
});

describe('VITALS events', () => {
  it('stores hr/spo2 without alert or SMS, publishes SSE vitals and lists newest first', async () => {
    const r1 = await post(ev('VITALS', { value: 72, hr: 72, spo2: 97, ts: '2026-12-06T10:00:00Z' }));
    expect(r1.status).toBe(201);
    expect(r1.body.alert).toBeNull();
    const r2 = await post(ev('VITALS', { value: 80, hr: 80, spo2: 95, ts: '2026-12-06T10:05:00Z' }));
    expect(r2.status).toBe(201);
    expect((await c.q('SELECT * FROM alerts')).rows).toHaveLength(0);
    expect((await c.q('SELECT * FROM sms_outbox')).rows).toHaveLength(0);
    expect(busLog.filter((m) => m.kind === 'vitals').map((m) => (m.data as { hr: number }).hr)).toEqual([72, 80]);

    const a = await login();
    const list = await a.get('/api/v1/devices/dev-a/vitals?limit=50');
    expect(list.status).toBe(200);
    expect(list.body.vitals).toHaveLength(2);
    expect(list.body.vitals[0]).toMatchObject({ device_id: 'dev-a', hr: 80, spo2: 95, measured_at: '2026-12-06T10:05:00.000Z' });
    const dev = await a.get('/api/v1/devices/dev-a');
    expect(dev.body.device.vitals).toEqual({ hr: 80, spo2: 95, measured_at: '2026-12-06T10:05:00.000Z' });
    expect((await a.get('/api/v1/devices/dev-b/vitals')).status).toBe(404);

    // duplicate event_id does not store a second row
    const dup = ev('VITALS', { hr: 70, spo2: 99 });
    await post(dup);
    expect((await post(dup)).status).toBe(200);
    expect((await c.q('SELECT * FROM vitals')).rows).toHaveLength(3);
  });

  it('accepts HR-only VITALS (HW-827) and stores spo2 as null', async () => {
    const r = await post(ev('VITALS', { value: 74, hr: 74, ts: '2026-12-06T11:00:00Z' }));
    expect(r.status).toBe(201);
    expect(r.body.alert).toBeNull();
    expect((await c.q('SELECT spo2 FROM vitals')).rows).toEqual([{ spo2: null }]);
    const a = await login();
    const list = await a.get('/api/v1/devices/dev-a/vitals');
    expect(list.body.vitals[0]).toMatchObject({ hr: 74, spo2: null });
    const dev = await a.get('/api/v1/devices/dev-a');
    expect(dev.body.device.vitals).toEqual({ hr: 74, spo2: null, measured_at: '2026-12-06T11:00:00.000Z' });
  });

  it('mapVitals keeps a missing spo2 as null (never 0)', () => {
    const row = { id: 1, device_id: 'd', event_id: 'e', hr: 70, measured_at: new Date('2026-12-06T10:00:00Z'), received_at: new Date('2026-12-06T10:00:01Z') };
    expect(mapVitals({ ...row, spo2: null }).spo2).toBeNull();
    expect(mapVitals({ ...row, spo2: 96 }).spo2).toBe(96);
  });

  it('requires integer hr in range; spo2 optional but range-checked', async () => {
    expect((await post(ev('VITALS', { value: 72 }))).status).toBe(400);
    expect((await post(ev('VITALS', { spo2: 97 }))).status).toBe(400);
    expect((await post(ev('VITALS', { hr: 72.5, spo2: 97 }))).status).toBe(400);
    expect((await post(ev('VITALS', { hr: 72, spo2: 101 }))).status).toBe(400);
    expect((await post(ev('VITALS', { hr: 300, spo2: 97 }))).status).toBe(400);
  });
});

describe('battery and stand-up guard', () => {
  it('HEARTBEAT battery updates the device (newest device ts wins); BATTERY_LOW and STANDUP_WARNING are stored without alerts', async () => {
    expect((await post(ev('HEARTBEAT', { battery: 55, ts: '2026-12-06T10:00:00Z' }))).status).toBe(201);
    await post(ev('HEARTBEAT', { battery: 60, ts: '2026-12-06T09:00:00Z' })); // late, older reading
    const a = await login();
    let d = (await a.get('/api/v1/devices/dev-a')).body.device;
    expect(d).toMatchObject({ battery: 55, battery_at: '2026-12-06T10:00:00.000Z', language: 'en', vitals: null });

    expect((await post(ev('BATTERY_LOW', { value: 12, ts: '2026-12-06T11:00:00Z' }))).status).toBe(201);
    d = (await a.get('/api/v1/devices')).body.devices[0];
    expect(d.battery).toBe(12);
    expect((await post(ev('HEARTBEAT', { battery: 101 }))).status).toBe(400);

    const s = await post(ev('STANDUP_WARNING', { mode: 'DAY' }));
    expect(s.status).toBe(201);
    expect(s.body.alert).toBeNull();
    expect((await c.q('SELECT * FROM alerts')).rows).toHaveLength(0);
    expect((await c.q('SELECT * FROM sms_outbox')).rows).toHaveLength(0);
    const types = (await a.get('/api/v1/devices/dev-a/events')).body.events.map((e: { type: string }) => e.type);
    expect(types.slice(0, 2)).toEqual(['STANDUP_WARNING', 'BATTERY_LOW']);
  });
});

describe('PATCH /devices/:id', () => {
  it('sets the assistant language (owner only)', async () => {
    const a = await login();
    const r = await a.patch('/api/v1/devices/dev-a').send({ language: 'te' });
    expect(r.status).toBe(200);
    expect(r.body.device.language).toBe('te');
    expect(busLog.some((m) => m.kind === 'device' && (m.data as { language: string }).language === 'te')).toBe(true);
    expect((await a.patch('/api/v1/devices/dev-a').send({ language: 'fr' })).status).toBe(400);
    expect((await a.patch('/api/v1/devices/dev-a').send({ language: 'hi', foo: 'x' })).status).toBe(400);
    expect((await a.patch('/api/v1/devices/dev-b').send({ language: 'hi' })).status).toBe(404);
    expect((await request(c.app).patch('/api/v1/devices/dev-a').send({ language: 'hi' })).status).toBe(401);
  });
});

describe('production hosting', () => {
  it('serves app/dist with SPA fallback, keeps /api JSON 404s, and sets Secure cookies behind an HTTPS proxy', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bindu-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>Bindu</title>');
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'assets', 'a.js'), 'console.log(1)');
    c = await setup({ config: { appDist: dist, trustProxy: 'loopback, linklocal, uniquelocal', cookieSecure: 'auto' } });
    await c.addCaregiver('a@x.io', []);

    const root = await request(c.app).get('/');
    expect(root.status).toBe(200);
    expect(root.text).toContain('<title>Bindu</title>');
    expect((await request(c.app).get('/devices/dev-a')).text).toContain('<title>Bindu</title>');
    const js = await request(c.app).get('/assets/a.js');
    expect(js.status).toBe(200);
    expect(js.headers['cache-control']).toContain('immutable');
    const api404 = await request(c.app).get('/api/v1/nope');
    expect(api404.status).toBe(404);
    expect(api404.body).toEqual({ error: 'Not found' });

    const cfg = await request(c.app).get('/config.js');
    expect(cfg.status).toBe(200);
    expect(cfg.headers['content-type']).toContain('javascript');
    expect(cfg.text).toBe('window.__BINDU_CONFIG__={"mapsApiKey":""};\n');

    const https = await request(c.app).post('/api/v1/auth/login').set('X-Forwarded-Proto', 'https').send({ email: 'a@x.io', password: 'pw12345' });
    expect(https.status).toBe(200);
    expect(String(https.headers['set-cookie'])).toMatch(/;\s*Secure/i);
    const plain = await request(c.app).post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
    expect(String(plain.headers['set-cookie'])).not.toMatch(/Secure/i);
  });

  it('serves the runtime Maps key at /config.js, escaped for a script tag', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bindu-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>Bindu</title>');
    c = await setup({ config: { appDist: dist, mapsApiKey: 'AIza-test</script>' } });
    const cfg = await request(c.app).get('/config.js');
    expect(cfg.headers['cache-control']).toBe('no-cache');
    expect(cfg.text).not.toContain('</script>');
    const w: { __BINDU_CONFIG__?: { mapsApiKey: string } } = {};
    new Function('window', cfg.text)(w);
    expect(w.__BINDU_CONFIG__).toEqual({ mapsApiKey: 'AIza-test</script>' });
  });
});
