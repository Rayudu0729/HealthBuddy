import dotenv from 'dotenv';
dotenv.config();

const e = process.env;

function parseTrustProxy(v: string | undefined): boolean | number | string {
  if (v === undefined || v === '') return 'loopback, linklocal, uniquelocal';
  if (v === 'true' || v === 'false') return v === 'true';
  return /^\d+$/.test(v) ? Number(v) : v;
}
/** /voice/ask, spoken prompts and the pairing code: 'openrouter' (default) or 'gemini' (GEMINI_API_KEY, GEMINI_* models). */
const voiceProvider = (e.VOICE_PROVIDER === 'gemini' ? 'gemini' : 'openrouter') as 'openrouter' | 'gemini';
const geminiVoice = voiceProvider === 'gemini';
export const config = {
  port: Number(e.PORT || 3000),
  databaseUrl: e.DATABASE_URL || 'postgres://bindu:bindu@localhost:5432/bindu',
  sessionSecret: e.SESSION_SECRET || 'dev-only-insecure-secret',
  dashboardOrigin: e.DASHBOARD_ORIGIN || 'http://localhost:5173',
  /** Capacitor app webview origins (Android https://localhost, iOS capacitor://localhost): CORS without cookies, bearer token auth. */
  nativeOrigins: (e.NATIVE_ORIGINS ?? 'capacitor://localhost,https://localhost').split(',').map((s) => s.trim()).filter(Boolean),
  /** Firebase service-account JSON for FCM pushes; empty = push disabled. Never commit the file. */
  firebaseServiceAccountFile: e.FIREBASE_SERVICE_ACCOUNT_FILE || '',
  httpsmsApiKey: e.HTTPSMS_API_KEY || '',
  httpsmsFrom: e.HTTPSMS_FROM || '',
  /** Fallback SMS number for a watch's alerts when it has no emergency contacts ('' = none). */
  caregiverSmsTo: e.CAREGIVER_SMS_TO || '',
  /** Testing only: fixed 6-digit code returned by /pair/start (invalid values ignored). Leave empty in production. */
  pairTestCode: e.PAIR_TEST_CODE || '',
  /** Requests per minute per client IP on the whole API (429 above it); 0 = off. */
  rateLimitPerMin: Number(e.RATE_LIMIT_PER_MIN ?? 300),
  /** Outgoing mail (password reset, invites). Empty host = links are only written to the server log. */
  smtp: {
    host: e.SMTP_HOST || '',
    port: Number(e.SMTP_PORT || 587),
    user: e.SMTP_USER || '',
    pass: e.SMTP_PASS || '',
    from: e.SMTP_FROM || 'Bindu <no-reply@localhost>',
  },
  /** OpenRouter key (realtime /voice/live provider, and /voice/ask when VOICE_PROVIDER=openrouter). */
  openrouterApiKey: e.OPENROUTER_API_KEY || '',
  voice: {
    provider: voiceProvider,
    apiKey: (geminiVoice ? e.GEMINI_API_KEY : e.OPENROUTER_API_KEY) || '',
    /** gemini: the OpenAI-compatible base (chat); STT and TTS use the native API one level up. */
    baseUrl: (geminiVoice
      ? e.GEMINI_API_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai'
      : e.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
    sttModel: (geminiVoice ? e.GEMINI_STT_MODEL || 'gemini-3.5-flash-lite' : e.VOICE_STT_MODEL || 'openai/whisper-1'),
    chatModel: (geminiVoice ? e.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite' : e.VOICE_CHAT_MODEL || 'openai/gpt-4o-mini'),
    ttsModel: (geminiVoice ? e.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts' : e.VOICE_TTS_MODEL || 'google/gemini-2.5-flash-tts'),
    ttsVoice: e.VOICE_TTS_VOICE || 'Kore',
    /** 'wav' (rate read from the WAV header) or 'pcm' (raw s16le mono at ttsPcmRate). */
    ttsFormat: (e.VOICE_TTS_FORMAT === 'pcm' ? 'pcm' : 'wav') as 'wav' | 'pcm',
    ttsPcmRate: Number(e.VOICE_TTS_PCM_RATE || 24000),
    /** Optional ISO-639-1 STT hint, e.g. 'en'. Empty = auto-detect. */
    language: e.VOICE_LANGUAGE || '',
    /** IANA time zone used for "current time" / "measured at" in the assistant prompt. */
    timeZone: e.VOICE_TIMEZONE || 'Asia/Kolkata',
  },
  /** Live voice assistant (/api/v1/voice/live): OpenRouter realtime WebSocket (alpha). Uses voice.apiKey. */
  voiceLive: {
    model: e.VOICE_RT_MODEL || 'qwen/qwen-audio-3.1-realtime-flash',
    url: e.VOICE_RT_URL || 'wss://openrouter.ai/api/alpha/realtime',
    /** Optional voice name for the realtime model; empty = model default. */
    voice: e.VOICE_RT_VOICE || '',
    /** Optional input transcription model; empty = provider default. User transcripts drive the SOS keyword fallback. */
    transcribeModel: e.VOICE_RT_TRANSCRIBE_MODEL || '',
  },
  /** /voice/live provider: 'openrouter' (realtime model above), 'sarvam' (Sarvam STT -> OpenRouter chat -> Sarvam TTS) or 'gemini' (Google AI Studio Live API). */
  voiceLiveProvider: (e.VOICE_LIVE_PROVIDER === 'sarvam' || e.VOICE_LIVE_PROVIDER === 'gemini' ? e.VOICE_LIVE_PROVIDER : 'openrouter') as 'openrouter' | 'sarvam' | 'gemini',
  /** Google AI Studio Gemini Live API (liveGemini.ts). Key is server-side only; empty = gemini live sessions refused. */
  gemini: {
    apiKey: e.GEMINI_API_KEY || '',
    url: e.GEMINI_LIVE_URL || 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    model: e.GEMINI_LIVE_MODEL || 'models/gemini-4-live',
    /** Prebuilt voice name; Kore = Bindu's female voice (same as VOICE_TTS_VOICE). */
    voice: e.GEMINI_LIVE_VOICE || 'Kore',
  },
  /** Sarvam AI (docs.sarvam.ai). Key is server-side only; empty = sarvam live sessions refused. */
  sarvam: {
    apiKey: e.SARVAM_API_KEY || '',
    sttUrl: e.SARVAM_STT_URL || 'wss://api.sarvam.ai/speech-to-text/ws',
    ttsUrl: e.SARVAM_TTS_URL || 'wss://api.sarvam.ai/text-to-speech/ws',
    sttModel: e.SARVAM_STT_MODEL || 'saaras:v4',
    ttsModel: e.SARVAM_TTS_MODEL || 'bulbul:v4-flash',
    /** One speaker id for every language; empty = per-language default (see liveSarvam.ts). */
    ttsSpeaker: e.SARVAM_TTS_SPEAKER || '',
  },
  mcp: {
    /** 32-byte AES-256-GCM key for MCP server auth headers (64 hex chars or base64). Empty = MCP integrations disabled. */
    secretKey: e.MCP_SECRET_KEY || '',
    /** Dev only: allow http:// to localhost / private addresses and skip the SSRF address guard. */
    allowInsecure: e.MCP_ALLOW_INSECURE === '1' || e.MCP_ALLOW_INSECURE === 'true',
  },
  /** Express 'trust proxy' (X-Forwarded-Proto/For from Cloudflare tunnel, nginx, Docker). */
  trustProxy: parseTrustProxy(e.TRUST_PROXY),
  /** Session cookie Secure flag: 'auto' = only when the request came in over HTTPS (needs trustProxy behind a proxy). */
  cookieSecure: (e.COOKIE_SECURE === 'true' ? true : e.COOKIE_SECURE === 'false' ? false : 'auto') as boolean | 'auto',
  /** Built dashboard (app/dist) served at / when set; same origin, so cookies and the call WebSocket just work. */
  appDist: e.APP_DIST || '',
  /** Browser Google Maps key served to the dashboard at runtime (GET /config.js); overrides the app's build-time key. */
  mapsApiKey: (e.GOOGLE_MAPS_API_KEY || '').trim(),
};
if (e.NODE_ENV === 'production' && !e.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set in production');
}
export type Config = typeof config;
