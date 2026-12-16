import crypto from 'crypto';
import http, { type IncomingMessage } from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { attachLiveVoiceServer, type LiveOptions } from '../src/live';
import { geminiSchema, type GeminiConfig } from '../src/liveGemini';
import { bytesToInt16, int16ToBytes } from '../src/resample';
import { setup } from './helpers';
import { MCP_TOKEN, startTestMcpServer } from './mcp-server';

type Ctx = Awaited<ReturnType<typeof setup>>;
const KEY = crypto.randomBytes(32).toString('base64');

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

type Conn = { ws: WebSocket; req: IncomingMessage; events: ReturnType<typeof queue>; send: (m: object) => void };

/** Fake Gemini Live endpoint (records the upgrade request and client messages). */
async function fakeGemini() {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  const opened = queue();
  wss.on('connection', (ws, req) => {
    const events = queue();
    ws.on('message', (d) => events.push(JSON.parse(d.toString())));
    opened.push({ ws, req, events, send: (m: object) => ws.send(JSON.stringify(m)) } satisfies Conn);
  });
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/ws/BidiGenerateContent`, opened,
    close: () => new Promise<void>((r) => { for (const cl of wss.clients) cl.terminate(); wss.close(() => r()); }),
  };
}

let c: Ctx;
let server: http.Server;
let live: ReturnType<typeof attachLiveVoiceServer>;
let gm: Awaited<ReturnType<typeof fakeGemini>>;
let mcpSrv: Awaited<ReturnType<typeof startTestMcpServer>>;
let base: string;
let token: string;
const open: WebSocket[] = [];

const gemCfg = (over: Partial<GeminiConfig> = {}): GeminiConfig => ({ apiKey: 'gm-key', url: gm.url, model: 'models/gemini-4-live', voice: '', ...over });

function start(opts: Partial<LiveOptions> = {}) {
  live = attachLiveVoiceServer(server, {
    db: c.db, bus: c.bus, apiKey: '', mcp: c.app.locals.mcp,
    live: { model: 'unused', url: 'ws://127.0.0.1:1/unused', voice: '', transcribeModel: '' },
    provider: 'gemini', gemini: gemCfg(), ...opts,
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
  const u = (await gm.opened.next()) as Conn;
  const setupMsg = (await u.events.next()).setup;
  u.send({ setupComplete: {} });
  expect(await d.msgs.next()).toEqual({ type: 'ready', provider: 'gemini' });
  return { d, u, setupMsg };
}

/** JSON device messages until turn_done (binary frames collected separately). */
async function untilTurnDone(d: Awaited<ReturnType<typeof device>>) {
  const msgs: any[] = [];
  const frames: Buffer[] = [];
  for (;;) {
    const m = await d.msgs.next(5000);
    if (Buffer.isBuffer(m)) { frames.push(m); continue; }
    msgs.push(m);
    if (m.type === 'turn_done') return { msgs, frames };
  }
}

async function enableMcpTools() {
  await c.addCaregiver('a@x.io', ['dev-a']);
  const agent = request.agent(c.app);
  await agent.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
  const s = (await agent.post('/api/v1/devices/dev-a/mcp/servers').send({ name: 'Home', url: mcpSrv.url, header_value: MCP_TOKEN })).body.server;
  const r = await agent.post(`/api/v1/mcp/servers/${s.id}/refresh`);
  for (const t of r.body.server.tools) await agent.patch(`/api/v1/mcp/tools/${t.id}`).send({ enabled: true });
}

const said = (u: Conn, text: string) => u.send({ serverContent: { inputTranscription: { text } } });
const answer = (u: Conn, text: string) => {
  u.send({ serverContent: { outputTranscription: { text } } });
  u.send({ serverContent: { turnComplete: true } });
};

beforeAll(async () => { gm = await fakeGemini(); mcpSrv = await startTestMcpServer(); });
afterAll(async () => { await gm.close(); await mcpSrv.close(); });

beforeEach(async () => {
  c = await setup({ config: { mcp: { secretKey: KEY, allowInsecure: true } } });
  token = await c.addDevice('dev-a');
  server = http.createServer(c.app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mcpSrv.reminders.length = 0;
  mcpSrv.calls.length = 0;
});

afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  live?.close();
  await new Promise((r) => server.close(r));
});

describe('live voice: gemini provider', () => {
  it('refuses with a JSON error then closes when GEMINI_API_KEY is unset (no OpenRouter key needed)', async () => {
    start({ gemini: gemCfg({ apiKey: '' }) });
    const d = await device();
    expect((await d.msgs.next()).message).toBe('Voice assistant not configured (GEMINI_API_KEY unset)');
    expect(await d.closed).toBe(1011);
  });

  it('sends setup with the key header, relays mic audio and model audio, logs the exchange', async () => {
    start();
    const { d, u, setupMsg } = await ready();
    expect(u.req.headers['x-goog-api-key']).toBe('gm-key');
    expect(setupMsg.model).toBe('models/gemini-4-live');
    expect(setupMsg.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(setupMsg.inputAudioTranscription).toEqual({});
    expect(setupMsg.tools[0].functionDeclarations.map((f: any) => f.name)).toEqual(['raise_sos', 'measure_vitals']);
    expect(setupMsg.systemInstruction.parts[0].text).toContain('You are Bindu, a caring companion');
    expect(setupMsg.generationConfig.speechConfig).toBeUndefined(); // voice '' in this test = model default

    d.ws.send(Buffer.alloc(640, 1), { binary: true });
    const mic = await u.events.next();
    expect(mic.realtimeInput.audio.mimeType).toBe('audio/pcm;rate=16000');
    expect(Buffer.from(mic.realtimeInput.audio.data, 'base64').length).toBe(640);

    said(u, 'What time');
    said(u, ' is it?');
    const pcm24 = int16ToBytes(new Int16Array(2400).fill(1000)); // 100 ms at 24 kHz
    u.send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm24.toString('base64') } }] } } });
    answer(u, 'It is ten in the morning.');
    const { msgs, frames } = await untilTurnDone(d);
    expect(msgs).toEqual([
      { type: 'transcript', role: 'user', text: 'What time is it?' },
      { type: 'transcript', role: 'assistant', text: 'It is ten in the morning.' },
      { type: 'turn_done' },
    ]);
    const total = frames.reduce((n, f) => n + f.length, 0);
    expect(total).toBeGreaterThan(3000); // ~1600 samples at 16 kHz
    expect(bytesToInt16(frames[0])[10]).toBe(1000);
    await expect.poll(async () => (await c.q("SELECT transcript, reply FROM voice_exchanges WHERE device_id = 'dev-a'")).rows)
      .toEqual([{ transcript: 'What time is it?', reply: 'It is ten in the morning.' }]);
  });

  it('a strong emergency keyword in the transcript sends sos at once; raise_sos answers the model', async () => {
    start();
    const { d, u } = await ready();
    said(u, 'bachao');
    expect(await d.msgs.next()).toEqual({ type: 'action', action: 'sos' });
    u.send({ toolCall: { functionCalls: [{ id: 's1', name: 'raise_sos', args: {} }] } });
    const r = await u.events.until((m) => m.toolResponse);
    expect(r.toolResponse.functionResponses[0]).toMatchObject({ id: 's1', name: 'raise_sos' });
    expect(r.toolResponse.functionResponses[0].response.result).toContain('SOS raised');
  });

  it('offers all MCP tools; read-only tools run, action tools wait for a spoken yes then run via confirm_action', async () => {
    await enableMcpTools();
    start();
    const { d, u, setupMsg } = await ready();
    const decls = setupMsg.tools[0].functionDeclarations;
    expect(decls.map((f: any) => f.name)).toEqual(['raise_sos', 'measure_vitals', 'Home__get_weather', 'Home__add_reminder', 'confirm_action']);
    const weather = decls.find((f: any) => f.name === 'Home__get_weather').parameters;
    expect(weather).toEqual({ type: 'object', properties: { city: { type: 'string' } }, required: ['city'] });
    expect(setupMsg.systemInstruction.parts[0].text).toContain('confirm_action');

    // read-only
    said(u, 'Weather in Pune?');
    u.send({ toolCall: { functionCalls: [{ id: 'w1', name: 'Home__get_weather', args: { city: 'Pune' } }] } });
    const w = await u.events.until((m) => m.toolResponse, 5000);
    expect(w.toolResponse.functionResponses).toEqual([{ id: 'w1', name: 'Home__get_weather', response: { result: 'Sunny and 28 degrees in Pune' } }]);
    answer(u, 'Sunny in Pune.');
    await untilTurnDone(d);

    // action: deferred, not run
    said(u, 'Remind me to take medicine');
    u.send({ toolCall: { functionCalls: [{ id: 'a1', name: 'Home__add_reminder', args: { text: 'take medicine' } }] } });
    const a = await u.events.until((m) => m.toolResponse, 5000);
    expect(a.toolResponse.functionResponses[0].response.result).toContain('must confirm first');
    expect(mcpSrv.reminders).toEqual([]);
    // confirm_action in the same turn (before the user answered) is refused
    u.send({ toolCall: { functionCalls: [{ id: 'c0', name: 'confirm_action', args: {} }] } });
    const c0 = await u.events.until((m) => m.toolResponse, 5000);
    expect(c0.toolResponse.functionResponses[0].response.result).toContain('has not answered');
    answer(u, 'Should I add a reminder to take medicine?');
    await untilTurnDone(d);

    // next turn: yes -> runs
    said(u, 'Yes please');
    u.send({ toolCall: { functionCalls: [{ id: 'c1', name: 'confirm_action', args: {} }] } });
    const c1 = await u.events.until((m) => m.toolResponse, 5000);
    expect(c1.toolResponse.functionResponses[0].response.result).toBe('The wearer confirmed and the action was run. Result: Added reminder: take medicine');
    expect(mcpSrv.reminders).toEqual(['take medicine']);
    const { rows } = await c.q("SELECT detail FROM events WHERE device_id = 'dev-a' AND type = 'MCP_TOOL_CALL'");
    expect(rows.map((r: any) => JSON.parse(r.detail).tool).sort()).toEqual(['add_reminder', 'get_weather']);
  });

  it('turnComplete right after a toolCall (live API order) keeps the turn open until the spoken answer', async () => {
    await enableMcpTools();
    start();
    const { d, u } = await ready();
    said(u, 'Remind me to take medicine');
    u.send({ toolCall: { functionCalls: [{ id: 'a1', name: 'Home__add_reminder', args: { text: 'take medicine' } }] } });
    u.send({ serverContent: { turnComplete: true } }); // before the tool result, as the real API does
    await u.events.until((m) => m.toolResponse, 5000);
    answer(u, 'Shall I add a reminder to take medicine?');
    expect((await untilTurnDone(d)).msgs).toEqual([
      { type: 'transcript', role: 'user', text: 'Remind me to take medicine' },
      { type: 'transcript', role: 'assistant', text: 'Shall I add a reminder to take medicine?' },
      { type: 'turn_done' },
    ]);
    said(u, 'Yes please');
    u.send({ toolCall: { functionCalls: [{ id: 'c1', name: 'confirm_action', args: {} }] } });
    u.send({ serverContent: { turnComplete: true } });
    const c1 = await u.events.until((m) => m.toolResponse, 5000);
    expect(c1.toolResponse.functionResponses[0].response.result).toContain('Added reminder: take medicine');
    answer(u, 'Done, I added it.');
    expect((await untilTurnDone(d)).msgs.map((m) => m.text ?? m.type)).toEqual(['Yes please', 'Done, I added it.', 'turn_done']);
    expect(mcpSrv.reminders).toEqual(['take medicine']);
  });

  it('confirm_action without a spoken yes cancels the pending action', async () => {
    await enableMcpTools();
    start();
    const { d, u } = await ready();
    said(u, 'Remind me to call Ravi');
    u.send({ toolCall: { functionCalls: [{ id: 'a1', name: 'Home__add_reminder', args: { text: 'call Ravi' } }] } });
    await u.events.until((m) => m.toolResponse, 5000);
    answer(u, 'Should I add a reminder to call Ravi?');
    await untilTurnDone(d);
    said(u, 'What is the weather tomorrow');
    u.send({ toolCall: { functionCalls: [{ id: 'c1', name: 'confirm_action', args: {} }] } });
    const r = await u.events.until((m) => m.toolResponse, 5000);
    expect(r.toolResponse.functionResponses[0].response.result).toContain('did not clearly say yes');
    expect(mcpSrv.reminders).toEqual([]);
  });

  it('upstream close with a reason -> error + end upstream_closed', async () => {
    start();
    const { d, u } = await ready();
    u.ws.close(1008, 'model not found');
    expect(await d.msgs.next()).toEqual({ type: 'error', message: 'Voice provider error: model not found' });
    expect(await d.msgs.next()).toEqual({ type: 'end', reason: 'upstream_closed' });
  });
});

describe('geminiSchema', () => {
  it('keeps the OpenAPI subset and maps nullable types', () => {
    expect(geminiSchema({
      $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', additionalProperties: false,
      properties: { when: { type: ['string', 'null'], format: 'date-time' }, tags: { type: 'array', items: { type: 'string', minLength: 1 } } },
      required: ['when'],
    })).toEqual({
      type: 'object',
      properties: { when: { type: 'string', nullable: true, format: 'date-time' }, tags: { type: 'array', items: { type: 'string' } } },
      required: ['when'],
    });
    expect(geminiSchema(undefined)).toEqual({ type: 'object', properties: {} });
  });
});
