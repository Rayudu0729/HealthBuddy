import { WebSocket, type RawData } from 'ws';
import type { Language } from './repo';
import {
  answerTranscript, detectEmergency, SOS_REPLY,
  type AssistantContext, type FetchFn, type ToolHost, type VoiceAction, type VoiceConfig,
} from './voice';

/**
 * Sarvam AI provider for /api/v1/voice/live (cascade): Sarvam streaming STT (WebSocket, its own VAD) -> the
 * /voice/ask chat step via OpenRouter (answerTranscript: same prompt, context, MCP tools incl. spoken confirmation,
 * keyword SOS) -> Sarvam Bulbul streaming TTS (WebSocket, raw 16 kHz PCM). The device protocol is the same as
 * the OpenRouter realtime path (live.ts).
 *
 * Protocol per docs.sarvam.ai (fetched 12 Dec 2026): STT wss://api.sarvam.ai/speech-to-text/ws with query
 * model, language-code, sample_rate, input_audio_codec, vad_signals; server messages {"type":"events",
 * "data":{"signal_type":"START_SPEECH"|"END_SPEECH"}} and {"type":"data","data":{"transcript"}}. TTS
 * wss://api.sarvam.ai/text-to-speech/ws?model=&send_completion_event=true; client config/text/flush messages; server
 * {"type":"audio","data":{"audio":base64}}, {"type":"event","data":{"event_type":"final"}}, {"type":"error"}.
 * Auth header Api-Subscription-Key (query param not accepted). There is no TTS cancel message: barge-in closes the
 * socket (as the Sarvam guide advises).
 * UNVERIFIED AGAINST SARVAM (nothing here has run against the live API): the STT audio message for raw PCM
 * (encoding "audio/wav" with input_audio_codec=pcm_s16le, sample_rate as a string), the exact wire JSON of STT
 * data/events (docs give only schemas), STT error shape, and the per-language default TTS speakers.
 */
export interface SarvamConfig { apiKey: string; sttUrl: string; ttsUrl: string; sttModel: string; ttsModel: string; ttsSpeaker: string }

/** What a live provider may do with the device session (implemented by live.ts). */
export interface LiveBridge {
  /** JSON message to the device */
  send(msg: object): void;
  /** reply PCM s16le 16 kHz mono, framed for the device; final = also send the last partial frame */
  audio(pcm: Buffer, final?: boolean): void;
  /** drop reply audio not yet sent (barge-in) */
  dropAudio(): void;
  /** {"type":"action","action":"sos"} and drop any pending MCP action (caller sends it once per turn) */
  sos(): void;
  action(a: 'measure_vitals'): void;
  /** provider connected: {"type":"ready"} */
  ready(): void;
  /** activity: restart the idle timer */
  touch(): void;
  /** fatal: error + end */
  fail(message: string, reason: string): void;
  /** store the exchange (voice_exchanges + SSE) */
  log(t: { userText: string; reply: string; action: VoiceAction }): void;
}

/** A running provider session. */
export interface LiveUpstream {
  /** mic PCM s16le 16 kHz mono from the device */
  audio(pcm: Buffer): void;
  /** upstream lost: raise SOS if a weak emergency word was heard and not answered yet */
  lost(): void;
  close(): void;
}

export const LANG_CODE: Record<Language, string> = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' };
/** bulbul:v4-flash persona ids from Sarvam's voice catalog (language-tagged; unverified choice, see README). */
export const DEFAULT_SPEAKER: Record<Language, string> = { en: 'simran_en_customer', hi: 'ishita_hi_ads', te: 'kavitha_te_conversation' };
export const SARVAM_RATE = 16000;
/** ~100 ms of 16 kHz mono s16le per STT message (Sarvam's streaming guide suggests ~100 ms chunks). */
export const STT_CHUNK_BYTES = 3200;
const TTS_TEXT_MAX = 2500;
const TTS_TIMEOUT_MS = 20_000;
const MAX_BUFFERED = 1_000_000;
const ERROR_TEXT_MAX = 200;

export function sarvamSttUrl(cfg: Pick<SarvamConfig, 'sttUrl' | 'sttModel'>, lang: Language): string {
  const u = new URL(cfg.sttUrl);
  u.searchParams.set('model', cfg.sttModel);
  u.searchParams.set('language-code', LANG_CODE[lang]);
  u.searchParams.set('sample_rate', String(SARVAM_RATE));
  u.searchParams.set('input_audio_codec', 'pcm_s16le');
  u.searchParams.set('vad_signals', 'true');
  return u.href;
}

export function sarvamTtsUrl(cfg: Pick<SarvamConfig, 'ttsUrl' | 'ttsModel'>): string {
  const u = new URL(cfg.ttsUrl);
  u.searchParams.set('model', cfg.ttsModel);
  u.searchParams.set('send_completion_event', 'true');
  return u.href;
}

export function sarvamTtsConfig(cfg: Pick<SarvamConfig, 'ttsSpeaker'>, lang: Language) {
  return {
    type: 'config',
    data: { language_code: LANG_CODE[lang], speaker: cfg.ttsSpeaker || DEFAULT_SPEAKER[lang], output_audio_codec: 'linear16', speech_sample_rate: SARVAM_RATE },
  };
}

export interface SarvamDeps { cfg: SarvamConfig; voice: VoiceConfig; fetch: FetchFn; ctx: AssistantContext; host: ToolHost | null }

function parse(data: RawData): any {
  try { return JSON.parse(data.toString()); } catch { return null; }
}

function shut(ws: WebSocket) {
  ws.removeAllListeners();
  ws.on('error', () => {});
  if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
  else ws.close(1000);
}

export function startSarvam(b: LiveBridge, d: SarvamDeps): LiveUpstream {
  const lang = d.ctx.language;
  const headers = { 'Api-Subscription-Key': d.cfg.apiKey };
  let closed = false;
  let inBuf: Buffer = Buffer.alloc(0);
  // Turn state. A transcript that arrives before the previous one was answered is merged into it and the older chat
  // result is dropped (gen); actions from a dropped chat are still delivered (emergency wins).
  let gen = 0;
  let userText = '';
  let reply = '';
  let action: VoiceAction = 'none';
  let weak = false;
  let tts: WebSocket | null = null;
  let ttsTimer: NodeJS.Timeout | null = null;

  const sos = () => {
    if (action === 'sos') return;
    action = 'sos';
    b.sos();
  };

  function finishTurn() {
    b.send({ type: 'turn_done' });
    if (userText || reply) b.log({ userText, reply, action });
    userText = '';
    reply = '';
    action = 'none';
    weak = false;
  }

  function stopTts() {
    if (ttsTimer) clearTimeout(ttsTimer);
    ttsTimer = null;
    const ws = tts;
    tts = null;
    if (ws) shut(ws);
  }

  /** Barge-in: stop the reply in progress and close its turn. */
  function interrupt() {
    if (!tts) return;
    stopTts();
    b.dropAudio();
    finishTurn();
  }

  function speak(text: string) {
    reply = text;
    b.send({ type: 'transcript', role: 'assistant', text });
    const ws = new WebSocket(sarvamTtsUrl(d.cfg), { headers, maxPayload: 16 * 1024 * 1024 });
    tts = ws;
    const done = (err?: string) => {
      if (tts !== ws) return;
      stopTts();
      b.audio(Buffer.alloc(0), true);
      if (err) b.send({ type: 'error', message: err.slice(0, ERROR_TEXT_MAX) });
      finishTurn();
      b.touch();
    };
    ttsTimer = setTimeout(() => done('Voice provider timed out'), TTS_TIMEOUT_MS);
    ws.on('open', () => {
      ws.send(JSON.stringify(sarvamTtsConfig(d.cfg, lang)));
      ws.send(JSON.stringify({ type: 'text', data: { text: text.slice(0, TTS_TEXT_MAX) } }));
      ws.send(JSON.stringify({ type: 'flush' }));
    });
    ws.on('message', (data) => {
      if (tts !== ws) return;
      const ev = parse(data);
      if (ev?.type === 'audio' && typeof ev.data?.audio === 'string') {
        b.audio(Buffer.from(ev.data.audio, 'base64'));
        b.touch();
      } else if (ev?.type === 'event' && ev.data?.event_type === 'final') {
        done();
      } else if (ev?.type === 'error') {
        const msg = String(ev.data?.message ?? 'speech synthesis failed');
        console.warn(`[live/sarvam] tts error: ${msg.slice(0, ERROR_TEXT_MAX)}`);
        done(`Voice provider error: ${msg}`);
      }
    });
    ws.on('unexpected-response', (_req, res) => done(`Voice provider refused the connection (HTTP ${res.statusCode})`));
    ws.on('error', (e) => { console.warn(`[live/sarvam] tts socket: ${e.message}`); done('Voice provider connection failed'); });
    ws.on('close', () => done());
  }

  function onTranscript(text: string) {
    const t = text.trim();
    if (!t || closed) return;
    interrupt(); // new utterance while still speaking (START_SPEECH normally came first)
    b.send({ type: 'transcript', role: 'user', text: t });
    b.touch();
    userText = userText ? `${userText} ${t}` : t;
    const my = ++gen;
    // Emergency first: a strong keyword skips the chat model entirely.
    const kw = detectEmergency(userText);
    if (kw === 'strong') {
      sos();
      return speak(SOS_REPLY[lang]);
    }
    weak = kw === 'weak';
    answerTranscript(d.voice, d.fetch, d.ctx, userText, d.host).then(
      (out) => {
        if (closed) return;
        if (out.action === 'sos') sos();
        else if (out.action === 'measure_vitals' && action === 'none' && my === gen) { action = 'measure_vitals'; b.action('measure_vitals'); }
        if (my !== gen) return;
        weak = false;
        speak(out.reply);
      },
      (e) => {
        if (closed || my !== gen) return;
        console.warn(`[live/sarvam] chat failed: ${(e as Error).message}`);
        b.send({ type: 'error', message: 'Assistant unavailable, please try again' });
        finishTurn();
      },
    );
  }

  function onStt(data: RawData) {
    const ev = parse(data);
    if (!ev || closed) return;
    if (ev.type === 'events') {
      const sig = ev.data?.signal_type;
      if (sig === 'START_SPEECH') {
        b.send({ type: 'speech_started' });
        interrupt();
        b.touch();
      } else if (sig === 'END_SPEECH') {
        b.send({ type: 'speech_stopped' });
        b.touch();
      }
    } else if (ev.type === 'data') {
      if (typeof ev.data?.transcript === 'string') onTranscript(ev.data.transcript);
    } else if (ev.type === 'error') {
      const msg = String(ev.data?.message ?? ev.data?.error ?? ev.error ?? ev.message ?? 'Upstream error');
      console.warn(`[live/sarvam] stt error: ${msg.slice(0, ERROR_TEXT_MAX)}`);
      b.send({ type: 'error', message: `Voice provider error: ${msg}`.slice(0, ERROR_TEXT_MAX) });
    }
  }

  const stt = new WebSocket(sarvamSttUrl(d.cfg, lang), { headers, maxPayload: 1024 * 1024 });
  stt.on('open', () => b.ready());
  stt.on('message', onStt);
  stt.on('unexpected-response', (_req, res) => b.fail(`Voice provider refused the connection (HTTP ${res.statusCode})`, 'upstream_error'));
  stt.on('error', (e) => { console.warn(`[live/sarvam] stt socket: ${e.message}`); b.fail('Voice provider connection failed', 'upstream_error'); });
  stt.on('close', () => b.fail('Voice provider disconnected', 'upstream_closed'));

  return {
    audio(pcm: Buffer) {
      if (closed || stt.readyState !== WebSocket.OPEN || stt.bufferedAmount > MAX_BUFFERED) return; // backpressure: drop
      inBuf = inBuf.length ? Buffer.concat([inBuf, pcm]) : pcm;
      if (inBuf.length < STT_CHUNK_BYTES) return;
      stt.send(JSON.stringify({ audio: { data: inBuf.toString('base64'), sample_rate: String(SARVAM_RATE), encoding: 'audio/wav' } }));
      inBuf = Buffer.alloc(0);
    },
    lost() {
      if (weak) sos();
    },
    close() {
      if (closed) return;
      closed = true;
      stopTts();
      shut(stt);
    },
  };
}
