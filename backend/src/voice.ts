import crypto from 'crypto';
import type { Config } from './config';
import type { Language } from './repo';
import { parseWav, resample, toMonoInt16, writeWav } from './wav';

/**
 * Voice assistant pipeline via OpenRouter: STT -> chat (structured JSON {reply, action}) -> TTS.
 * Docs: https://openrouter.ai/docs/guides/overview/multimodal/stt (POST /audio/transcriptions, JSON + base64 input_audio)
 *       https://openrouter.ai/docs/guides/features/structured-outputs (response_format json_schema)
 *       https://openrouter.ai/docs/guides/overview/multimodal/tts (POST /audio/speech, raw audio bytes back;
 *       no language field: Gemini TTS detects the language from the text)
 */
export type VoiceConfig = Config['voice'];
export type FetchFn = typeof fetch;
export type VoiceAction = 'none' | 'sos' | 'measure_vitals';

export const OUT_RATE = 16000;
export const MAX_SECONDS = 30;
export const MAX_PCM_BYTES = MAX_SECONDS * OUT_RATE * 2;
const TIMEOUT_MS = 30_000;
const STALE_VITALS_MS = 10 * 60_000;

const LANG_NAME: Record<Language, string> = {
  en: 'English',
  hi: 'Hindi, written in Devanagari script',
  te: 'Telugu, written in Telugu script',
};

export const NO_SPEECH_REPLY: Record<Language, string> = {
  en: "Sorry, I didn't catch that. Please try again.",
  hi: 'माफ़ कीजिए, मैं समझ नहीं पाई। कृपया फिर से बोलिए।',
  te: 'క్షమించండి, నాకు అర్థం కాలేదు. దయచేసి మళ్ళీ చెప్పండి.',
};

/** Spoken when SOS is triggered by the keyword fallback (the model's own reply is used when it chose sos). */
export const SOS_REPLY: Record<Language, string> = {
  en: 'I am calling for help now. Your family is being alerted. Stay calm, help is on the way.',
  hi: 'मैं अभी मदद बुला रही हूँ। आपके परिवार को सूचना दी जा रही है। घबराइए मत, मदद आ रही है।',
  te: 'నేను ఇప్పుడే సహాయం కోసం పిలుస్తున్నాను. మీ కుటుంబానికి సమాచారం ఇస్తున్నాం. కంగారు పడకండి, సహాయం వస్తోంది.',
};

/** Fixed device prompts for GET /api/v1/voice/prompt/:name. */
export const PROMPTS: Record<string, Record<Language, string>> = {
  sit_down: {
    en: 'Please sit down and rest for 30 seconds before walking.',
    hi: 'कृपया बैठ जाइए और चलने से पहले तीस सेकंड आराम कीजिए।',
    te: 'దయచేసి కూర్చోండి, నడిచే ముందు ముప్పై సెకన్లు విశ్రాంతి తీసుకోండి.',
  },
  sos_sent: {
    en: 'Help is on the way. Your family has been alerted.',
    hi: 'मदद आ रही है। आपके परिवार को सूचना दे दी गई है।',
    te: 'సహాయం వస్తోంది. మీ కుటుంబానికి సమాచారం అందింది.',
  },
  fall_check: {
    en: 'Did you fall? Press cancel if you are okay.',
    hi: 'क्या आप गिर गए? अगर आप ठीक हैं तो कैंसल बटन दबाइए।',
    te: 'మీరు పడిపోయారా? మీరు బాగుంటే క్యాన్సల్ బటన్ నొక్కండి.',
  },
  low_battery: {
    en: 'Your watch battery is low. Please charge it soon.',
    hi: 'घड़ी की बैटरी कम है। कृपया इसे जल्दी चार्ज कीजिए।',
    te: 'వాచ్ బ్యాటరీ తక్కువగా ఉంది. దయచేసి త్వరగా ఛార్జ్ చేయండి.',
  },
};

export interface AssistantContext {
  language: Language;
  vitals: { hr: number; spo2: number; measured_at: string } | null;
  battery: number | null;
  battery_at: string | null;
  now?: Date;
}

export class ProviderError extends Error {
  transcript: string | null = null;
  reply: string | null = null;
  action: VoiceAction = 'none';
  constructor(public stage: 'stt' | 'chat' | 'tts', message: string) { super(message); }
}

async function call(cfg: VoiceConfig, f: FetchFn, stage: ProviderError['stage'], path: string, body: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await f(`${cfg.baseUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Bindu' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new ProviderError(stage, `${stage} request failed: ${(e as Error).message ?? e}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ProviderError(stage, `${stage} failed: HTTP ${res.status} ${text.slice(0, 300)}`.trim());
  }
  return res;
}

/** Strip markdown-ish symbols so the TTS does not read them out. */
export function plainSpeech(s: string): string {
  return s.replace(/[*_#`>~|]/g, '').replace(/\[(.*?)\]\(.*?\)/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Provider audio (WAV, or raw s16le mono PCM at cfg.ttsPcmRate) -> 16 kHz mono 16-bit WAV. */
export function toDeviceWav(audio: Buffer, cfg: Pick<VoiceConfig, 'ttsPcmRate'>): Buffer {
  const isWav = audio.length >= 12 && audio.toString('ascii', 0, 4) === 'RIFF';
  const pcm = isWav ? parseWav(audio) : { sampleRate: cfg.ttsPcmRate, channels: 1, bitsPerSample: 16, data: audio };
  return writeWav(resample(toMonoInt16(pcm), pcm.sampleRate, OUT_RATE), OUT_RATE);
}

// ---- emergency keyword fallback ----
// Strong: always SOS. Weak ("help", "madad", "sahayam"): SOS only when the utterance is basically just the call for
// help (e.g. "help me", "madad karo") or when the chat model gave no usable structured answer.
const STRONG_LATIN = /\b(bachao|bachaao|bachaa?o+|bacha lo|kapadandi|kaapadandi|kapadu|kaapadu|rakshinchandi|emergency|ambulance|save me|sos)\b/;
const STRONG_NATIVE = ['बचाओ', 'बचा लो', 'बचाइए', 'कोई बचाओ', 'కాపాడండి', 'కాపాడు', 'రక్షించండి', 'ఎమర్జెన్సీ', 'इमरजेंसी'];
const WEAK_LATIN = /\b(help|madad|madat|sahayam|sahaayam|sahayata|saayam)\b/;
const WEAK_NATIVE = ['मदद', 'सहायता', 'సహాయం', 'సాయం', 'సహాయము'];
const FILLER = new Set(['me', 'please', 'pls', 'karo', 'kariye', 'kijiye', 'chahiye', 'cheyandi', 'kavali', 'kaavali', 'koi', 'hai', 'someone', 'i', 'need', 'a', 'oh', 'god',
  'करो', 'कीजिए', 'चाहिए', 'कोई', 'है', 'చేయండి', 'కావాలి', 'కావాలండి']);

export function detectEmergency(transcript: string): 'strong' | 'weak' | null {
  const t = transcript.toLowerCase().replace(/[.,!?;:'"()।॥-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (STRONG_LATIN.test(t) || STRONG_NATIVE.some((k) => t.includes(k))) return 'strong';
  if (!(WEAK_LATIN.test(t) || WEAK_NATIVE.some((k) => t.includes(k)))) return null;
  const rest = t.split(' ').filter((w) => !WEAK_LATIN.test(w) && !WEAK_NATIVE.some((k) => w.includes(k)) && !FILLER.has(w));
  return rest.length === 0 ? 'strong' : 'weak';
}

// ---- system prompt ----
function ago(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `about ${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function buildSystemPrompt(ctx: AssistantContext, timeZone = 'Asia/Kolkata'): string {
  const now = ctx.now ?? new Date();
  const fmt = (d: Date) => {
    try { return d.toLocaleString('en-IN', { timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }); }
    catch { return d.toISOString(); }
  };
  const lines = [
    'You are Bindu, a friendly voice assistant on a wrist watch worn by an elderly person.',
    `Always reply in ${LANG_NAME[ctx.language]}, whatever language the user speaks.`,
    'Reply in 1 to 3 short, simple sentences. The reply is spoken aloud: plain words only, no markdown, lists, emojis, symbols or digits-heavy text.',
    'Be warm, patient and clear. Never give a medical diagnosis.',
    'Answer as JSON {"reply": string, "action": "none" | "sos" | "measure_vitals"}.',
    'Use action "sos" when the user asks for help in an emergency, says they fell, are hurt, have chest pain, cannot breathe or feel very unwell, or calls for help in any language (for example "help", "bachao", "madad karo", "kapadandi", "sahayam"). The watch then alerts their family automatically, so the reply must say that help is being called and their family is being alerted, and ask them to stay calm.',
    'Use action "measure_vitals" when the user asks to measure or check their heart rate, pulse or oxygen now. The reply then asks them to keep the arm still for about 30 seconds while the watch measures, and to ask again afterwards.',
    'Otherwise use action "none".',
    `Current local time: ${fmt(now)}.`,
  ];
  const v = ctx.vitals;
  if (v) {
    const age = now.getTime() - new Date(v.measured_at).getTime();
    let s = `Latest watch reading: heart rate ${v.hr} beats per minute, blood oxygen (SpO2) ${v.spo2} percent, measured ${ago(age)}`;
    s += age > STALE_VITALS_MS
      ? ` (at ${fmt(new Date(v.measured_at))}). This is older than 10 minutes: when you mention it, say when it was measured and offer a fresh measurement.`
      : '.';
    s += ' These are uncalibrated demo sensor readings: mention they are approximate; if they look worrying (heart rate under 50 or over 120, SpO2 under 92) suggest resting and telling the family.';
    lines.push(s);
  } else {
    lines.push('No heart rate or SpO2 reading is available yet. If asked, offer to measure now (action "measure_vitals").');
  }
  lines.push(ctx.battery == null
    ? 'Watch battery level: unknown.'
    : `Watch battery: ${ctx.battery} percent${ctx.battery_at ? ` (reported ${ago(now.getTime() - new Date(ctx.battery_at).getTime())})` : ''}.${ctx.battery < 15 ? ' The battery is low: remind them to charge the watch.' : ''}`);
  return lines.join('\n');
}

const REPLY_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'assistant_reply',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        reply: { type: 'string', description: 'Short spoken reply in the required language' },
        action: { type: 'string', enum: ['none', 'sos', 'measure_vitals'] },
      },
      required: ['reply', 'action'],
      additionalProperties: false,
    },
  },
};

/** Parse the model's content as {reply, action}; null when it is not valid structured output. */
export function parseStructured(content: string): { reply: string; action: VoiceAction } | null {
  const m = /\{[\s\S]*\}/.exec(content.replace(/^```(?:json)?|```$/gm, ''));
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    if (typeof o?.reply !== 'string' || !o.reply.trim()) return null;
    const action: VoiceAction = o.action === 'sos' || o.action === 'measure_vitals' ? o.action : 'none';
    return { reply: o.reply, action };
  } catch {
    return null;
  }
}

/** TTS -> 16 kHz mono 16-bit WAV. */
export async function synthesize(text: string, cfg: VoiceConfig, f: FetchFn = fetch): Promise<Buffer> {
  const res = await call(cfg, f, 'tts', '/audio/speech', {
    model: cfg.ttsModel, input: text, voice: cfg.ttsVoice, response_format: cfg.ttsFormat,
  });
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length < 2) throw new ProviderError('tts', 'tts failed: empty audio');
  try { return toDeviceWav(raw, cfg); } catch (e) { throw new ProviderError('tts', `tts failed: ${(e as Error).message}`); }
}

export async function runVoicePipeline(wav: Buffer, cfg: VoiceConfig, f: FetchFn, ctx: AssistantContext) {
  const lang = ctx.language;
  // 1. STT
  const sttBody: Record<string, unknown> = { model: cfg.sttModel, input_audio: { data: wav.toString('base64'), format: 'wav' } };
  if (cfg.language) sttBody.language = cfg.language;
  const stt = (await (await call(cfg, f, 'stt', '/audio/transcriptions', sttBody)).json().catch(() => null)) as { text?: unknown } | null;
  if (!stt || typeof stt.text !== 'string') throw new ProviderError('stt', 'stt failed: no text in response');
  const transcript = stt.text.trim();

  // 2. Chat (skipped when nothing was heard) + keyword fallback for SOS
  let reply = NO_SPEECH_REPLY[lang];
  let action: VoiceAction = 'none';
  if (transcript) {
    const kw = detectEmergency(transcript);
    let structured: { reply: string; action: VoiceAction } | null = null;
    let freeText: string | null = null;
    try {
      const chat = (await (await call(cfg, f, 'chat', '/chat/completions', {
        model: cfg.chatModel,
        max_tokens: 300,
        response_format: REPLY_SCHEMA,
        messages: [{ role: 'system', content: buildSystemPrompt(ctx, cfg.timeZone) }, { role: 'user', content: transcript }],
      })).json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[] } | null;
      const content = chat?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new ProviderError('chat', 'chat failed: empty reply');
      structured = parseStructured(content);
      if (!structured) freeText = content;
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      // An emergency must still get through when the chat model is down.
      if (!kw) { e.transcript = transcript; throw e; }
      console.warn('[voice] chat failed, using keyword SOS fallback:', e.message);
    }
    if (kw === 'strong' || (!structured && kw === 'weak')) action = 'sos';
    else if (structured) action = structured.action;
    if (action === 'sos' && structured?.action !== 'sos') reply = SOS_REPLY[lang];
    else reply = plainSpeech(structured?.reply ?? freeText ?? '') || NO_SPEECH_REPLY[lang];
  }

  // 3. TTS
  try {
    const audio = await synthesize(reply, cfg, f);
    return { transcript, reply, action, audio };
  } catch (e) {
    if (e instanceof ProviderError) { e.transcript = transcript; e.reply = reply; e.action = action; }
    throw e;
  }
}

/** Strong ETag for a fixed prompt: changes when text, language, model or voice change. */
export function promptEtag(name: string, lang: Language, cfg: Pick<VoiceConfig, 'ttsModel' | 'ttsVoice'>): string {
  const h = crypto.createHash('sha256').update([name, lang, PROMPTS[name][lang], cfg.ttsModel, cfg.ttsVoice].join('|')).digest('hex');
  return `"${h.slice(0, 32)}"`;
}
