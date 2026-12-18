import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BusMessage } from '../src/bus';
import { distanceM } from '../src/geofence';
import { pushMessageFor } from '../src/push';
import { setup } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let token: string;
let clock: number;
let busLog: BusMessage[];
let a: ReturnType<typeof request.agent>;
const HOME = { lat: 17.385, lon: 78.4867 };
/** Point `m` metres north of home. */
const north = (m: number) => ({ lat: HOME.lat + m / 111_195, lon: HOME.lon });
const devPost = (path: string, body: object) => request(c.app).post('/api/v1' + path).set('Authorization', 'Bearer ' + token).send(body);
/** One GPS fix `m` metres from home, 15 s after the last. */
const at = async (m: number, extra: object = {}) => {
  clock += 15_000;
  const r = await devPost('/device/location', { reason: 'track', status: 'fix', ...north(m), fix_age_s: 1, ...extra });
  expect(r.status).toBe(201);
  return r;
};
const login = async (email: string) => {
  const agent = request.agent(c.app);
  await agent.post('/api/v1/auth/login').send({ email, password: 'pw12345' });
  return agent;
};
const add = (body: object = {}) => a.post('/api/v1/devices/dev-a/zones').send({ name: 'Home', kind: 'safe', radius_m: 5, ...HOME, ...body });
const alerts = async () => (await a.get('/api/v1/devices/dev-a/alerts')).body.alerts as any[];

beforeEach(async () => {
  clock = Date.parse('2026-12-19T10:00:00Z');
  c = await setup({ now: () => clock });
  token = await c.addDevice('dev-a');
  await c.addCaregiver('a@x.io', ['dev-a']);
  await c.addCaregiver('b@x.io', []);
  a = await login('a@x.io');
  busLog = [];
  c.bus.subscribe((m) => busLog.push(m));
});

it('distance is right to a few centimetres at zone scale', () => {
  expect(distanceM(HOME.lat, HOME.lon, north(5).lat, north(5).lon)).toBeCloseTo(5, 1);
  expect(distanceM(0, 0, 0, 1)).toBeCloseTo(111_195, -1);
});

describe('zones API', () => {
  it('create, list, delete; audited without coordinates', async () => {
    const r = await add();
    expect(r.status).toBe(201);
    expect(r.body.zone).toMatchObject({ name: 'Home', kind: 'safe', radius_m: 5, inside: null });
    expect((await a.get('/api/v1/devices/dev-a/zones')).body.zones).toHaveLength(1);
    expect((await a.delete(`/api/v1/devices/dev-a/zones/${r.body.zone.id}`)).status).toBe(204);
    expect((await a.delete(`/api/v1/devices/dev-a/zones/${r.body.zone.id}`)).status).toBe(404);
    const log = (await c.q("SELECT * FROM audit_log WHERE action LIKE 'zone.%'")).rows;
    expect(log.map((x) => x.action)).toEqual(['zone.create', 'zone.remove']);
    expect(JSON.stringify(log)).not.toContain('17.385');
  });

  it('rejects bad input, other caregivers, wearers and an 11th zone', async () => {
    for (const b of [{ radius_m: 4 }, { radius_m: 5001 }, { lat: 91 }, { kind: 'x' }, { name: ' ' }, { foo: 1 }]) expect((await add(b)).status).toBe(400);
    const b = await login('b@x.io');
    expect((await b.get('/api/v1/devices/dev-a/zones')).status).toBe(404);
    expect((await b.post('/api/v1/devices/dev-a/zones').send({ name: 'x', kind: 'safe', radius_m: 5, ...HOME })).status).toBe(404);
    expect((await request(c.app).get('/api/v1/devices/dev-a/zones')).status).toBe(401);
    await c.q("UPDATE caregivers SET role = 'wearer' WHERE email = 'b@x.io'");
    expect((await b.post('/api/v1/devices/dev-a/zones').send({})).status).toBe(403);
    for (let i = 0; i < 10; i++) expect((await add()).status).toBe(201);
    expect((await add()).status).toBe(409);
  });
});

describe('watch with zones', () => {
  it('is asked to keep tracking without a session, until the last zone is deleted', async () => {
    expect((await devPost('/device/location/poll', {})).body.track).toBeNull();
    const id = (await add()).body.zone.id;
    expect((await devPost('/device/location/poll', {})).body.track).toEqual({ interval_s: 15, remaining_s: 900 });
    clock += 3600_000;
    expect((await at(0)).body).toMatchObject({ stored: true, track: { interval_s: 15, remaining_s: 900 } });
    await a.delete(`/api/v1/devices/dev-a/zones/${id}`);
    expect((await devPost('/device/location/poll', {})).body.track).toBeNull();
    expect((await devPost('/device/location', { reason: 'track', status: 'no_fix' })).body.stored).toBe(false);
  });

  it('stores only the first of repeated "no fix" answers', async () => {
    await add();
    for (const stored of [true, false, false]) expect((await devPost('/device/location', { reason: 'track', status: 'no_fix' })).body.stored).toBe(stored);
  });

  it('safe zone: leaving alerts once after 2 fixes outside, with SMS; coming back is logged', async () => {
    await add();
    await at(1);
    await at(9); // first fix outside: could be GPS wander
    expect(await alerts()).toHaveLength(0);
    await at(10);
    await at(12);
    const list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: 'ZONE_LEFT', zone: 'Home', state: 'open', source: 'device', lon: HOME.lon });
    const sms = (await c.q('SELECT content FROM sms_outbox')).rows;
    expect(sms).toHaveLength(1);
    expect(sms[0].content).toMatch(/^Bindu: Watch dev-a left the safe zone "Home"\. Location: https:\/\/maps\.google\.com/);
    expect(busLog.filter((m) => m.kind === 'alert')).toHaveLength(1);
    await at(2);
    const events = (await a.get('/api/v1/devices/dev-a/events')).body.events;
    expect(events.map((e: any) => e.type)).toEqual(['ZONE_BACK', 'ZONE_LEFT']);
    expect(events[0].detail).toEqual({ zone: 'Home' });
    expect(await alerts()).toHaveLength(1);
    await at(9); await at(9);
    expect(await alerts()).toHaveLength(2);
  });

  it('one outside fix between inside ones does not alert; one far outside does at once', async () => {
    await add();
    await at(0); await at(9); await at(1); await at(9); await at(1);
    expect(await alerts()).toHaveLength(0);
    await at(100);
    expect(await alerts()).toHaveLength(1);
  });

  it('a repeated or old GPS reading is not counted', async () => {
    await add();
    await at(0);
    await at(9);
    await at(9, { fix_age_s: 16 }); // same reading, 15 s later
    expect(await alerts()).toHaveLength(0);
    await at(100, { fix_age_s: 61 });
    expect(await alerts()).toHaveLength(0);
  });

  it('never alerts for a safe zone the wearer was not in, nor when moving into another safe zone', async () => {
    await add();
    await add({ name: 'Garden', ...north(60) });
    await at(200); await at(200);
    expect(await alerts()).toHaveLength(0);
    await at(0);
    await at(60);
    expect(await alerts()).toHaveLength(0);
    await at(200);
    expect((await alerts()).map((x) => x.zone)).toEqual(['Garden']);
  });

  it('unsafe zone: entering alerts at once (simulated fixes are marked), staying does not repeat', async () => {
    await add({ name: 'Pond', kind: 'unsafe', radius_m: 10 });
    await at(50);
    await at(8, { source: 'simulated' });
    await at(7);
    const list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: 'ZONE_UNSAFE', zone: 'Pond', source: 'simulated' });
    expect(pushMessageFor(list[0], 'Dadi')).toMatchObject({ title: 'Bindu: Entered unsafe zone', body: 'Dadi entered the unsafe zone "Pond". Please check now.' });
  });
});
