import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSmsAdapter, maskPhone, redactLocation } from '../src/sms';
import { ev, setup } from './helpers';

// R4: account roles (caregiver / wearer / admin), 403 on a wrong role, 429 rate limits, audit log.
type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let clock: number;

const login = async (email: string, password: string) => {
  const agent = request.agent(c.app);
  const r = await agent.post('/api/v1/auth/login').send({ email, password });
  expect(r.status).toBe(200);
  return { agent, me: r.body.caregiver };
};
const setRole = (email: string, role: string) => c.q('UPDATE caregivers SET role = $2 WHERE email = $1', [email, role]);

beforeEach(async () => {
  clock = Date.now();
  c = await setup({ now: () => clock });
});

/** Owner of w1 creates a wearer login; returns owner and wearer agents. */
async function ownerAndWearer() {
  await c.addDevice('w1');
  await c.addCaregiver('owner@x.io', ['w1']);
  const { agent: owner } = await login('owner@x.io', 'pw12345');
  const r = await owner.post('/api/v1/devices/w1/wearer').send({ name: 'Amma', email: 'Amma@X.io', password: 'wearer-pass-1' });
  expect(r.status).toBe(201);
  expect(r.body.wearer).toMatchObject({ email: 'amma@x.io', role: 'wearer' });
  const { agent: wearer, me } = await login('amma@x.io', 'wearer-pass-1');
  expect(me.role).toBe('wearer');
  return { owner, wearer, wearerId: r.body.wearer.id as number };
}

describe('roles', () => {
  it('login and /auth/me report the account role; signup is always caregiver', async () => {
    const s = await request(c.app).post('/api/v1/auth/signup').send({ name: 'A', email: 'a@x.io', phone: '+919876543210', password: 'longpassword', role: 'admin' });
    expect(s.status).toBe(201);
    expect(s.body.caregiver.role).toBe('caregiver');
    const { agent } = await login('a@x.io', 'longpassword');
    expect((await agent.get('/api/v1/auth/me')).body.caregiver.role).toBe('caregiver');
  });

  it('wearer sees their watch but gets 403 on caregiver actions', async () => {
    const { wearer } = await ownerAndWearer();
    expect((await wearer.get('/api/v1/devices')).body.devices.map((d: any) => d.id)).toEqual(['w1']);
    for (const path of ['', '/events', '/alerts', '/vitals', '/location', '/contacts', '/access']) {
      expect((await wearer.get(`/api/v1/devices/w1${path}`)).status).toBe(200);
    }
    const denied = [
      wearer.post('/api/v1/devices/w1/location/locate'),
      wearer.post('/api/v1/devices/w1/location/track').send({}),
      wearer.patch('/api/v1/devices/w1').send({ name: 'x' }),
      wearer.put('/api/v1/devices/w1/contacts').send({ contacts: [] }),
      wearer.post('/api/v1/devices/w1/invites').send({ email: 'z@x.io' }),
      wearer.delete('/api/v1/devices/w1'),
      wearer.post('/api/v1/devices/pair').send({ code: '123456', name: 'x', language: 'en' }),
      wearer.get('/api/v1/admin/audit'),
    ];
    for (const r of await Promise.all(denied)) {
      expect(r.status).toBe(403);
      expect(r.body).toEqual({ error: 'Your role cannot do this' });
    }
    // Nothing changed.
    expect((await c.q("SELECT name FROM devices WHERE id = 'w1'")).rows[0].name).toBe('Watch w1');
  });

  it('wearer can send SOS from the app: alert opens and SMS is queued; caregivers cannot', async () => {
    const { owner, wearer } = await ownerAndWearer();
    const r = await wearer.post('/api/v1/devices/w1/sos');
    expect(r.status).toBe(201);
    expect(r.body.event).toMatchObject({ type: 'SOS', source: 'app' });
    expect(r.body.alert).toMatchObject({ type: 'SOS', state: 'open' });
    expect((await c.q("SELECT COUNT(*) AS n FROM sms_outbox")).rows[0].n).toBe(1);
    expect((await owner.post('/api/v1/devices/w1/sos')).status).toBe(403);
    // Wearer cannot acknowledge alerts.
    expect((await wearer.post(`/api/v1/alerts/${r.body.alert.id}/acknowledge`)).status).toBe(403);
    expect((await owner.post(`/api/v1/alerts/${r.body.alert.id}/acknowledge`)).status).toBe(200);
  });

  it('app SOS carries the phone GPS fix to the event, the alert and the SMS; bad coordinates get 400', async () => {
    const { owner, wearer } = await ownerAndWearer();
    const r = await wearer.post('/api/v1/devices/w1/sos').send({ lat: 17.385044, lon: 78.486671, fix_age_s: 3 });
    expect(r.status).toBe(201);
    expect(r.body.event).toMatchObject({ type: 'SOS', source: 'app', lat: 17.385044, lon: 78.486671, fix_age_s: 3 });
    expect(r.body.alert).toMatchObject({ lat: 17.385044, lon: 78.486671 });
    expect((await c.q('SELECT content FROM sms_outbox')).rows[0].content).toContain('?q=17.385044,78.486671 (GPS fix 3 s old)');
    expect((await owner.get('/api/v1/devices/w1/events')).body.events[0]).toMatchObject({ type: 'SOS', lat: 17.385044 });

    for (const bad of [{ lat: 17.3 }, { fix_age_s: 3 }, { lat: 91, lon: 0 }, { type: 'FALL' }]) {
      expect((await wearer.post('/api/v1/devices/w1/sos').send(bad)).status).toBe(400);
    }
    expect((await c.q('SELECT COUNT(*) AS n FROM sms_outbox')).rows[0].n).toBe(1);
  });

  it('wearer login: owner only, one per watch, listed in access, removed with the watch', async () => {
    const { owner, wearerId } = await ownerAndWearer();
    expect((await owner.post('/api/v1/devices/w1/wearer').send({ name: 'B', email: 'b@x.io', password: 'longpassword' })).status).toBe(409);
    const access = (await owner.get('/api/v1/devices/w1/access')).body;
    expect(access.caregivers.map((x: any) => x.role)).toEqual(['owner', 'wearer']);

    await c.addCaregiver('cg@x.io', ['w1'], 'caregiver');
    const { agent: cg } = await login('cg@x.io', 'pw12345');
    expect((await cg.post('/api/v1/devices/w1/wearer').send({ name: 'B', email: 'b@x.io', password: 'longpassword' })).status).toBe(403);
    expect((await owner.post('/api/v1/devices/w1/wearer').send({ name: 'B', email: 'bad', password: 'x' })).status).toBe(400);

    expect((await owner.delete(`/api/v1/devices/w1/caregivers/${wearerId}`)).status).toBe(204);
    expect((await c.q('SELECT 1 FROM caregivers WHERE id = $1', [wearerId])).rows).toHaveLength(0);
  });

  it('wearer accounts are deleted when the owner removes the watch', async () => {
    const { owner, wearerId } = await ownerAndWearer();
    expect((await owner.delete('/api/v1/devices/w1')).status).toBe(204);
    expect((await c.q('SELECT 1 FROM caregivers WHERE id = $1', [wearerId])).rows).toHaveLength(0);
  });

  it('admin reads the audit log but cannot see watch data; caregivers get 403 on admin routes', async () => {
    await c.addDevice('w1');
    await c.addCaregiver('owner@x.io', ['w1']);
    await c.addCaregiver('root@x.io', []);
    await setRole('root@x.io', 'admin');
    const { agent: owner } = await login('owner@x.io', 'pw12345');
    const { agent: admin, me } = await login('root@x.io', 'pw12345');
    expect(me.role).toBe('admin');

    expect((await owner.get('/api/v1/admin/audit')).status).toBe(403);
    expect((await admin.get('/api/v1/devices')).status).toBe(403);
    expect((await admin.get('/api/v1/devices/w1/events')).status).toBe(403);

    await owner.post('/api/v1/devices/w1/location/locate');
    const r = await admin.get('/api/v1/admin/audit');
    expect(r.status).toBe(200);
    const actions = r.body.entries.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.login', 'location.locate', 'access.denied']));
    const locate = r.body.entries.find((e: any) => e.action === 'location.locate');
    expect(locate).toMatchObject({ actor_email: 'owner@x.io', actor_role: 'caregiver', device_id: 'w1', outcome: 'ok' });
    expect(Date.parse(locate.at)).not.toBeNaN();
    const denied = r.body.entries.find((e: any) => e.action === 'access.denied' && e.actor_email === 'owner@x.io');
    expect(denied).toMatchObject({ outcome: 'denied', target: 'GET /api/v1/admin/audit' });

    // Filters and validation.
    const only = await admin.get('/api/v1/admin/audit?action=location.locate');
    expect(only.body.entries.map((e: any) => e.action)).toEqual(['location.locate']);
    const future = new Date(clock + 3600_000).toISOString();
    expect((await admin.get(`/api/v1/admin/audit?from=${encodeURIComponent(future)}`)).body.entries).toEqual([]);
    expect((await admin.get('/api/v1/admin/audit?limit=0')).status).toBe(400);
    expect((await admin.get('/api/v1/admin/audit?action=DROP%20TABLE')).status).toBe(400);
  });

  it('audit records failed logins and critical caregiver actions without secrets', async () => {
    await c.addDevice('w1');
    await c.addCaregiver('owner@x.io', ['w1']);
    await c.addCaregiver('root@x.io', []);
    await setRole('root@x.io', 'admin');
    await request(c.app).post('/api/v1/auth/login').send({ email: 'owner@x.io', password: 'wrong-password' });
    const { agent: owner } = await login('owner@x.io', 'pw12345');
    await owner.put('/api/v1/devices/w1/contacts').send({ contacts: [{ name: 'Son', phone: '+919876543210' }] });
    await owner.patch('/api/v1/devices/w1').send({ name: 'Amma watch' });
    const { agent: admin } = await login('root@x.io', 'pw12345');
    const entries = (await admin.get('/api/v1/admin/audit')).body.entries;
    expect(entries.map((e: any) => e.action)).toEqual(expect.arrayContaining(['auth.login_failed', 'contacts.update', 'device.update']));
    const all = JSON.stringify(entries);
    expect(all).not.toContain('+919876543210');
    expect(all).not.toContain('wrong-password');
    expect(all).not.toContain('pw12345');
  });

  it('call socket and caregiver-only checks treat the wearer as not a caregiver', async () => {
    await ownerAndWearer();
    const { caregiverCanCare } = await import('../src/repo');
    const ids = (await c.q("SELECT id, role FROM caregivers ORDER BY id")).rows;
    expect(await caregiverCanCare(c.q, ids.find((r: any) => r.role === 'caregiver').id, 'w1')).toBe(true);
    expect(await caregiverCanCare(c.q, ids.find((r: any) => r.role === 'wearer').id, 'w1')).toBe(false);
  });
});

describe('rate limits (429)', () => {
  it('login: 10 attempts per email per 15 min, then 429 with Retry-After', async () => {
    await c.addCaregiver('owner@x.io', []);
    for (let i = 0; i < 10; i++) {
      expect((await request(c.app).post('/api/v1/auth/login').send({ email: 'owner@x.io', password: 'bad' })).status).toBe(401);
    }
    const r = await request(c.app).post('/api/v1/auth/login').send({ email: 'owner@x.io', password: 'pw12345' });
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: 'Too many requests' });
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    clock += 15 * 60_000 + 1;
    expect((await request(c.app).post('/api/v1/auth/login').send({ email: 'owner@x.io', password: 'pw12345' })).status).toBe(200);
  });

  it('whole API: per-IP limit per minute (RATE_LIMIT_PER_MIN)', async () => {
    c = await setup({ now: () => clock, config: { rateLimitPerMin: 5 } });
    await c.addDevice('w1');
    await c.addCaregiver('owner@x.io', ['w1']);
    const agent = request.agent(c.app);
    await agent.post('/api/v1/auth/login').send({ email: 'owner@x.io', password: 'pw12345' });
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await agent.get('/api/v1/devices/w1/events')).status);
    expect(codes).toEqual([200, 200, 200, 200, 429, 429]);
    clock += 60_001;
    expect((await agent.get('/api/v1/devices/w1/events')).status).toBe(200);
  });

  it('device events: 120 per minute per watch', async () => {
    const token = await c.addDevice('w1');
    const send = () => request(c.app).post('/api/v1/events').set('Authorization', `Bearer ${token}`).send(ev('HEARTBEAT'));
    for (let i = 0; i < 120; i++) expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(429);
  }, 30_000);
});

describe('validation and errors never crash', () => {
  it('bad JSON, wrong types and oversized bodies get 4xx; the server keeps answering', async () => {
    await c.addDevice('w1');
    await c.addCaregiver('owner@x.io', ['w1']);
    const { agent } = await login('owner@x.io', 'pw12345');
    expect((await agent.patch('/api/v1/devices/w1').set('Content-Type', 'application/json').send('{bad')).status).toBe(400);
    expect((await agent.patch('/api/v1/devices/w1').send({ name: 42 })).status).toBe(400);
    expect((await agent.patch('/api/v1/devices/w1').send({ name: 'x'.repeat(40_000) })).status).toBe(413);
    expect((await agent.get('/api/v1/devices/w1/events?limit=abc')).status).toBe(400);
    expect((await agent.get('/api/v1/devices/w1')).status).toBe(200);
  });
});

describe('logs never carry phone numbers or locations', () => {
  it('masks the fake SMS log line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await new FakeSmsAdapter().send({ to: '+919876543210', content: 'SOS Location: https://maps.google.com/?q=17.385000,78.486700', requestId: 'r' });
    const line = log.mock.calls.map((a) => a.join(' ')).join('\n');
    log.mockRestore();
    expect(line).not.toContain('9876543210');
    expect(line).not.toContain('17.385');
    expect(line).toContain('[location]');
    expect(maskPhone('+919876543210')).toBe('+91******3210');
    expect(redactLocation('at 17.385000, 78.486700 now')).toBe('at [location] now');
  });
});
