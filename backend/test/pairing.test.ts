import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { processOutboxOnce } from '../src/outbox';
import { parseWav, writeWav } from '../src/wav';
import { ev, setup, testVoice } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let clock: number;
let tokenA: string;

const HW = 'a1b2c3d4e5f6';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const start = (hardware_id = HW) => request(c.app).post('/api/v1/pair/start').send({ hardware_id });
const status = (secret: string, hardware_id = HW) => request(c.app).post('/api/v1/pair/status').send({ hardware_id, secret });
const postEvent = (t: string, body: object) => request(c.app).post('/api/v1/events').set(bearer(t)).send(body);

async function login(email: string) {
  const agent = request.agent(c.app);
  expect((await agent.post('/api/v1/auth/login').send({ email, password: 'pw12345' })).status).toBe(200);
  return agent;
}
async function nativeToken(email: string) {
  return (await request(c.app).post('/api/v1/auth/login').send({ email, password: 'pw12345', client: 'native' })).body.token as string;
}
const claim = (agent: ReturnType<typeof request.agent>, code: string, extra: object = {}) =>
  agent.post('/api/v1/devices/pair').send({ code, name: 'Grandma', language: 'hi', ...extra });

beforeEach(async () => {
  clock = Date.now();
  c = await setup({ now: () => clock });
  tokenA = await c.addDevice('dev-a');
  await c.addCaregiver('a@x.io', ['dev-a']);
  await c.addCaregiver('b@x.io', []);
});

describe('watch pairing', () => {
  it('start -> pending -> claim -> paired token that posts events', async () => {
    const s = await start();
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ expires_in: 600, poll_s: 5 });
    expect(s.body.code).toMatch(/^\d{6}$/);
    expect(s.body.secret).toMatch(/^[\w-]{43}$/);
    expect((await c.q('SELECT secret_hash FROM pairing_requests')).rows[0].secret_hash).not.toBe(s.body.secret);

    const pending = await status(s.body.secret);
    expect(pending.status).toBe(200);
    expect(pending.body).toEqual({ status: 'pending', expires_in: 600 });

    const b = await login('b@x.io');
    const r = await claim(b, s.body.code, { age: 81, notes: 'Hard of hearing' });
    expect(r.status).toBe(201);
    expect(r.body.device).toMatchObject({ name: 'Grandma', language: 'hi', age: 81, notes: 'Hard of hearing' });
    expect(r.body.device.id).toMatch(/^bindu-[0-9a-f]{6}$/);
    expect((await b.get('/api/v1/devices')).body.devices.map((d: { id: string }) => d.id)).toEqual([r.body.device.id]);
    expect((await b.get(`/api/v1/devices/${r.body.device.id}/access`)).body.role).toBe('owner');

    const paired = await status(s.body.secret);
    expect(paired.status).toBe(200);
    expect(paired.body).toMatchObject({ status: 'paired', device_id: r.body.device.id });
    expect((await postEvent(paired.body.token, ev('HEARTBEAT'))).status).toBe(201);
    expect((await c.q('SELECT hardware_id FROM devices WHERE id = $1', [r.body.device.id])).rows[0].hardware_id).toBe(HW);
  });

  it('a second status poll rotates the token (old one 401); after 10 min 410', async () => {
    const s = await start();
    await claim(await login('b@x.io'), s.body.code);
    const t1 = (await status(s.body.secret)).body.token;
    const t2 = (await status(s.body.secret)).body.token;
    expect(t2).not.toBe(t1);
    expect((await postEvent(t1, ev('HEARTBEAT'))).status).toBe(401);
    expect((await postEvent(t2, ev('HEARTBEAT'))).status).toBe(201);
    clock += 10 * 60_000 + 1000;
    expect((await status(s.body.secret)).status).toBe(410);
    expect((await postEvent(t2, ev('HEARTBEAT'))).status).toBe(201);
  });

  it('wrong secret / unknown hardware -> 410; bad body -> 400', async () => {
    const s = await start();
    const wrong = await status('x'.repeat(43));
    expect(wrong.status).toBe(410);
    expect(wrong.body).toEqual({ error: 'Pairing expired' });
    expect((await status(s.body.secret, 'ffffffffffff')).status).toBe(410);
    expect((await start('A1B2C3D4E5F6')).status).toBe(400);
    expect((await request(c.app).post('/api/v1/pair/status').send({ hardware_id: HW })).status).toBe(400);
  });

  it('codes are single use and expire', async () => {
    const s = await start();
    const b = await login('b@x.io');
    expect((await claim(b, s.body.code)).status).toBe(201);
    const reused = await claim(await login('a@x.io'), s.body.code);
    expect(reused.status).toBe(404);
    expect(reused.body).toEqual({ error: 'Code not found or expired' });

    const s2 = await start('0123456789ab');
    clock += 601_000;
    expect((await claim(b, s2.body.code)).status).toBe(404);
    expect((await status(s2.body.secret, '0123456789ab')).status).toBe(410);
    expect((await claim(b, '12345')).status).toBe(400);
    expect((await claim(b, s2.body.code, { language: 'fr' })).status).toBe(400);
  });

  it('claims never touch other devices with the same hardware id', async () => {
    const b = await login('b@x.io');
    const s1 = await start();
    const d1 = (await claim(b, s1.body.code)).body.device.id;
    const t1 = (await status(s1.body.secret)).body.token;
    const s2 = await start();
    const d2 = (await claim(b, s2.body.code)).body.device.id;
    expect(d2).not.toBe(d1);
    expect((await postEvent(t1, ev('HEARTBEAT'))).status).toBe(201);
  });

  it('rate limits /pair/start per hardware id (5 / 10 min)', async () => {
    for (let i = 0; i < 5; i++) expect((await start()).status).toBe(201);
    const r = await start();
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: 'Too many requests' });
    expect(r.headers['retry-after']).toBeDefined();
    expect((await start('0123456789ab')).status).toBe(201);
  });

  it('PAIR_TEST_CODE: fixed code, older pending request with it expires, still single use; invalid value ignored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    c = await setup({ now: () => clock, config: { pairTestCode: '482190' } });
    expect(warn).toHaveBeenCalledWith('[pair] PAIR_TEST_CODE set: fixed pairing code for testing only');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('482190');
    await c.addCaregiver('b@x.io', []);
    const s1 = await start();
    const s2 = await start('0123456789ab');
    expect(s1.body.code).toBe('482190');
    expect(s2.body.code).toBe('482190');
    expect(s2.body.secret).not.toBe(s1.body.secret);
    expect((await status(s1.body.secret)).status).toBe(410);
    const b = await login('b@x.io');
    expect((await claim(b, '482190')).status).toBe(201);
    expect((await status(s2.body.secret, '0123456789ab')).body.status).toBe('paired');
    expect((await claim(b, '482190')).status).toBe(404);

    warn.mockClear();
    c = await setup({ now: () => clock, config: { pairTestCode: '12345' } });
    expect(warn).toHaveBeenCalledWith('[pair] PAIR_TEST_CODE ignored: must be exactly 6 digits');
    expect((await start()).body.code).toMatch(/^\d{6}$/);
    warn.mockRestore();
  });

  it('release revokes the device tokens', async () => {
    expect((await request(c.app).post('/api/v1/pair/release').send({})).status).toBe(401);
    expect((await request(c.app).post('/api/v1/pair/release').set(bearer(tokenA)).send({})).status).toBe(204);
    expect((await postEvent(tokenA, ev('HEARTBEAT'))).status).toBe(401);
  });
});

describe('POST /pair/audio', () => {
  const tone = (n: number, rate: number) => Int16Array.from({ length: n }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)));

  it('speaks the pending code (English), 410 when not pending, 503 without a key, 502 on TTS failure', async () => {
    let fail = false;
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (fail) return new Response('{"error":{"message":"down"}}', { status: 500 });
      expect(String(url)).toMatch(/\/audio\/speech$/);
      return new Response(new Uint8Array(writeWav(tone(24000, 24000), 24000)), { headers: { 'Content-Type': 'audio/wav' } });
    });
    c = await setup({ voice: testVoice, fetch: fetchMock as unknown as typeof fetch, now: () => clock });
    await c.addCaregiver('b@x.io', []);
    const s = await start();
    const audio = (secret = s.body.secret) => request(c.app).post('/api/v1/pair/audio').send({ hardware_id: HW, secret })
      .buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); });

    const r = await audio();
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('audio/wav');
    expect(parseWav(r.body).sampleRate).toBe(16000);
    const digits = s.body.code.split('').join(', ');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]!.body)).input).toBe(`Your Bindu pairing code is ${digits}. Again: ${digits}.`);

    fail = true;
    const bad = await audio();
    expect(bad.status).toBe(502);
    expect(JSON.parse(bad.body.toString())).toEqual({ error: 'Voice provider failed', stage: 'tts' });
    expect((await audio('wrong')).status).toBe(410);
    expect((await audio()).status).toBe(429); // 3 per 10 min per hardware id

    const s2 = await start('0123456789ab');
    await claim(await login('b@x.io'), s2.body.code);
    expect((await request(c.app).post('/api/v1/pair/audio').send({ hardware_id: '0123456789ab', secret: s2.body.secret })).status).toBe(410);

    c = await setup({ now: () => clock });
    const s3 = await start();
    expect((await request(c.app).post('/api/v1/pair/audio').send({ hardware_id: HW, secret: s3.body.secret })).status).toBe(503);
  });
});

describe('unpair and wearer profile', () => {
  it('owner DELETE -> 204, tokens 401, caregivers/contacts/invites gone, history kept; non-owner 403', async () => {
    const owner = await login('a@x.io');
    await c.addCaregiver('c@x.io', ['dev-a'], 'caregiver');
    const helper = await login('c@x.io');
    expect((await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: [{ name: 'Ravi', phone: '+919800000001' }] })).status).toBe(200);
    await owner.post('/api/v1/devices/dev-a/invites').send({ email: 'd@x.io' });
    expect((await postEvent(tokenA, ev('SOS'))).status).toBe(201);

    const forbidden = await helper.delete('/api/v1/devices/dev-a');
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: 'Only the watch owner can do this' });
    expect((await (await login('b@x.io')).delete('/api/v1/devices/dev-a')).status).toBe(404);

    expect((await owner.delete('/api/v1/devices/dev-a')).status).toBe(204);
    expect((await postEvent(tokenA, ev('HEARTBEAT'))).status).toBe(401);
    expect((await owner.get('/api/v1/devices')).body.devices).toEqual([]);
    expect((await helper.get('/api/v1/devices/dev-a')).status).toBe(404);
    expect((await c.q('SELECT * FROM emergency_contacts')).rows).toHaveLength(0);
    expect((await c.q('SELECT revoked_at FROM device_invites')).rows[0].revoked_at).not.toBeNull();
    expect((await c.q("SELECT * FROM alerts WHERE device_id = 'dev-a'")).rows).toHaveLength(1);
  });

  it('PATCH edits name/age/notes/language (any caregiver), strict, >= 1 field', async () => {
    await c.addCaregiver('c@x.io', ['dev-a'], 'caregiver');
    const helper = await login('c@x.io');
    const r = await helper.patch('/api/v1/devices/dev-a').send({ name: 'Nani', age: 79, notes: 'Walks in the morning' });
    expect(r.status).toBe(200);
    expect(r.body.device).toMatchObject({ name: 'Nani', age: 79, notes: 'Walks in the morning', language: 'en' });
    const cleared = await helper.patch('/api/v1/devices/dev-a').send({ age: null, notes: null, language: 'te' });
    expect(cleared.body.device).toMatchObject({ age: null, notes: null, language: 'te', name: 'Nani' });
    expect((await helper.patch('/api/v1/devices/dev-a').send({})).status).toBe(400);
    expect((await helper.patch('/api/v1/devices/dev-a').send({ age: 131 })).status).toBe(400);
    expect((await helper.patch('/api/v1/devices/dev-a').send({ name: '' })).status).toBe(400);
    expect((await helper.patch('/api/v1/devices/dev-a').send({ notes: 'x'.repeat(501) })).status).toBe(400);
  });
});

describe('emergency contacts and SMS fan-out', () => {
  const two = [{ name: 'Ravi', phone: '+919800000001' }, { name: 'Sita', phone: '+919800000002' }];

  it('GET any caregiver, PUT owner only, validated', async () => {
    const owner = await login('a@x.io');
    await c.addCaregiver('c@x.io', ['dev-a'], 'caregiver');
    const helper = await login('c@x.io');
    expect((await owner.get('/api/v1/devices/dev-a/contacts')).body).toEqual({ contacts: [] });
    const put = await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: two });
    expect(put.status).toBe(200);
    expect(put.body).toEqual({ contacts: two });
    expect((await helper.get('/api/v1/devices/dev-a/contacts')).body).toEqual({ contacts: two });
    expect((await helper.put('/api/v1/devices/dev-a/contacts').send({ contacts: [] })).status).toBe(403);

    const six = Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, phone: `+91980000000${i}` }));
    expect((await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: six })).status).toBe(400);
    expect((await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: [{ name: 'X', phone: '98000' }] })).status).toBe(400);
    expect((await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: [two[0], { ...two[0], name: 'Dup' }] })).status).toBe(400);
    expect((await owner.get('/api/v1/devices/dev-a/contacts')).body).toEqual({ contacts: two });
    const reordered = await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: [two[1], two[0]] });
    expect(reordered.body.contacts.map((x: { name: string }) => x.name)).toEqual(['Sita', 'Ravi']);
  });

  it('SOS with 2 contacts -> 2 outbox rows; duplicate event adds none; alerts listed once with sent/total', async () => {
    const owner = await login('a@x.io');
    await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: two });
    const body = ev('SOS');
    const r = await postEvent(tokenA, body);
    expect(r.body.alert.sms).toMatchObject({ status: 'pending', sent: 0, total: 2 });
    expect((await c.q('SELECT to_number FROM sms_outbox ORDER BY id')).rows.map((x) => x.to_number)).toEqual(['+919800000001', '+919800000002']);
    expect((await postEvent(tokenA, body)).status).toBe(200);
    expect((await c.q('SELECT * FROM sms_outbox')).rows).toHaveLength(2);

    expect(await processOutboxOnce(c.outboxOpts)).toBe(2);
    expect(c.sms.sent.map((s) => s.requestId)).toEqual([`bindu-alert-${r.body.alert.id}-1`, `bindu-alert-${r.body.alert.id}-2`]);
    const alerts = (await owner.get('/api/v1/devices/dev-a/alerts')).body.alerts;
    expect(alerts).toHaveLength(1);
    expect(alerts[0].sms).toMatchObject({ status: 'sent', sent: 2, total: 2, attempts: 1 });
  });

  it('watch call numbers: contacts in order, else fallback; device token required', async () => {
    const numbers = (t: string) => request(c.app).post('/api/v1/device/call-numbers').set(bearer(t)).send({});
    expect((await numbers(tokenA)).body).toEqual({ numbers: ['+15550001111'] });
    const owner = await login('a@x.io');
    await owner.put('/api/v1/devices/dev-a/contacts').send({ contacts: [two[1], two[0]] });
    expect((await numbers(tokenA)).body).toEqual({ numbers: ['+919800000002', '+919800000001'] });
    expect((await numbers('nope')).status).toBe(401);
    expect((await request(c.app).post('/api/v1/device/call-numbers').send({})).status).toBe(401);
  });

  it('no contacts -> CAREGIVER_SMS_TO fallback; none at all -> status none', async () => {
    const r = await postEvent(tokenA, ev('FALL'));
    expect(r.body.alert.sms).toMatchObject({ status: 'pending', total: 1 });
    expect((await c.q('SELECT to_number FROM sms_outbox')).rows).toEqual([{ to_number: '+15550001111' }]);

    c = await setup({ smsTo: '' });
    const t = await c.addDevice('dev-a');
    const none = await postEvent(t, ev('SOS'));
    expect(none.body.alert.sms).toEqual({ status: 'none', attempts: 0, last_error: null, sent_at: null, sent: 0, total: 0 });
  });
});

describe('sharing', () => {
  it('owner invites (mail captured, code returned); matching email accepts as caregiver; idempotent', async () => {
    const owner = await login('a@x.io');
    const inv = await owner.post('/api/v1/devices/dev-a/invites').send({ email: 'B@x.io' });
    expect(inv.status).toBe(201);
    expect(inv.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(inv.body).toMatchObject({ invite: { email: 'b@x.io' }, link: `http://localhost:5173/invite?code=${inv.body.code}`, emailed: true });
    expect(c.mailer.sent).toHaveLength(1);
    expect(c.mailer.sent[0].to).toBe('b@x.io');
    expect(c.mailer.sent[0].text).toContain(inv.body.link);
    expect((await c.q('SELECT code_hash FROM device_invites')).rows[0].code_hash).not.toBe(inv.body.code);
    expect((await owner.get('/api/v1/devices/dev-a/access')).body.invites).toEqual([{ id: inv.body.invite.id, email: 'b@x.io', expires_at: inv.body.invite.expires_at }]);

    const b = await login('b@x.io');
    const acc = await b.post('/api/v1/invites/accept').send({ code: inv.body.code.toLowerCase() });
    expect(acc.status).toBe(200);
    expect(acc.body.device.id).toBe('dev-a');
    expect((await b.post('/api/v1/invites/accept').send({ code: inv.body.code })).status).toBe(200);
    const access = (await b.get('/api/v1/devices/dev-a/access')).body;
    expect(access.role).toBe('caregiver');
    expect(access.invites).toEqual([]);
    expect(access.caregivers.map((x: { email: string; role: string }) => [x.email, x.role])).toEqual([['a@x.io', 'owner'], ['b@x.io', 'caregiver']]);
    expect((await owner.post('/api/v1/devices/dev-a/invites').send({ email: 'b@x.io' })).status).toBe(409);
    // caregiver cannot invite or edit contacts
    expect((await b.post('/api/v1/devices/dev-a/invites').send({ email: 'z@x.io' })).status).toBe(403);
  });

  it('wrong email, revoked and expired invites -> 404', async () => {
    const owner = await login('a@x.io');
    await c.addCaregiver('c@x.io', []);
    const i1 = (await owner.post('/api/v1/devices/dev-a/invites').send({ email: 'b@x.io' })).body;
    const cAgent = await login('c@x.io');
    const mismatch = await cAgent.post('/api/v1/invites/accept').send({ code: i1.code });
    expect(mismatch.status).toBe(404);
    expect(mismatch.body).toEqual({ error: 'Invite not found or expired' });

    const b = await login('b@x.io');
    expect((await b.delete(`/api/v1/invites/${i1.invite.id}`)).status).toBe(404);
    expect((await owner.delete(`/api/v1/invites/${i1.invite.id}`)).status).toBe(204);
    expect((await b.post('/api/v1/invites/accept').send({ code: i1.code })).status).toBe(404);

    const i2 = (await owner.post('/api/v1/devices/dev-a/invites').send({ email: 'b@x.io' })).body;
    clock += 7 * 86400_000 + 1000;
    expect((await b.post('/api/v1/invites/accept').send({ code: i2.code })).status).toBe(404);
    expect((await owner.get('/api/v1/devices/dev-a/access')).body.invites).toEqual([]);
  });

  it('caregiver leaves; owner removes a caregiver; owner cannot remove self', async () => {
    const owner = await login('a@x.io');
    const bId = (await c.q("SELECT id FROM caregivers WHERE email = 'b@x.io'")).rows[0].id;
    const aId = (await c.q("SELECT id FROM caregivers WHERE email = 'a@x.io'")).rows[0].id;
    const cg = await c.addCaregiver('c@x.io', ['dev-a'], 'caregiver');
    await c.q("INSERT INTO caregiver_devices (caregiver_id, device_id, role) VALUES ($1, 'dev-a', 'caregiver')", [bId]);
    const b = await login('b@x.io');

    expect((await b.delete(`/api/v1/devices/dev-a/caregivers/${cg.id}`)).status).toBe(403);
    expect((await owner.delete(`/api/v1/devices/dev-a/caregivers/${aId}`)).status).toBe(403);
    expect((await b.delete(`/api/v1/devices/dev-a/caregivers/${bId}`)).status).toBe(204);
    expect((await b.get('/api/v1/devices/dev-a')).status).toBe(404);
    expect((await owner.delete(`/api/v1/devices/dev-a/caregivers/${cg.id}`)).status).toBe(204);
    expect((await owner.delete(`/api/v1/devices/dev-a/caregivers/${cg.id}`)).status).toBe(404);
    expect((await owner.get('/api/v1/devices/dev-a/access')).body.caregivers).toHaveLength(1);
  });
});

describe('SSE access reload', () => {
  it('a removed caregiver stops receiving the device; a newly paired device starts; access never forwarded', async () => {
    await c.addCaregiver('c@x.io', ['dev-a'], 'caregiver');
    const owner = await login('a@x.io');
    const cId = (await c.q("SELECT id FROM caregivers WHERE email = 'c@x.io'")).rows[0].id;
    const token = await nativeToken('c@x.io');
    const server = http.createServer(c.app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    let text = '';
    const req = http.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/stream?access_token=${token}`, (res) => {
      res.setEncoding('utf8');
      res.on('data', (d: string) => { text += d; });
    });
    req.on('error', () => {});
    try {
      await vi.waitFor(() => expect(text).toContain('retry:'));
      c.bus.publish({ kind: 'device', deviceId: 'dev-a', data: { marker: 'one' } });
      await vi.waitFor(() => expect(text).toContain('"marker":"one"'));

      expect((await owner.delete(`/api/v1/devices/dev-a/caregivers/${cId}`)).status).toBe(204);
      await tick(50);
      c.bus.publish({ kind: 'device', deviceId: 'dev-a', data: { marker: 'two' } });

      const s = await start();
      const cAgent = await login('c@x.io');
      const id = (await claim(cAgent, s.body.code)).body.device.id;
      await tick(50);
      c.bus.publish({ kind: 'device', deviceId: id, data: { marker: 'three' } });
      await vi.waitFor(() => expect(text).toContain('"marker":"three"'));
      expect(text).not.toContain('"marker":"two"');
      expect(text).not.toContain('event: access');
    } finally {
      req.destroy();
      server.close();
    }
  });
});
