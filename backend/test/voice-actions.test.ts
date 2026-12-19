import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSystemPrompt, detectEmergency, PROMPTS, SOS_REPLY } from '../src/voice';
import { parseWav, writeWav } from '../src/wav';
import { ev, setup, testVoice } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;

const tone = (n: number, rate = 16000) => Int16Array.from({ length: n }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)));
const wav16k = (seconds: number) => writeWav(tone(Math.round(16000 * seconds)), 16000);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const chatJson = (o: object) => () => json({ choices: [{ message: { content: JSON.stringify(o) } }] });

function mockProvider(over: Partial<Record<'stt' | 'chat' | 'tts', () => Response | Promise<Response>>> = {}) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/audio/transcriptions')) return over.stt?.() ?? json({ text: 'What day is it today?' });
    if (u.endsWith('/chat/completions')) return over.chat?.() ?? chatJson({ reply: 'It is Sunday.', action: 'none' })();
    if (u.endsWith('/audio/speech')) return over.tts?.() ?? new Response(new Uint8Array(writeWav(tone(2400, 24000), 24000)));
    return new Response('nope', { status: 404 });
  });
}

describe('emergency detection and prompt', () => {
  it('detects calls for help in English, Hindi and Telugu (romanised and native script)', () => {
    for (const t of ['Bachao!', 'madad karo', 'Help!', 'help me please', 'kapadandi', 'Sahayam kavali', 'बचाओ', 'मदद करो', 'కాపాడండి', 'సహాయం', 'Call an ambulance', 'emergency']) {
      expect(detectEmergency(t), t).toBe('strong');
    }
    expect(detectEmergency('Can you help me set a reminder for my tablets?')).toBe('weak');
    expect(detectEmergency('What time is it?')).toBeNull();
    expect(detectEmergency('')).toBeNull();
  });

  it('builds the system prompt with language, vitals age and battery', () => {
    const now = new Date('2026-12-06T10:30:00Z');
    const fresh = buildSystemPrompt({ language: 'te', vitals: { hr: 72, spo2: 97, measured_at: '2026-12-06T10:27:00Z' }, battery: 40, battery_at: '2026-12-06T10:29:00Z', now });
    expect(fresh).toMatch(/Always reply in Telugu/);
    expect(fresh).toMatch(/heart rate 72 beats per minute, blood oxygen \(SpO2\) 97 percent, measured 3 minutes ago\./);
    expect(fresh).not.toMatch(/older than 10 minutes/);
    expect(fresh).toMatch(/Watch battery: 40 percent/);
    const stale = buildSystemPrompt({ language: 'hi', vitals: { hr: 72, spo2: 97, measured_at: '2026-12-06T09:00:00Z' }, battery: 10, battery_at: null, now });
    expect(stale).toMatch(/Always reply in Hindi/);
    expect(stale).toMatch(/about 2 hours ago \(at .*\)\. This is older than 10 minutes/);
    expect(stale).toMatch(/battery is low/);
    const hrOnly = buildSystemPrompt({ language: 'en', vitals: { hr: 70, spo2: null, measured_at: '2026-12-06T10:30:00Z' }, battery: null, battery_at: null, now });
    expect(hrOnly).toMatch(/heart rate 70 beats per minute, measured just now\./);
    expect(hrOnly).not.toMatch(/SpO2/);
    expect(hrOnly).toMatch(/heart rate under 50 or over 120\)/);
    expect(buildSystemPrompt({ language: 'en', vitals: null, battery: null, battery_at: null, now })).toMatch(/No heart rate or SpO2 reading/);
  });
});

describe('voice actions and context', () => {
  let c: Ctx;
  let token: string;
  async function run(over: Parameters<typeof mockProvider>[0]) {
    const f = mockProvider(over);
    c = await setup({ voice: testVoice, fetch: f as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    await c.addCaregiver('a@x.io', ['dev-a']);
    return f;
  }
  const ask = () => request(c.app).post('/api/v1/voice/ask').set('Authorization', 'Bearer ' + token).set('Content-Type', 'audio/wav').send(wav16k(1));
  const reply = (r: request.Response) => decodeURIComponent(r.headers['x-reply']);

  it('passes latest vitals, battery and device language to the model; returns X-Action: measure_vitals', async () => {
    const f = await run({ stt: () => json({ text: 'how is my heart rate?' }), chat: chatJson({ reply: 'Keep your arm still, I will measure now.', action: 'measure_vitals' }) });
    const dev = request(c.app).post('/api/v1/events').set('Authorization', 'Bearer ' + token);
    await dev.send(ev('VITALS', { value: 76, hr: 76, spo2: 98 }));
    await request(c.app).post('/api/v1/events').set('Authorization', 'Bearer ' + token).send(ev('HEARTBEAT', { battery: 64 }));
    const agent = request.agent(c.app);
    await agent.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
    await agent.patch('/api/v1/devices/dev-a').send({ language: 'hi' });

    const r = await ask();
    expect(r.status).toBe(200);
    expect(r.headers['x-action']).toBe('measure_vitals');
    expect(r.headers['content-language']).toBe('hi');
    expect(reply(r)).toBe('Keep your arm still, I will measure now.');
    const body = JSON.parse(String(f.mock.calls[1][1]!.body));
    expect(body.response_format.json_schema.schema.properties.action.enum).toEqual(['none', 'sos', 'measure_vitals']);
    const sys = body.messages[0].content as string;
    expect(sys).toMatch(/heart rate 76 beats per minute, blood oxygen \(SpO2\) 98 percent, measured just now/);
    expect(sys).toMatch(/Watch battery: 64 percent/);
    expect(sys).toMatch(/Always reply in Hindi/);
    expect((await agent.get('/api/v1/devices/dev-a/voice')).body.exchanges[0].action).toBe('measure_vitals');
  });

  it('model action sos -> X-Action: sos with the model reply; the backend creates no alert or event', async () => {
    await run({ stt: () => json({ text: 'I fell and my leg hurts' }), chat: chatJson({ reply: 'I am calling for help now. Your family is being alerted.', action: 'sos' }) });
    const r = await ask();
    expect(r.status).toBe(200);
    expect(r.headers['x-action']).toBe('sos');
    expect(reply(r)).toBe('I am calling for help now. Your family is being alerted.');
    expect((await c.q('SELECT * FROM alerts')).rows).toHaveLength(0);
    expect((await c.q('SELECT * FROM events')).rows).toHaveLength(0);
  });

  it('keyword fallback forces sos even if the model says none, with a help-is-coming reply', async () => {
    await run({ stt: () => json({ text: 'Bachao! Bachao!' }), chat: chatJson({ reply: 'Hello, how can I assist?', action: 'none' }) });
    const r = await ask();
    expect(r.headers['x-action']).toBe('sos');
    expect(reply(r)).toBe(SOS_REPLY.en);
  });

  it('a weak keyword only counts when the model gives no structured answer', async () => {
    const q = 'can you help me find my glasses';
    await run({ stt: () => json({ text: q }), chat: () => json({ choices: [{ message: { content: 'Look on the table near your bed.' } }] }) });
    expect((await ask()).headers['x-action']).toBe('sos');
    await run({ stt: () => json({ text: q }), chat: chatJson({ reply: 'Look on the table near your bed.', action: 'none' }) });
    const r = await ask();
    expect(r.headers['x-action']).toBe('none');
    expect(reply(r)).toBe('Look on the table near your bed.');
  });

  it('still answers sos when the chat provider is down but the user called for help', async () => {
    await run({ stt: () => json({ text: 'kapadandi' }), chat: () => json({ error: 'down' }, 500) });
    const r = await ask();
    expect(r.status).toBe(200);
    expect(r.headers['x-action']).toBe('sos');
  });

  it('502 carries X-Action when TTS fails after an SOS decision', async () => {
    await run({ stt: () => json({ text: 'help me' }), tts: () => new Response('x', { status: 500 }) });
    const r = await ask();
    expect(r.status).toBe(502);
    expect(r.headers['x-action']).toBe('sos');
    expect(r.body).toEqual({ error: 'Voice provider failed', stage: 'tts', action: 'sos' });
  });
});

describe('GET /api/v1/voice/prompt/:name', () => {
  let c: Ctx;
  let token: string;
  let f: ReturnType<typeof mockProvider>;
  const get = (name: string, h: Record<string, string> = {}) => {
    const r = request(c.app).get('/api/v1/voice/prompt/' + name).set('Authorization', 'Bearer ' + token);
    for (const [k, v] of Object.entries(h)) r.set(k, v);
    return r.buffer(true).parse((res, cb) => {
      const b: Buffer[] = [];
      res.on('data', (d: Buffer) => b.push(d));
      res.on('end', () => cb(null, Buffer.concat(b)));
    });
  };
  beforeEach(async () => {
    f = mockProvider();
    c = await setup({ voice: testVoice, fetch: f as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    await c.addCaregiver('a@x.io', ['dev-a']);
  });

  it('generates once in the device language, caches, and honours ETag / If-None-Match', async () => {
    const r = await get('sit_down');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('audio/wav');
    expect(r.headers['content-language']).toBe('en');
    expect(parseWav(r.body as Buffer)).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    const etag = r.headers.etag;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(JSON.parse(String(f.mock.calls[0][1]!.body)).input).toBe(PROMPTS.sit_down.en);

    const again = await get('sit_down');
    expect(again.status).toBe(200);
    expect(again.headers.etag).toBe(etag);
    expect(f).toHaveBeenCalledTimes(1); // served from the DB cache
    expect((await get('sit_down', { 'If-None-Match': etag })).status).toBe(304);

    const agent = request.agent(c.app);
    await agent.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
    await agent.patch('/api/v1/devices/dev-a').send({ language: 'te' });
    const te = await get('sit_down', { 'If-None-Match': etag });
    expect(te.status).toBe(200);
    expect(te.headers.etag).not.toBe(etag);
    expect(te.headers['content-language']).toBe('te');
    expect(JSON.parse(String(f.mock.calls[1][1]!.body)).input).toBe(PROMPTS.sit_down.te);
  });

  it('404 unknown name, 401 without token, 503 when not configured and not cached, 502 on TTS failure', async () => {
    expect((await get('dance')).status).toBe(404);
    expect((await request(c.app).get('/api/v1/voice/prompt/sos_sent')).status).toBe(401);
    for (const n of ['sos_sent', 'fall_check', 'low_battery', 'missed_call']) expect((await get(n)).status).toBe(200);

    c = await setup({ voice: { ...testVoice, apiKey: '' }, fetch: f as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    expect((await get('sit_down')).status).toBe(503);

    f = mockProvider({ tts: () => new Response('x', { status: 500 }) });
    c = await setup({ voice: testVoice, fetch: f as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    expect((await get('sit_down')).status).toBe(502);
    expect((await c.q('SELECT * FROM voice_prompts')).rows).toHaveLength(0);
  });
});

describe('POST /api/v1/speak (R5 read-aloud fallback)', () => {
  it('speaks text for a signed-in account, caches it, validates input and needs auth', async () => {
    const f = mockProvider();
    const c = await setup({ voice: testVoice, fetch: f as unknown as typeof fetch });
    await c.addDevice('dev-a');
    const a = await c.addCaregiver('a@x.io', ['dev-a']);
    const agent = request.agent(c.app);
    await agent.post('/api/v1/auth/login').send({ email: a.email, password: a.password });
    const say = (body: object) => agent.post('/api/v1/speak').send(body).buffer(true).parse((res, cb) => {
      const b: Buffer[] = [];
      res.on('data', (d: Buffer) => b.push(d));
      res.on('end', () => cb(null, Buffer.concat(b)));
    });

    const r = await say({ text: 'SOS అలర్ట్: వాచ్ dev-a', lang: 'te' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('audio/wav');
    expect(r.headers['content-language']).toBe('te');
    expect(parseWav(r.body as Buffer).sampleRate).toBe(16000);
    expect((await say({ text: 'SOS అలర్ట్: వాచ్ dev-a', lang: 'te' })).status).toBe(200);
    expect(f.mock.calls.filter(([u]) => String(u).endsWith('/audio/speech'))).toHaveLength(1); // second one cached

    expect((await say({ text: '', lang: 'te' })).status).toBe(400);
    expect((await say({ text: 'x'.repeat(401), lang: 'hi' })).status).toBe(400);
    expect((await say({ text: 'hi', lang: 'fr' })).status).toBe(400);
    expect((await request(c.app).post('/api/v1/speak').send({ text: 'hi', lang: 'en' })).status).toBe(401);
  });

  it('503 when no voice key, 502 when TTS fails', async () => {
    for (const [voice, fetchFn, code] of [
      [{ ...testVoice, apiKey: '' }, mockProvider(), 503],
      [testVoice, mockProvider({ tts: () => new Response('x', { status: 500 }) }), 502],
    ] as const) {
      const c = await setup({ voice, fetch: fetchFn as unknown as typeof fetch });
      const a = await c.addCaregiver('a@x.io', []);
      const agent = request.agent(c.app);
      await agent.post('/api/v1/auth/login').send({ email: a.email, password: a.password });
      expect((await agent.post('/api/v1/speak').send({ text: 'hello', lang: 'en' })).status).toBe(code);
    }
  });
});
