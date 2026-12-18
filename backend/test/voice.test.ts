import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PCM_BYTES } from '../src/voice';
import { parseWav, resample, toMonoInt16, writeWav } from '../src/wav';
import { setup, testVoice } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;

const tone = (n: number, rate = 16000) => Int16Array.from({ length: n }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)));
const wav16k = (seconds: number) => writeWav(tone(Math.round(16000 * seconds)), 16000);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** fetch mock routing by OpenRouter path. */
function mockProvider(over: Partial<Record<'stt' | 'chat' | 'tts', () => Response | Promise<Response>>> = {}) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/audio/transcriptions')) return over.stt?.() ?? json({ text: 'What day is it today?' });
    if (u.endsWith('/chat/completions')) return over.chat?.() ?? json({ choices: [{ message: { content: 'It is **Sunday**, the sixth of December.' } }] });
    if (u.endsWith('/audio/speech')) {
      return over.tts?.() ?? new Response(new Uint8Array(writeWav(tone(24000, 24000), 24000)), { headers: { 'Content-Type': 'audio/wav' } });
    }
    return new Response('nope', { status: 404 });
  });
}

describe('wav helpers', () => {
  it('round-trips a 16 kHz mono WAV and resamples 24k -> 16k', () => {
    const w = writeWav(tone(240), 16000);
    const p = parseWav(w);
    expect(p).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    expect(toMonoInt16(p)).toEqual(tone(240));
    expect(resample(tone(24000, 24000), 24000, 16000)).toHaveLength(16000);
    expect(resample(tone(8000, 8000), 8000, 16000)).toHaveLength(16000);
    expect(() => parseWav(Buffer.from('hello world, not a wav'))).toThrow();
  });

  it('downmixes stereo', () => {
    const d = Buffer.alloc(8);
    d.writeInt16LE(100, 0); d.writeInt16LE(300, 2); d.writeInt16LE(-50, 4); d.writeInt16LE(-150, 6);
    expect(Array.from(toMonoInt16({ channels: 2, bitsPerSample: 16, data: d }))).toEqual([200, -100]);
  });
});

describe('POST /api/v1/voice/ask', () => {
  let c: Ctx;
  let token: string;
  let fetchMock: ReturnType<typeof mockProvider>;
  const ask = (body: Buffer | string, t: string | null = token, type = 'audio/wav') => {
    const r = request(c.app).post('/api/v1/voice/ask').set('Content-Type', type);
    if (t) r.set('Authorization', 'Bearer ' + t);
    return r.send(body);
  };

  beforeEach(async () => {
    fetchMock = mockProvider();
    c = await setup({ voice: testVoice, fetch: fetchMock as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    await c.addCaregiver('a@x.io', ['dev-a']);
    await c.addCaregiver('b@x.io', []);
  });

  it('runs STT -> chat -> TTS and returns 16 kHz mono WAV with transcript headers', async () => {
    const r = await ask(wav16k(1)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('audio/wav');
    expect(decodeURIComponent(r.headers['x-transcript'])).toBe('What day is it today?');
    expect(decodeURIComponent(r.headers['x-reply'])).toBe('It is Sunday, the sixth of December.');
    const out = parseWav(r.body as Buffer);
    expect(out).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    expect(out.data.length).toBe(32000); // 1 s at 24 kHz -> 1 s at 16 kHz

    const [sttUrl, sttInit] = fetchMock.mock.calls[0];
    expect(sttUrl).toBe('https://or.test/api/v1/audio/transcriptions');
    expect((sttInit!.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
    const sttBody = JSON.parse(String(sttInit!.body));
    expect(sttBody.model).toBe('stt-m');
    expect(sttBody.input_audio.format).toBe('wav');
    expect(Buffer.from(sttBody.input_audio.data, 'base64').subarray(0, 4).toString()).toBe('RIFF');
    const chatBody = JSON.parse(String(fetchMock.mock.calls[1][1]!.body));
    expect(chatBody.model).toBe('chat-m');
    expect(chatBody.messages[0].role).toBe('system');
    expect(chatBody.messages[0].content).toMatch(/"sos"/);
    expect(chatBody.response_format.type).toBe("json_schema");
    expect(r.headers["x-action"]).toBe("none");
    expect(chatBody.messages[1]).toEqual({ role: 'user', content: 'What day is it today?' });
    const ttsBody = JSON.parse(String(fetchMock.mock.calls[2][1]!.body));
    expect(ttsBody).toEqual({ model: 'tts-m', input: 'It is Sunday, the sixth of December.', voice: 'v1', response_format: 'wav' });

    const agent = request.agent(c.app);
    await agent.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
    const list = await agent.get('/api/v1/devices/dev-a/voice?limit=20');
    expect(list.status).toBe(200);
    expect(list.body.exchanges).toHaveLength(1);
    expect(list.body.exchanges[0]).toMatchObject({ device_id: 'dev-a', transcript: 'What day is it today?', error: null });

    const other = request.agent(c.app);
    await other.post('/api/v1/auth/login').send({ email: 'b@x.io', password: 'pw12345' });
    expect((await other.get('/api/v1/devices/dev-a/voice')).status).toBe(404);
  });

  it('accepts raw PCM TTS output at the configured rate', async () => {
    const pcm = Buffer.alloc(48000); // 1 s of s16le at 24 kHz
    fetchMock = mockProvider({ tts: () => new Response(new Uint8Array(pcm), { headers: { 'Content-Type': 'audio/pcm' } }) });
    c = await setup({ voice: { ...testVoice, ttsFormat: 'pcm' }, fetch: fetchMock as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    const r = await ask(wav16k(0.5));
    expect(r.status).toBe(200);
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]!.body)).response_format).toBe('pcm');
  });

  it('requires a device token, 16 kHz mono 16-bit WAV, and max 30 s', async () => {
    expect((await ask(wav16k(1), null)).status).toBe(401);
    expect((await ask(wav16k(1), 'bad')).status).toBe(401);
    expect((await ask(writeWav(tone(8000), 8000))).status).toBe(400);
    expect((await ask('not audio at all, sorry')).status).toBe(400);
    expect((await ask(Buffer.from('{}'), token, 'application/json')).status).toBe(415);
    const tooLong = writeWav(new Int16Array(MAX_PCM_BYTES / 2 + 16000), 16000); // 31 s
    expect((await ask(tooLong)).status).toBe(413);
    const ok30 = writeWav(new Int16Array(MAX_PCM_BYTES / 2), 16000);
    expect((await ask(ok30)).status).toBe(200);
  });

  it('returns 502 with JSON on provider failure and records the error', async () => {
    fetchMock = mockProvider({ chat: () => json({ error: { message: 'rate limited' } }, 429) });
    c = await setup({ voice: testVoice, fetch: fetchMock as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    const r = await ask(wav16k(1));
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: 'Voice provider failed', stage: 'chat', action: 'none' });
    const rows = (await c.q('SELECT * FROM voice_exchanges')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].transcript).toBe('What day is it today?');
    expect(rows[0].error).toMatch(/429/);
  });

  it('with provider gemini: STT and TTS via generateContent, chat via the OpenAI-compatible endpoint', async () => {
    const base = 'https://gl.test/v1beta';
    const pcm = Buffer.alloc(48000); // 1 s of L16 at 24 kHz
    const g = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u === `${base}/models/g-stt:generateContent`) return json({ candidates: [{ content: { parts: [{ text: ' What day is it today? ' }] } }] });
      if (u === `${base}/openai/chat/completions`) return json({ choices: [{ message: { content: 'It is Sunday.' } }] });
      if (u === `${base}/models/g-tts:generateContent`) {
        expect(JSON.parse(String(init!.body)).generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('v1');
        return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] });
      }
      return new Response('nope', { status: 404 });
    });
    c = await setup({ voice: { ...testVoice, provider: 'gemini', baseUrl: `${base}/openai`, sttModel: 'g-stt', ttsModel: 'g-tts' }, fetch: g as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    const r = await ask(wav16k(0.5)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(decodeURIComponent(r.headers['x-transcript'])).toBe('What day is it today?');
    expect(decodeURIComponent(r.headers['x-reply'])).toBe('It is Sunday.');
    const out = parseWav(r.body as Buffer);
    expect(out.sampleRate).toBe(16000);
    expect(out.data.length).toBe(32000); // 1 s at 16 kHz
    expect((g.mock.calls[0][1]!.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    expect((g.mock.calls[1][1]!.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
  });

  it('returns 503 when OPENROUTER_API_KEY is unset', async () => {
    c = await setup({ voice: { ...testVoice, apiKey: '' }, fetch: fetchMock as unknown as typeof fetch });
    token = await c.addDevice('dev-a');
    const r = await ask(wav16k(1));
    expect(r.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
