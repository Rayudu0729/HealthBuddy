import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { hashToken } from './app';
import type { Bus } from './bus';
import type { Db } from './db';
import type { McpService } from './mcp';
import * as repo from './repo';
import { geminiToolsPrompt, startGemini, type GeminiConfig } from './liveGemini';
import { startSarvam, type LiveBridge, type LiveUpstream, type SarvamConfig } from './liveSarvam';
import { bytesToInt16, int16ToBytes, LinearResampler } from './resample';
import {
  buildSystemPrompt, clip, detectEmergency, LIVE_TOOLS_PROMPT, MAX_CALLS_PER_ROUND, MAX_TOOL_ROUNDS, parseArgs,
  type AssistantContext, type FetchFn, type ToolHost, type ToolSpec, type VoiceAction, type VoiceConfig,
} from './voice';

/**
 * Live (real-time, hands-free) voice assistant: watch <-> backend WebSocket at /api/v1/voice/live, relayed to the
 * OpenRouter realtime WebSocket (alpha; contract in API.md). The API key never leaves the backend.
 *
 * Upstream protocol: OpenRouter documents no realtime API yet (its OpenAI-compat table lists /v1/realtime as not
 * supported; the alpha endpoint and the session.update / response.output_audio.delta / response.done / error shape
 * come from the user-provided reference). Everything else follows the OpenAI Realtime GA schema and is
 * UNVERIFIED AGAINST OPENROUTER: input_audio_buffer.append, server_vad turn_detection, input transcription events,
 * function calling events, `instructions`, `tools`, voice. Only 24 kHz PCM is assumed upstream, so the backend
 * resamples 16k <-> 24k.
 *
 * Safety: emergency always wins. raise_sos / measure_vitals are function tools; independently every user transcript
 * runs the /voice/ask keyword check (strong hit -> {"type":"action","action":"sos"} at once and the pending MCP action is
 * dropped; weak hit -> sos only if the upstream fails before answering). The backend never creates the alert itself.
 * MCP: the OpenRouter path offers only read-only tools (action tools need the spoken-yes flow of /voice/ask).
 * State is in memory (single API process).
 *
 * Provider (VOICE_LIVE_PROVIDER): 'sarvam' swaps the upstream for liveSarvam.ts (Sarvam STT -> /voice/ask chat ->
 * Sarvam TTS), 'gemini' for liveGemini.ts (Google AI Studio Live API, all MCP tools; action tools need a spoken yes),
 * behind the same device protocol; this file keeps the device side and the OpenRouter path.
 */
export type LiveProvider = 'openrouter' | 'sarvam' | 'gemini';
export const LIVE_PATH = '/api/v1/voice/live';
export const DEVICE_RATE = 16000;
export const UPSTREAM_RATE = 24000;
export const FRAME_BYTES = 640;
export const MAX_FRAME_BYTES = 6400;
const MAX_BUFFERED = 1_000_000;
const ERROR_TEXT_MAX = 200;

export interface LiveConfig { model: string; url: string; voice: string; transcribeModel: string }

export interface LiveOptions {
  db: Db;
  bus: Bus;
  /** OPENROUTER_API_KEY; empty = sessions refused (the sarvam provider uses it for the chat step). */
  apiKey: string;
  live: LiveConfig;
  /** default 'openrouter' */
  provider?: LiveProvider;
  /** required for provider 'sarvam'; empty apiKey = sessions refused */
  sarvam?: SarvamConfig;
  /** /voice/ask config for the sarvam chat step (required for provider 'sarvam') */
  voice?: VoiceConfig;
  /** required for provider 'gemini'; empty apiKey = sessions refused (OPENROUTER_API_KEY is not needed) */
  gemini?: GeminiConfig;
  fetch?: FetchFn;
  mcp?: McpService | null;
  timeZone?: string;
  idleMs?: number;
  maxSessionMs?: number;
  readyTimeoutMs?: number;
  pingIntervalMs?: number;
}

const SOS_TOOL = {
  type: 'function', name: 'raise_sos',
  description: 'Raise an emergency SOS: the watch alerts the family. Use for any emergency or call for help.',
  parameters: { type: 'object', properties: {} },
};
const VITALS_TOOL = {
  type: 'function', name: 'measure_vitals',
  description: 'Start a fresh heart rate and blood oxygen measurement on the watch (takes about 30 seconds).',
  parameters: { type: 'object', properties: {} },
};
const SOS_RESULT = 'SOS raised: the watch is alerting the family now. Tell the user help is being called and their family is being alerted, and ask them to stay calm.';
const VITALS_RESULT = 'The watch is starting a measurement now. Ask the user to keep the arm still for about 30 seconds and to ask again afterwards.';

interface Turn {
  userText: string;
  reply: string;
  action: VoiceAction;
  /** a weak emergency keyword was heard and the model has not answered yet */
  weak: boolean;
  rounds: number;
}
const newTurn = (): Turn => ({ userText: '', reply: '', action: 'none', weak: false, rounds: 0 });

interface Session {
  ws: WebSocket;
  deviceId: string;
  alive: boolean;
  state: 'idle' | 'connecting' | 'ready' | 'ended';
  up: WebSocket | null;
  /** non-OpenRouter provider session (sarvam) */
  ext: LiveUpstream | null;
  host: ToolHost | null;
  tools: ToolSpec[];
  inRs: LinearResampler;
  outRs: LinearResampler;
  outCarry: Buffer;
  turn: Turn;
  /** function calls of the response in progress (results sent upstream at response.done) */
  calls: Promise<{ callId: string; output: string }>[];
  seenCalls: Set<string>;
  responseActive: boolean;
  timers: NodeJS.Timeout[];
  idle: NodeJS.Timeout | null;
}

const send = (s: Session, msg: object) => {
  if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify(msg));
};
const upSend = (s: Session, msg: object) => {
  if (s.up?.readyState === WebSocket.OPEN) s.up.send(JSON.stringify(msg));
};

function reject(socket: Duplex, status: number, text: string) {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/** Upstream URL with ?model= (keeps any query already on VOICE_RT_URL). */
export function upstreamUrl(cfg: Pick<LiveConfig, 'url' | 'model'>): string {
  const u = new URL(cfg.url);
  u.searchParams.set('model', cfg.model);
  return u.href;
}

/** session.update for the upstream (OpenAI Realtime GA shape; see the header comment for what is unverified). */
export function sessionUpdate(instructions: string, tools: ToolSpec[], cfg: Pick<LiveConfig, 'voice' | 'transcribeModel'>) {
  const input: Record<string, unknown> = {
    format: { type: 'audio/pcm', rate: UPSTREAM_RATE },
    turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 600, create_response: true, interrupt_response: true },
  };
  if (cfg.transcribeModel) input.transcription = { model: cfg.transcribeModel };
  const output: Record<string, unknown> = { format: { type: 'audio/pcm', rate: UPSTREAM_RATE } };
  if (cfg.voice) output.voice = cfg.voice;
  return {
    type: 'session.update',
    session: {
      type: 'realtime',
      output_modalities: ['audio'],
      instructions,
      audio: { input, output },
      tools: [SOS_TOOL, VITALS_TOOL, ...tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }))],
      tool_choice: 'auto',
    },
  };
}

export function attachLiveVoiceServer(server: Server, o: LiveOptions) {
  const { db, bus } = o;
  const q = db.query.bind(db) as Db['query'];
  const idleMs = o.idleMs ?? 20_000;
  const maxSessionMs = o.maxSessionMs ?? 180_000;
  const readyTimeoutMs = o.readyTimeoutMs ?? 10_000;
  const provider: LiveProvider = o.provider ?? 'openrouter';
  const missingKey = provider === 'gemini' ? (o.gemini?.apiKey ? '' : 'GEMINI_API_KEY')
    : !o.apiKey ? 'OPENROUTER_API_KEY'
    : provider === 'sarvam' && !o.sarvam?.apiKey ? 'SARVAM_API_KEY'
      : provider === 'sarvam' && !o.voice ? 'voice config'
        : '';
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const sessions = new Map<string, Session>();
  const all = new Map<WebSocket, Session>();

  function end(s: Session, reason: string, code = 1000) {
    if (s.state === 'ended') return;
    // Upstream lost after a weak emergency word the model never answered: still raise SOS.
    if (reason !== 'stopped' && reason !== 'replaced' && reason !== 'device_closed') {
      if (s.turn.weak && s.turn.action !== 'sos') sendSos(s);
      s.ext?.lost();
    }
    s.state = 'ended';
    for (const t of s.timers) clearTimeout(t);
    if (s.idle) clearTimeout(s.idle);
    s.ext?.close();
    s.ext = null;
    const up = s.up;
    s.up = null;
    if (up) {
      up.removeAllListeners();
      up.on('error', () => {});
      if (up.readyState === WebSocket.CONNECTING) up.terminate();
      else up.close(1000);
    }
    send(s, { type: 'end', reason });
    if (s.ws.readyState === WebSocket.OPEN) s.ws.close(code, reason);
  }

  function fail(s: Session, message: string, reason: string) {
    if (s.state === 'ended') return;
    if (s.turn.weak) sendSos(s); // emergency first, before the error
    s.ext?.lost();
    send(s, { type: 'error', message: message.slice(0, ERROR_TEXT_MAX) });
    end(s, reason);
  }

  const touch = (s: Session) => {
    if (s.idle) clearTimeout(s.idle);
    if (s.state === 'ready') s.idle = setTimeout(() => end(s, 'idle'), idleMs);
  };

  function sendAction(s: Session, action: Exclude<VoiceAction, 'none'>) {
    send(s, { type: 'action', action });
  }

  /** Emergency wins: one sos per turn, pending MCP action dropped. */
  function sendSos(s: Session) {
    s.host?.pending.clear();
    if (s.turn.action === 'sos') return;
    s.turn.action = 'sos';
    sendAction(s, 'sos');
  }

  function onUserText(s: Session, text: string) {
    const t = text.trim();
    if (!t) return;
    send(s, { type: 'transcript', role: 'user', text: t });
    s.turn.userText = s.turn.userText ? `${s.turn.userText} ${t}` : t;
    const kw = detectEmergency(t);
    if (kw === 'strong') sendSos(s);
    else if (kw === 'weak') s.turn.weak = true;
  }

  function onFunctionCall(s: Session, callId: string, name: string, argText: string) {
    if (!callId || s.seenCalls.has(callId)) return;
    s.seenCalls.add(callId);
    const done = (output: string) => s.calls.push(Promise.resolve({ callId, output }));
    if (name === 'raise_sos') { sendSos(s); return done(SOS_RESULT); }
    if (name === 'measure_vitals') {
      if (s.turn.action === 'sos') return done('Not run: an emergency SOS is in progress.');
      if (s.turn.action === 'none') { s.turn.action = 'measure_vitals'; sendAction(s, 'measure_vitals'); }
      return done(VITALS_RESULT);
    }
    const spec = s.tools.find((t) => t.name === name);
    if (!spec || !s.host) return done('Error: unknown tool.');
    if (s.turn.action === 'sos') return done('Not run: an emergency SOS is in progress.');
    if (s.turn.rounds >= MAX_TOOL_ROUNDS || s.calls.length >= MAX_CALLS_PER_ROUND) return done('Not run: too many tool calls.');
    const host = s.host;
    s.calls.push(host.run(spec.name, parseArgs(argText)).then((r) => ({ callId, output: clip(r.ok ? r.text : `Tool error: ${r.text}`) })));
  }

  function flushAudio(s: Session, final = false) {
    while (s.outCarry.length >= FRAME_BYTES || (final && s.outCarry.length >= 2)) {
      const n = Math.min(FRAME_BYTES, s.outCarry.length & ~1);
      const frame = s.outCarry.subarray(0, n);
      s.outCarry = s.outCarry.subarray(n);
      if (s.ws.readyState === WebSocket.OPEN && s.ws.bufferedAmount < MAX_BUFFERED) s.ws.send(frame, { binary: true });
    }
    if (final) s.outCarry = Buffer.alloc(0);
  }

  function markReady(s: Session) {
    if (s.state !== 'connecting') return;
    s.state = 'ready';
    send(s, { type: 'ready', provider });
    touch(s);
  }

  /** Device-side hooks for a non-OpenRouter provider (liveSarvam.ts). */
  const bridge = (s: Session): LiveBridge => ({
    send: (m) => send(s, m),
    audio: (pcm, final) => {
      if (pcm.length) s.outCarry = s.outCarry.length ? Buffer.concat([s.outCarry, pcm]) : pcm;
      flushAudio(s, final);
    },
    dropAudio: () => { s.outCarry = Buffer.alloc(0); },
    sos: () => { s.host?.pending.clear(); sendAction(s, 'sos'); },
    action: (a) => sendAction(s, a),
    ready: () => markReady(s),
    touch: () => touch(s),
    fail: (m, r) => fail(s, m, r),
    log: (t) => void logExchange(s, t),
  });

  async function logExchange(s: Session, t: Pick<Turn, 'userText' | 'reply' | 'action'> = s.turn) {
    if (!t.userText && !t.reply) return;
    try {
      const ex = await repo.insertVoice(q, s.deviceId, { transcript: t.userText || null, reply: t.reply || null, error: null, action: t.action });
      bus.publish({ kind: 'voice', deviceId: s.deviceId, data: ex });
    } catch (e) { console.warn('[live] log exchange:', (e as Error).message); }
  }

  function onResponseDone(s: Session, ev: any) {
    s.responseActive = false;
    flushAudio(s, true);
    for (const item of Array.isArray(ev.response?.output) ? ev.response.output : []) {
      if (item?.type === 'function_call') onFunctionCall(s, String(item.call_id ?? ''), String(item.name ?? ''), String(item.arguments ?? ''));
    }
    const status = ev.response?.status;
    if (status === 'failed') send(s, { type: 'error', message: 'Assistant response failed' });
    const calls = s.calls;
    s.calls = [];
    if (calls.length) {
      s.turn.rounds++;
      void Promise.all(calls).then((outs) => {
        if (s.state !== 'ready') return;
        for (const out of outs) upSend(s, { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: out.callId, output: out.output } });
        // A new user turn may already have started a response; the outputs then feed that one.
        if (!s.responseActive) upSend(s, { type: 'response.create' });
      });
      touch(s);
      return;
    }
    if (status !== 'cancelled' && status !== 'failed') s.turn.weak = false; // the model answered
    send(s, { type: 'turn_done' });
    void logExchange(s);
    s.turn = { ...newTurn(), action: s.turn.action, weak: s.turn.weak };
    touch(s);
  }

  function onUpstream(s: Session, data: RawData) {
    let ev: any;
    try { ev = JSON.parse(data.toString()); } catch { return; }
    if (!ev || typeof ev.type !== 'string') return;
    switch (ev.type) {
      case 'session.updated':
        markReady(s);
        return;
      case 'input_audio_buffer.speech_started':
        // Barge-in: the device stops playback; drop any reply audio still queued here.
        s.outCarry = Buffer.alloc(0);
        s.outRs = new LinearResampler(UPSTREAM_RATE, DEVICE_RATE);
        if (s.turn.action !== 'none' || s.turn.userText || s.turn.reply) s.turn = newTurn();
        send(s, { type: 'speech_started' });
        touch(s);
        return;
      case 'input_audio_buffer.speech_stopped':
        send(s, { type: 'speech_stopped' });
        touch(s);
        return;
      case 'conversation.item.input_audio_transcription.completed':
        if (typeof ev.transcript === 'string') onUserText(s, ev.transcript);
        return;
      case 'response.created':
        s.responseActive = true;
        return;
      case 'response.output_audio.delta':
      case 'response.audio.delta': {
        if (typeof ev.delta !== 'string') return;
        const pcm = int16ToBytes(s.outRs.process(bytesToInt16(Buffer.from(ev.delta, 'base64'))));
        s.outCarry = s.outCarry.length ? Buffer.concat([s.outCarry, pcm]) : pcm;
        flushAudio(s);
        return;
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done':
        if (typeof ev.transcript === 'string' && ev.transcript.trim()) {
          const text = ev.transcript.trim();
          s.turn.reply = s.turn.reply ? `${s.turn.reply} ${text}` : text;
          send(s, { type: 'transcript', role: 'assistant', text });
        }
        return;
      case 'response.function_call_arguments.done':
        onFunctionCall(s, String(ev.call_id ?? ''), String(ev.name ?? ''), String(ev.arguments ?? ''));
        return;
      case 'response.done':
        onResponseDone(s, ev);
        return;
      case 'error': {
        const msg = String(ev.error?.message ?? ev.message ?? 'Upstream error');
        console.warn(`[live] upstream error (${s.deviceId}): ${msg.slice(0, ERROR_TEXT_MAX)}`);
        if (s.state === 'connecting') fail(s, `Voice provider error: ${msg}`, 'upstream_error');
        else send(s, { type: 'error', message: `Voice provider error: ${msg}`.slice(0, ERROR_TEXT_MAX) });
        return;
      }
      default:
    }
  }

  async function start(s: Session) {
    if (s.state !== 'idle') return send(s, { type: 'error', message: 'Session already started' });
    s.state = 'connecting';
    s.timers.push(setTimeout(() => end(s, 'max_duration'), maxSessionMs));
    s.timers.push(setTimeout(() => { if (s.state === 'connecting') fail(s, 'Voice provider did not respond', 'upstream_timeout'); }, readyTimeoutMs));
    let instructions: string;
    let ctx: AssistantContext;
    try {
      await q('UPDATE devices SET last_seen = $2 WHERE id = $1', [s.deviceId, new Date()]);
      const device = (await repo.getDevice(q, s.deviceId))!;
      bus.publish({ kind: 'device', deviceId: s.deviceId, data: device });
      ctx = { language: device.language, vitals: device.vitals, battery: device.battery, battery_at: device.battery_at };
      s.host = o.mcp ? await o.mcp.voiceHost(s.deviceId).catch((e) => { console.warn('[mcp] tools unavailable:', (e as Error).message); return null; }) : null;
      s.tools = (s.host?.tools ?? []).filter((t) => provider === 'gemini' || !t.isAction);
      const toolsPrompt = provider === 'gemini' ? geminiToolsPrompt(s.tools) : LIVE_TOOLS_PROMPT;
      instructions = buildSystemPrompt(ctx, o.timeZone, 'live') + (s.tools.length ? `\n${toolsPrompt}` : '');
    } catch (e) {
      console.error('[live] start', e);
      return fail(s, 'Internal error', 'internal_error');
    }
    if ((s.state as Session['state']) === 'ended') return;
    if (provider === 'sarvam') {
      // Cascade: the /voice/ask chat step with all MCP tools (action tools via spoken confirmation).
      s.ext = startSarvam(bridge(s), { cfg: o.sarvam!, voice: o.voice!, fetch: o.fetch ?? fetch, ctx, host: s.host });
      return;
    }
    if (provider === 'gemini') {
      s.ext = startGemini(bridge(s), { cfg: o.gemini!, instructions, host: s.host, tools: s.tools });
      return;
    }
    const up = new WebSocket(upstreamUrl(o.live), { headers: { Authorization: `Bearer ${o.apiKey}` }, maxPayload: 16 * 1024 * 1024 });
    s.up = up;
    up.on('open', () => up.send(JSON.stringify(sessionUpdate(instructions, s.tools, o.live))));
    up.on('message', (d) => onUpstream(s, d));
    up.on('unexpected-response', (_req, res) => fail(s, `Voice provider refused the connection (HTTP ${res.statusCode})`, 'upstream_error'));
    up.on('error', (e) => { console.warn(`[live] upstream socket (${s.deviceId}): ${e.message}`); fail(s, 'Voice provider connection failed', 'upstream_error'); });
    up.on('close', () => fail(s, 'Voice provider disconnected', 'upstream_closed'));
  }

  function onAudio(s: Session, buf: Buffer) {
    if (s.state !== 'ready' || buf.length > MAX_FRAME_BYTES || buf.length < 2) return;
    if (s.ext) return s.ext.audio(buf);
    if (!s.up || s.up.readyState !== WebSocket.OPEN || s.up.bufferedAmount > MAX_BUFFERED) return; // backpressure: drop
    const pcm = int16ToBytes(s.inRs.process(bytesToInt16(buf)));
    s.up.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: pcm.toString('base64') }));
  }

  wss.on('connection', (ws: WebSocket, deviceId: string) => {
    const s: Session = {
      ws, deviceId, alive: true, state: 'idle', up: null, ext: null, host: null, tools: [],
      inRs: new LinearResampler(DEVICE_RATE, UPSTREAM_RATE), outRs: new LinearResampler(UPSTREAM_RATE, DEVICE_RATE), outCarry: Buffer.alloc(0),
      turn: newTurn(), calls: [], seenCalls: new Set(), responseActive: false, timers: [], idle: null,
    };
    all.set(ws, s);
    const old = sessions.get(deviceId);
    sessions.set(deviceId, s);
    if (old) end(old, 'replaced', 4000);
    ws.on('pong', () => { s.alive = true; });
    ws.on('message', (data: RawData, isBinary: boolean) => {
      s.alive = true;
      if (isBinary) return onAudio(s, Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer));
      let msg: { type?: unknown };
      try { msg = JSON.parse(data.toString()); } catch { return send(s, { type: 'error', message: 'Invalid JSON' }); }
      if (msg?.type === 'start') return void start(s);
      if (msg?.type === 'stop') return end(s, 'stopped');
      send(s, { type: 'error', message: 'Unknown message type' });
    });
    ws.on('close', () => {
      all.delete(ws);
      end(s, 'device_closed');
      if (sessions.get(deviceId) === s) sessions.delete(deviceId);
    });
    ws.on('error', () => {});
    if (missingKey) {
      send(s, { type: 'error', message: `Voice assistant not configured (${missingKey} unset)` });
      s.state = 'ended';
      ws.close(1011, 'not configured');
    }
  });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? '', 'http://x').pathname !== LIVE_PATH) return; // not ours
    socket.on('error', () => {});
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!m) return reject(socket, 401, 'Unauthorized');
    q('SELECT device_id FROM device_tokens WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(m[1].trim())]).then(
      ({ rows }) => {
        if (!rows[0]) return reject(socket, 401, 'Unauthorized');
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, rows[0].device_id));
      },
      (e) => { console.error('[live] upgrade', e); reject(socket, 500, 'Internal Server Error'); },
    );
  };
  server.on('upgrade', onUpgrade);

  // Keepalive: ping every 25 s, drop devices that did not answer the previous ping.
  const ping = setInterval(() => {
    for (const [ws, s] of all) {
      if (!s.alive) { ws.terminate(); continue; }
      s.alive = false;
      ws.ping();
    }
  }, o.pingIntervalMs ?? 25_000);
  ping.unref();

  return {
    wss,
    close() {
      clearInterval(ping);
      server.off('upgrade', onUpgrade);
      for (const s of all.values()) end(s, 'server_shutdown');
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
