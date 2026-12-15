import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BusMessage } from '../src/bus';
import { setup } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let token: string;
let busLog: BusMessage[];
let clock: number;

const devPost = (path: string, body: object, t = token) =>
  request(c.app).post('/api/v1' + path).set('Authorization', 'Bearer ' + t).send(body);
async function login(email = 'a@x.io') {
  const agent = request.agent(c.app);
  await agent.post('/api/v1/auth/login').send({ email, password: 'pw12345' });
  return agent;
}
const kinds = (k: string) => busLog.filter((m) => m.kind === k).map((m) => m.data as any);
const fix = { status: 'fix', lat: 17.385, lon: 78.4867, fix_age_s: 4, sats: 7, hdop: 1.2 };

beforeEach(async () => {
  clock = Date.parse('2026-12-16T10:00:00Z');
  c = await setup({ now: () => clock });
  token = await c.addDevice('dev-a');
  await c.addDevice('dev-b');
  await c.addCaregiver('a@x.io', ['dev-a']);
  await c.addCaregiver('b@x.io', ['dev-b']);
  await c.addCaregiver('shared@x.io', ['dev-a'], 'caregiver');
  busLog = [];
  c.bus.subscribe((m) => busLog.push(m));
});

describe('locate now', () => {
  it('caregiver request -> watch poll -> fix upload -> SSE location, request cleared', async () => {
    expect((await devPost('/device/location/poll', {})).body).toEqual({ locate: false, track: null });
    const a = await login();
    const r = await a.post('/api/v1/devices/dev-a/location/locate');
    expect(r.status).toBe(202);
    expect(r.body.state).toMatchObject({ device_id: 'dev-a', locate_pending: true, tracking: false });
    expect(kinds('location_state')).toHaveLength(1);

    expect((await devPost('/device/location/poll', {})).body).toEqual({ locate: true, track: null });
    const up = await devPost('/device/location', { reason: 'locate', ...fix });
    expect(up.status).toBe(201);
    expect(up.body.stored).toBe(true);
    expect(kinds('location')[0]).toMatchObject({ device_id: 'dev-a', reason: 'locate', status: 'fix', lat: 17.385, lon: 78.4867, fix_age_s: 4, sats: 7 });
    expect(up.body.locate).toBe(false);
    expect(kinds('location')).toHaveLength(1);
    expect(kinds('location_state').at(-1)).toMatchObject({ locate_pending: false });

    const g = await a.get('/api/v1/devices/dev-a/location');
    expect(g.body.state.locate_pending).toBe(false);
    expect(g.body.fixes).toHaveLength(1);
    expect(g.body.fixes[0].lat).toBe(17.385);
  });

  it('stores a "no fix" answer (GPS disabled / no fix yet)', async () => {
    const a = await login();
    await a.post('/api/v1/devices/dev-a/location/locate');
    const up = await devPost('/device/location', { reason: 'locate', status: 'disabled' });
    expect(up.status).toBe(201);
    expect(up.body.stored).toBe(true);
    expect(kinds('location')[0]).toMatchObject({ status: 'disabled', lat: null, lon: null });
  });

  it('expires an unanswered request after 5 minutes; a late upload is not stored', async () => {
    const a = await login();
    await a.post('/api/v1/devices/dev-a/location/locate');
    clock += 301_000;
    expect((await devPost('/device/location/poll', {})).body.locate).toBe(false);
    const up = await devPost('/device/location', { reason: 'locate', ...fix });
    expect(up.status).toBe(200);
    expect(up.body.stored).toBe(false);
    expect((await c.q('SELECT * FROM location_fixes')).rows).toHaveLength(0);
  });

  it('shared caregivers may locate; other caregivers get 404; no auth 401', async () => {
    expect((await (await login('shared@x.io')).post('/api/v1/devices/dev-a/location/locate')).status).toBe(202);
    const b = await login('b@x.io');
    expect((await b.post('/api/v1/devices/dev-a/location/locate')).status).toBe(404);
    expect((await b.get('/api/v1/devices/dev-a/location')).status).toBe(404);
    expect((await b.post('/api/v1/devices/dev-a/location/track').send({})).status).toBe(404);
    expect((await request(c.app).post('/api/v1/devices/dev-a/location/locate')).status).toBe(401);
    expect((await devPost('/device/location/poll', {}, 'bad')).status).toBe(401);
  });

  it('validates the upload body', async () => {
    const bad = [
      { reason: 'locate', status: 'fix', lat: 1 },
      { reason: 'locate', status: 'no_fix', lat: 1, lon: 2, fix_age_s: 1 },
      { reason: 'other', status: 'no_fix' },
      { reason: 'locate', status: 'fix', lat: 91, lon: 0, fix_age_s: 1 },
    ];
    for (const b of bad) expect((await devPost('/device/location', b)).status).toBe(400);
  });
});

describe('tracking sessions', () => {
  it('defaults to 15 s for 10 minutes, auto-stops, and the watch sees the remaining time', async () => {
    const a = await login();
    const r = await a.post('/api/v1/devices/dev-a/location/track').send({});
    expect(r.status).toBe(200);
    expect(r.body.state).toMatchObject({ tracking: true, track_interval_s: 15, track_until: '2026-12-16T10:10:00.000Z' });
    expect((await devPost('/device/location/poll', {})).body).toEqual({ locate: false, track: { interval_s: 15, remaining_s: 600 } });

    clock += 15_000;
    const up = await devPost('/device/location', { reason: 'track', ...fix });
    expect(up.status).toBe(201);
    expect(up.body.track).toEqual({ interval_s: 15, remaining_s: 585 });

    clock += 600_000;
    const late = await devPost('/device/location', { reason: 'track', ...fix });
    expect(late.status).toBe(200);
    expect(late.body).toEqual({ stored: false, locate: false, track: null });
    expect((await a.get('/api/v1/devices/dev-a/location')).body.state.tracking).toBe(false);
  });

  it('accepts a custom interval / duration within bounds, rejects others', async () => {
    const a = await login();
    const ok = await a.post('/api/v1/devices/dev-a/location/track').send({ interval_s: 30, duration_s: 900 });
    expect(ok.body.state).toMatchObject({ track_interval_s: 30, track_until: '2026-12-16T10:15:00.000Z' });
    for (const b of [{ interval_s: 5 }, { duration_s: 901 }, { foo: 1 }]) {
      expect((await a.post('/api/v1/devices/dev-a/location/track').send(b)).status).toBe(400);
    }
  });

  it('stop ends the session: SSE state, watch told to stop, later uploads dropped', async () => {
    const a = await login();
    await a.post('/api/v1/devices/dev-a/location/track').send({});
    const s = await a.delete('/api/v1/devices/dev-a/location/track');
    expect(s.status).toBe(200);
    expect(s.body.state).toMatchObject({ tracking: false, track_until: null });
    expect(kinds('location_state').map((x) => x.tracking)).toEqual([true, false]);
    expect((await devPost('/device/location/poll', {})).body.track).toBeNull();
    expect((await devPost('/device/location', { reason: 'track', ...fix })).body.stored).toBe(false);
    expect(kinds('location')).toHaveLength(0);
  });
});
