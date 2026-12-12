import http, { type IncomingMessage } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { attachLiveVoiceServer, type LiveOptions } from '../src/live';
import { STT_CHUNK_BYTES, type SarvamConfig } from '../src/liveSarvam';
import { bytesToInt16, int16ToBytes } from '../src/resample';
import { SOS_REPLY, type FetchFn } from '../src/voice';
import { setup, testVoice } from './helpers';

type Ctx = Awaited<ReturnType<typeof setup>>;

function queue() {
  const items: any[] = [];
  const waiters: ((m: any) => void)[] = [];
  return {
    push(m: any) { const w = waiters.shift(); if (w) w(m); else items.push(m); },
    next: (ms = 2000) => new Promise<any>((resolve, reject) => {
      if (items.length) return resolve(items.shift());
      const t = setTimeout(() => reject(new Error('timeout waiting for message')), ms);
      waiters.push((m) => { clearTimeout(t); resolve(m); });
    }),
    async until(pred: (m: any) => boolean, ms = 2000) {
      for (;;) { const m = await this.next(ms); if (pred(m)) return m; }
    },
  };
}

type Conn = { ws: WebSocket; req: IncomingMessage; events: ReturnType<typeof queue>; send: (m: object) => void; closed: Promise<void> };

/** Fake Sarvam: STT at /speech-to-text/ws, TTS at /text-to-speech/ws (records upgrade requests and messages). */
async function fakeSarvam() {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  const stt = queue();
  const tts = queue();
  wss.on('connection', (ws, req) => {
    const events = queue();
    const closed = new Promise<void>((r) => ws.on('close', () => r()));
    const conn: Conn = { ws, req, events, send: (m) => ws.send(JSON.stringify(m)), closed };
    ws.on('message', (d) => events.push(JSON.parse(d.toString())));
    (req.url!.startsWith('/speech-to-text') ? stt : tts).push(conn);
  });
  const base = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  return {
    sttUrl: `${base}/speech-to-text/ws`, ttsUrl: `${base}/text-to-speech/ws`, stt, tts,
    close: () => new Promise<void>((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }),
  };
}

let c: Ctx;
let server: http.Server;
let live: ReturnType<typeof attachLiveVoiceServer>;
let sv: Awaited<ReturnType<typeof fakeSarvam>>;
let base: string;
let token: string;
let chatCalls: any[];
let chatReply: { reply: string; action: string };
const open: WebSocket[] = [];

/** Mock OpenRouter chat completions (structured {reply, action}). */
const chatFetch: FetchFn = async (url, init) => {
  expect(String(url)).toBe(`${testVoice.baseUrl}/chat/completions`);
  chatCalls.push(JSON.parse(String(init!.body)));
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(chatReply) } }] }), { status: 200 });
};

function sarvamCfg(over: Partial<SarvamConfig> = {}): SarvamConfig {
  return { apiKey: 'sv-key', sttUrl: sv.sttUrl, ttsUrl: sv.ttsUrl, sttModel: 'saaras:v4', ttsModel: 'bulbul:v4-flash', ttsSpeaker: '', ...over };
}

function start(opts: Partial<LiveOptions> = {}) {
  live = attachLiveVoiceServer(server, {
    db: c.db, bus: c.bus, apiKey: 'test-key', mcp: c.app.locals.mcp,
    live: { model: 'unused', url: 'ws://127.0.0.1:1/unused', voice: '', transcribeModel: '' },
    provider: 'sarvam', sarvam: sarvamCfg(), voice: testVoice, fetch: chatFetch, ...opts,
  });
}

function device() {
  return new Promise<{ ws: WebSocket; msgs: ReturnType<typeof queue>; send: (m: object) => void; closed: Promise<number> }>((resolve, reject) => {
    const ws = new WebSocket(`${base}/api/v1/voice/live`, { headers: { Authorization: 'Bearer ' + token } });
    open.push(ws);
    const msgs = queue();
    ws.on('message', (d, isBinary) => msgs.push(isBinary ? Buffer.from(d as Buffer) : JSON.parse(d.toString())));
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.once('open', () => resolve({ ws, msgs, send: (m) => ws.send(JSON.stringify(m)), closed }));
    ws.once('error', reject);
  });
}

async function ready() {
  const d = await device();
  d.send({ type: 'start' });
  const s = (await sv.stt.next()) as Conn;
  expect(await d.msgs.next()).toEqual({ type: 'ready', provider: 'sarvam' });
  return { d, s };
}

/** Collect device messages until turn_done; returns JSON messages and the reply audio. */
async function untilTurnDone(d: Awaited<ReturnType<typeof device>>) {
  const msgs: any[] = [];
  const frames: Buffer[] = [];
  for (;;) {
    const m = await d.msgs.next();
    if (Buffer.isBuffer(m)) { frames.push(m); continue; }
    msgs.push(m);
    if (m.type === 'turn_done') return { msgs, frames };
  }
}

beforeAll(async () => { sv = await fakeSarvam(); });
afterAll(async () => { await sv.close(); });

beforeEach(async () => {
  c = await setup();
  token = await c.addDevice('dev-a');
  server = http.createServer(c.app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  chatCalls = [];
  chatReply = { reply: 'Keep your arm still for thirty seconds.', action: 'measure_vitals' };
});

afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  live?.close();
  await new Promise((r) => server.close(r));
});

describe('live voice: sarvam provider', () => {
  it('refuses with a JSON error then closes when SARVAM_API_KEY is unset', async () => {
    start({ sarvam: sarvamCfg({ apiKey: '' }) });
    const d = await device();
    expect((await d.msgs.next()).message).toBe('Voice assistant not configured (SARVAM_API_KEY unset)');
    expect(await d.closed).toBe(1011);
  });

  it('connects STT with the key header and query, batches mic audio into ~100 ms messages', async () => {
    await c.q("UPDATE devices SET language = 'te' WHERE id = 'dev-a'");
    start();
    const { d, s } = await ready();
    expect(s.req.headers['api-subscription-key']).toBe('sv-key');
    const q = new URL(s.req.url!, 'http://x').searchParams;
    expect(Object.fromEntries(q)).toEqual({ model: 'saaras:v4', 'language-code': 'te-IN', sample_rate: '16000', input_audio_codec: 'pcm_s16le', vad_signals: 'true' });
    for (let i = 0; i < STT_CHUNK_BYTES / 640; i++) d.ws.send(int16ToBytes(new Int16Array(320).fill(i)), { binary: true });
    const m = await s.events.next();
    expect(m.audio).toMatchObject({ sample_rate: '16000', encoding: 'audio/wav' });
    const pcm = bytesToInt16(Buffer.from(m.audio.data, 'base64'));
    expect(pcm.length).toBe(STT_CHUNK_BYTES / 2);
    expect(pcm[0]).toBe(0);
    expect(pcm[pcm.length - 1]).toBe(STT_CHUNK_BYTES / 640 - 1);
  });

  it('VAD + transcript -> chat -> action + TTS audio framed to the device, turn_done, exchange logged', async () => {
    await c.q("UPDATE devices SET language = 'hi' WHERE id = 'dev-a'");
    start();
    const { d, s } = await ready();
    s.send({ type: 'events', data: { signal_type: 'START_SPEECH' } });
    expect(await d.msgs.next()).toEqual({ type: 'speech_started' });
    s.send({ type: 'events', data: { signal_type: 'END_SPEECH' } });
    expect(await d.msgs.next()).toEqual({ type: 'speech_stopped' });
    s.send({ type: 'data', data: { transcript: 'meri dhadkan check karo' } });
    expect(await d.msgs.next()).toEqual({ type: 'transcript', role: 'user', text: 'meri dhadkan check karo' });
    expect(await d.msgs.next()).toEqual({ type: 'action', action: 'measure_vitals' });
    expect(await d.msgs.next()).toEqual({ type: 'transcript', role: 'assistant', text: chatReply.reply });

    // the /voice/ask chat step: same JSON-mode prompt in the device language
    expect(chatCalls).toHaveLength(1);
    expect(chatCalls[0].messages[0].content).toContain('Always reply in Hindi');
    expect(chatCalls[0].messages[0].content).toContain('Answer as JSON');
    expect(chatCalls[0].messages[1]).toEqual({ role: 'user', content: 'meri dhadkan check karo' });

    const t = (await sv.tts.next()) as Conn;
    expect(t.req.headers['api-subscription-key']).toBe('sv-key');
    expect(Object.fromEntries(new URL(t.req.url!, 'http://x').searchParams)).toEqual({ model: 'bulbul:v4-flash', send_completion_event: 'true' });
    expect(await t.events.next()).toEqual({ type: 'config', data: { language_code: 'hi-IN', speaker: 'ishita_hi_ads', output_audio_codec: 'linear16', speech_sample_rate: 16000 } });
    expect(await t.events.next()).toEqual({ type: 'text', data: { text: chatReply.reply } });
    expect(await t.events.next()).toEqual({ type: 'flush' });
    t.send({ type: 'audio', data: { content_type: 'audio/pcm', audio: int16ToBytes(new Int16Array(1001).fill(-300)).toString('base64') } });
    t.send({ type: 'audio', data: { content_type: 'audio/pcm', audio: int16ToBytes(new Int16Array(999).fill(-300)).toString('base64') } });
    t.send({ type: 'event', data: { event_type: 'final' } });
    const { msgs, frames } = await untilTurnDone(d);
    expect(msgs).toEqual([{ type: 'turn_done' }]);
    expect(frames.every((f) => f.length <= 640 && f.length % 2 === 0)).toBe(true);
    const all = bytesToInt16(Buffer.concat(frames));
    expect(all.length).toBe(2000);
    expect(all.every((v) => v === -300)).toBe(true);
    await t.closed;

    await new Promise((r) => setTimeout(r, 50));
    const { rows } = await c.q("SELECT transcript, reply, action FROM voice_exchanges WHERE device_id = 'dev-a'");
    expect(rows).toEqual([{ transcript: 'meri dhadkan check karo', reply: chatReply.reply, action: 'measure_vitals' }]);
  });

  it('strong SOS keyword wins: action sos at once, no chat call, fixed SOS reply spoken', async () => {
    start();
    const { d, s } = await ready();
    s.send({ type: 'data', data: { transcript: 'bachao bachao' } });
    expect(await d.msgs.next()).toEqual({ type: 'transcript', role: 'user', text: 'bachao bachao' });
    expect(await d.msgs.next()).toEqual({ type: 'action', action: 'sos' });
    expect(await d.msgs.next()).toEqual({ type: 'transcript', role: 'assistant', text: SOS_REPLY.en });
    const t = (await sv.tts.next()) as Conn;
    await t.events.next(); // config
    expect(await t.events.next()).toEqual({ type: 'text', data: { text: SOS_REPLY.en } });
    t.send({ type: 'event', data: { event_type: 'final' } });
    expect((await untilTurnDone(d)).msgs).toEqual([{ type: 'turn_done' }]);
    expect(chatCalls).toHaveLength(0);
  });

  it('barge-in: user speech during TTS stops reply audio and closes the TTS stream', async () => {
    chatReply = { reply: 'Here is a long story.', action: 'none' };
    start();
    const { d, s } = await ready();
    s.send({ type: 'data', data: { transcript: 'tell me a story' } });
    await d.msgs.until((m) => m.type === 'transcript' && m.role === 'assistant');
    const t = (await sv.tts.next()) as Conn;
    await t.events.until((m) => m.type === 'flush');
    t.send({ type: 'audio', data: { audio: int16ToBytes(new Int16Array(320).fill(5)).toString('base64') } });
    expect(Buffer.isBuffer(await d.msgs.next())).toBe(true);
    s.send({ type: 'events', data: { signal_type: 'START_SPEECH' } });
    expect(await d.msgs.next()).toEqual({ type: 'speech_started' });
    expect(await d.msgs.next()).toEqual({ type: 'turn_done' });
    await t.closed; // TTS stream cancelled
    // late audio from the cancelled stream never reaches the device
    expect(await d.msgs.next(150).catch(() => null)).toBeNull();
  });

  it('chat failure without an emergency word -> error + turn_done, session stays open', async () => {
    start({ fetch: async () => new Response('down', { status: 500 }) });
    const { d, s } = await ready();
    s.send({ type: 'data', data: { transcript: 'what time is it' } });
    await d.msgs.next(); // user transcript
    expect(await d.msgs.next()).toMatchObject({ type: 'error' });
    expect(await d.msgs.next()).toEqual({ type: 'turn_done' });
    expect(d.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('STT socket drops after a weak keyword before the answer -> sos, error and end', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    start({ fetch: async () => { await hold; return new Response('{}', { status: 500 }); } });
    const { d, s } = await ready();
    s.send({ type: 'data', data: { transcript: 'help me with something' } });
    await d.msgs.next(); // user transcript
    s.ws.close();
    expect(await d.msgs.next()).toEqual({ type: 'action', action: 'sos' });
    expect(await d.msgs.next()).toMatchObject({ type: 'error' });
    expect(await d.msgs.next()).toEqual({ type: 'end', reason: 'upstream_closed' });
    release();
  });
});
