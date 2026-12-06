import dotenv from 'dotenv';
dotenv.config();

const e = process.env;

function parseTrustProxy(v: string | undefined): boolean | number | string {
  if (v === undefined || v === '') return 'loopback, linklocal, uniquelocal';
  if (v === 'true' || v === 'false') return v === 'true';
  return /^\d+$/.test(v) ? Number(v) : v;
}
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
  caregiverSmsTo: e.CAREGIVER_SMS_TO || '',
  voice: {
    apiKey: e.OPENROUTER_API_KEY || '',
    baseUrl: (e.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
    sttModel: e.VOICE_STT_MODEL || 'openai/whisper-1',
    chatModel: e.VOICE_CHAT_MODEL || 'openai/gpt-4o-mini',
    ttsModel: e.VOICE_TTS_MODEL || 'google/gemini-2.5-flash-tts',
    ttsVoice: e.VOICE_TTS_VOICE || 'Kore',
    /** 'wav' (rate read from the WAV header) or 'pcm' (raw s16le mono at ttsPcmRate). */
    ttsFormat: (e.VOICE_TTS_FORMAT === 'pcm' ? 'pcm' : 'wav') as 'wav' | 'pcm',
    ttsPcmRate: Number(e.VOICE_TTS_PCM_RATE || 24000),
    /** Optional ISO-639-1 STT hint, e.g. 'en'. Empty = auto-detect. */
    language: e.VOICE_LANGUAGE || '',
    /** IANA time zone used for "current time" / "measured at" in the assistant prompt. */
    timeZone: e.VOICE_TIMEZONE || 'Asia/Kolkata',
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
};
if (e.NODE_ENV === 'production' && !e.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set in production');
}
export type Config = typeof config;
