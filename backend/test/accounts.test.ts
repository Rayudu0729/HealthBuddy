import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setup } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let clock: number;

const signup = (body: object) => request(c.app).post('/api/v1/auth/signup').send(body);
const person = (over: object = {}) => ({ name: 'Asha', email: 'Asha@X.io', phone: '+919876543210', password: 'longpassword', ...over });
const tick = () => new Promise((r) => setTimeout(r, 30));
const resetToken = (text: string) => /reset-password\?token=([\w-]+)/.exec(text)![1];

beforeEach(async () => {
  clock = Date.now();
  c = await setup({ now: () => clock });
});

describe('signup', () => {
  it('creates an account with a web session, then login works; phone in /auth/me', async () => {
    const agent = request.agent(c.app);
    const r = await agent.post('/api/v1/auth/signup').send(person());
    expect(r.status).toBe(201);
    expect(r.body.caregiver).toMatchObject({ email: 'asha@x.io', name: 'Asha', phone: '+919876543210' });
    expect(r.body.token).toBeUndefined();
    expect(r.headers['set-cookie']).toBeDefined();
    expect((await agent.get('/api/v1/auth/me')).body.caregiver).toMatchObject({ email: 'asha@x.io', phone: '+919876543210' });
    const stored = (await c.q('SELECT password_hash FROM caregivers')).rows[0].password_hash;
    expect(stored).not.toContain('longpassword');

    const login = await request(c.app).post('/api/v1/auth/login').send({ email: 'asha@x.io', password: 'longpassword' });
    expect(login.status).toBe(200);
  });

  it('native signup returns a bearer token', async () => {
    const r = await signup(person({ client: 'native' }));
    expect(r.status).toBe(201);
    expect(r.body.token).toMatch(/^[\w-]{40,}$/);
    expect((await request(c.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${r.body.token}`)).body.caregiver.phone).toBe('+919876543210');
  });

  it('validates, rejects a duplicate email with 409, old accounts have phone null', async () => {
    expect((await signup(person({ phone: '9876543210' }))).status).toBe(400);
    expect((await signup(person({ password: 'short' }))).status).toBe(400);
    expect((await signup(person({ email: 'nope' }))).status).toBe(400);
    expect((await signup(person({ name: '' }))).status).toBe(400);
    c = await setup(); // fresh per-IP signup limit (5/h counts every attempt)
    expect((await signup(person())).status).toBe(201);
    const dup = await signup(person({ email: 'asha@x.io' }));
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ error: 'Email already registered' });

    c = await setup();
    await c.addCaregiver('old@x.io', []);
    const agent = request.agent(c.app);
    await agent.post('/api/v1/auth/login').send({ email: 'old@x.io', password: 'pw12345' });
    expect((await agent.get('/api/v1/auth/me')).body.caregiver).toMatchObject({ email: 'old@x.io', phone: null });
  });

  it('rate limits signups per IP (5 per hour) with Retry-After', async () => {
    for (let i = 0; i < 5; i++) expect((await signup(person({ email: `u${i}@x.io` }))).status).toBe(201);
    const r = await signup(person({ email: 'u9@x.io' }));
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: 'Too many requests' });
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    clock += 3600_000 + 1000;
    expect((await signup(person({ email: 'u9@x.io' }))).status).toBe(201);
  });
});

describe('password reset', () => {
  const forgot = (email: string) => request(c.app).post('/api/v1/auth/password/forgot').send({ email });
  const reset = (token: string, password = 'brand-new-pass') => request(c.app).post('/api/v1/auth/password/reset').send({ token, password });

  it('forgot always answers 202; mail only for known emails; link never in the response', async () => {
    await c.addCaregiver('a@x.io', []);
    const unknown = await forgot('ghost@x.io');
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual({ ok: true });
    await tick();
    expect(c.mailer.sent).toHaveLength(0);

    const known = await forgot('A@x.io');
    expect(known.status).toBe(202);
    expect(known.body).toEqual({ ok: true });
    await vi.waitFor(() => expect(c.mailer.sent).toHaveLength(1));
    expect(c.mailer.sent[0].to).toBe('a@x.io');
    expect(c.mailer.sent[0].text).toContain('http://localhost:5173/reset-password?token=');
    expect(JSON.stringify(known.body)).not.toContain('token');
    const token = resetToken(c.mailer.sent[0].text);
    expect((await c.q('SELECT token_hash FROM password_resets')).rows[0].token_hash).not.toBe(token);
  });

  it('per-email limit is silent (still 202, no more mail)', async () => {
    await c.addCaregiver('a@x.io', []);
    for (let i = 0; i < 4; i++) expect((await forgot('a@x.io')).status).toBe(202);
    await tick();
    expect(c.mailer.sent).toHaveLength(3);
    expect((await forgot('b@x.io')).status).toBe(202);
    expect((await forgot('a@x.io')).status).toBe(429); // 6th from this IP in 15 min
  });

  it('reset works once, signs out web sessions and revokes native tokens', async () => {
    await c.addCaregiver('a@x.io', []);
    const web = request.agent(c.app);
    expect((await web.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' })).status).toBe(200);
    const native = (await request(c.app).post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345', client: 'native' })).body.token;
    expect((await web.get('/api/v1/auth/me')).status).toBe(200);

    await forgot('a@x.io');
    await vi.waitFor(() => expect(c.mailer.sent).toHaveLength(1));
    const token = resetToken(c.mailer.sent[0].text);
    expect((await reset(token, 'short')).status).toBe(400);
    clock += 1; // the reset happens after the sign-in
    expect((await reset(token)).status).toBe(204);
    const again = await reset(token);
    expect(again.status).toBe(400);
    expect(again.body).toEqual({ error: 'Invalid or expired link' });

    expect((await web.get('/api/v1/auth/me')).status).toBe(401);
    expect((await request(c.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${native}`)).status).toBe(401);
    expect((await request(c.app).post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' })).status).toBe(401);
    const fresh = request.agent(c.app);
    expect((await fresh.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'brand-new-pass' })).status).toBe(200);
    expect((await fresh.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('expired or unknown links are 400; a newer request keeps older links valid', async () => {
    await c.addCaregiver('a@x.io', []);
    expect((await reset('not-a-token')).status).toBe(400);
    await forgot('a@x.io');
    await vi.waitFor(() => expect(c.mailer.sent).toHaveLength(1));
    await forgot('a@x.io');
    await vi.waitFor(() => expect(c.mailer.sent).toHaveLength(2));
    const first = resetToken(c.mailer.sent[0].text);
    const second = resetToken(c.mailer.sent[1].text);
    clock += 31 * 60_000;
    expect((await reset(second)).status).toBe(400);
    clock -= 2 * 60_000;
    expect((await reset(first)).status).toBe(204);
  });
});
