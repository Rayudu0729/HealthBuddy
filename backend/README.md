# Bindu backend (Member 1)

Reviewed 22 November 2026. [Current project status](../docs/current-status.md).

Self-hosted API for wearable events, caregiver access and HTTP SMS delivery (Node + TypeScript + Express + PostgreSQL). Device/dashboard contract: [API.md](API.md).

## Run locally

```sh
# from repo root
docker compose up -d db
cd backend
cp .env.example .env        # CAREGIVER_SMS_TO = fallback SMS number for watches without emergency contacts
npm install
npm run migrate
npm run seed                # demo caregiver + device bindu-001; prints/saves a device token
npm run dev                 # http://localhost:3000
npm run simulate -- SOS     # or FALL | FALL_CANCELLED | HEARTBEAT | STRAP_OPEN | STRAP_CLOSED, optional --count 3
```

Demo login: `demo@bindu.local` / `bindu-demo-123` (override with `SEED_CAREGIVER_EMAIL` / `SEED_CAREGIVER_PASSWORD`). `simulate` reads `backend/.device-token` (or `DEVICE_TOKEN`) and posts to `API_URL` (default `http://localhost:3000`). Re-running `seed` issues a new token and revokes the old one.

`npm run build` compiles to `dist/`, `npm start` runs it, `npm test` runs vitest (in-memory Postgres, no Docker). Without `HTTPSMS_API_KEY` the SMS worker uses a fake adapter that only logs; tests send no real SMS.

## Voice assistant and live calls

- `POST /api/v1/voice/ask` (device): 16 kHz mono 16-bit WAV in, spoken reply WAV out. Pipeline via OpenRouter (server-side key only): STT (`POST /audio/transcriptions`, base64 `input_audio`) -> chat completion (short replies for an elderly user; advises SOS on emergencies) -> TTS (`POST /audio/speech`). TTS output is converted/resampled to 16 kHz in TypeScript (`src/wav.ts`), no ffmpeg. Exchanges are stored in `voice_exchanges` and shown on the dashboard.
- `/api/v1/call/ws` (WebSocket on the same HTTP server, `ws` package): two-way 16 kHz PCM between watch and dashboard. Call state is in memory, so run one API process. Start/end are logged as `CALL_STARTED` / `CALL_ENDED`.
- `/api/v1/voice/live` (WebSocket, device): real-time hands-free assistant. The backend relays 16 kHz device audio to the OpenRouter realtime API (`VOICE_RT_MODEL`, server VAD) and back, resampling 16k <-> 24k (`src/resample.ts`). Same prompt, context and SOS rules as `/voice/ask` (`raise_sos`/`measure_vitals` function tools plus the keyword check on every user transcript); only read-only MCP tools. **Untested against the live OpenRouter realtime API**: OpenRouter documents no realtime protocol, so events beyond `session.update`/`response.output_audio.delta`/`response.done`/`error` follow the OpenAI Realtime GA schema (`src/live.ts`). PC test: `npm run voice:live -- question.wav [--out reply.wav] [--url ws://localhost:3000] [--token ...]` (prints transcripts, actions and latency).
- Replies use the per-device language (`en`/`hi`/`te`, set on the dashboard), get the latest vitals and battery as context, and return `X-Action: none|sos|measure_vitals`. SOS is decided by the chat model (structured JSON) plus a keyword fallback ("help", "bachao", "madad karo", "kapadandi", "sahayam", native script); the backend never creates the alert — the watch raises its normal SOS.
- `GET /api/v1/voice/prompt/:name` (device): fixed prompts (`sit_down`, `sos_sent`, `fall_check`, `low_battery`, `missed_call`) generated once via TTS per name+language+voice, cached in `voice_prompts`, served with an ETag.
- Multilingual TTS: OpenRouter's speech API has no language parameter; Gemini 2.5 Flash TTS detects it from the text. Hindi is a GA locale; Telugu is listed but quality/accent can be weaker — test on the device. Other TTS models (e.g. OpenAI voices) may pronounce Hindi/Telugu poorly. Whisper STT handles all three; mixed speech (Hinglish) is transcribed as spoken.
- Device contract: [API.md](API.md). Hosting (Docker, Cloudflare quick tunnel, VPS): [deploy/README.md](deploy/README.md).

| Env var | Default | Purpose |
| - | - | - |
| `OPENROUTER_API_KEY` | (empty) | Required for `/voice/ask`; empty = 503 |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | API base |
| `VOICE_STT_MODEL` | `openai/whisper-1` | Speech-to-text model |
| `VOICE_CHAT_MODEL` | `openai/gpt-4o-mini` | Reply model |
| `VOICE_TTS_MODEL` | `google/gemini-2.5-flash-tts` | Text-to-speech model |
| `VOICE_TTS_VOICE` | `Kore` | Voice id (model-specific; list: `GET https://openrouter.ai/api/v1/audio/speech/models`) |
| `VOICE_TTS_FORMAT` | `wav` | `wav` (only Gemini TTS supports it; rate read from header) or `pcm` (raw s16le mono) |
| `VOICE_TTS_PCM_RATE` | `24000` | Sample rate of `pcm` TTS output (not documented per provider; check yours) |
| `VOICE_LANGUAGE` | (empty) | Optional ISO-639-1 STT hint (leave empty when devices use different languages) |
| `VOICE_TIMEZONE` | `Asia/Kolkata` | Time zone for "current time" and reading times in the assistant prompt |
| `VOICE_RT_MODEL` | `qwen/qwen-audio-3.1-realtime-flash` | Realtime model for `/voice/live` |
| `VOICE_RT_URL` | `wss://openrouter.ai/api/alpha/realtime` | Realtime WebSocket URL (`?model=` is added) |
| `VOICE_RT_VOICE` | (empty) | Realtime voice id (empty = provider default) |
| `VOICE_RT_TRANSCRIBE_MODEL` | (empty) | Input transcription model for user transcripts and the SOS keyword check (empty = provider default; unverified) |
| `VOICE_LIVE_PROVIDER` | `openrouter` | `/voice/live` provider: `openrouter` (realtime model above), `sarvam` or `gemini` (see below) |
| `GEMINI_API_KEY` | (empty) | Google AI Studio key (server-side only, sent as `x-goog-api-key`); required when the provider is `gemini` |
| `GEMINI_LIVE_MODEL` | `models/gemini-4-live` | Gemini Live model |
| `GEMINI_LIVE_VOICE` | `Kore` | Prebuilt voice name (Bindu's female voice) |
| `GEMINI_LIVE_URL` | `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent` | Gemini Live endpoint (tests point it at a fake) |
| `SARVAM_API_KEY` | (empty) | Sarvam key (server-side only, sent as `Api-Subscription-Key`); required when the provider is `sarvam` |
| `SARVAM_STT_MODEL` | `saaras:v4` | Sarvam streaming STT model |
| `SARVAM_TTS_MODEL` | `bulbul:v4-flash` | Sarvam streaming TTS model |
| `SARVAM_TTS_SPEAKER` | (empty) | One speaker id for all languages; empty = `simran_en_customer` / `ishita_hi_ads` / `kavitha_te_conversation` (en/hi/te) |
| `SARVAM_STT_URL`, `SARVAM_TTS_URL` | `wss://api.sarvam.ai/speech-to-text/ws`, `wss://api.sarvam.ai/text-to-speech/ws` | Sarvam WebSocket endpoints (tests point them at fakes) |
| `TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Express `trust proxy` (`true`/`false`/hop count/list). Needed behind a tunnel or reverse proxy so HTTPS is detected |
| `COOKIE_SECURE` | `auto` | Session cookie `Secure` flag: `auto` = only when the request is HTTPS (via `X-Forwarded-Proto` from a trusted proxy), `true`, `false` |
| `APP_DIST` | (empty) | Path to the built dashboard (`app/dist`). Set = serve it at `/` on the same origin (production) |

For a non-Gemini TTS model set `VOICE_TTS_FORMAT=pcm` and the provider's PCM rate. Docs: [STT](https://openrouter.ai/docs/guides/overview/multimodal/stt), [TTS](https://openrouter.ai/docs/guides/overview/multimodal/tts), [Audio](https://openrouter.ai/docs/guides/overview/multimodal/audio).

### Sarvam live provider

`VOICE_LIVE_PROVIDER=sarvam` runs `/voice/live` as a streamed cascade (`src/liveSarvam.ts`), same device protocol: Sarvam streaming STT over WebSocket (16 kHz PCM, no resampling, Sarvam VAD `START_SPEECH`/`END_SPEECH` -> `speech_started`/`speech_stopped`, language `en-IN`/`hi-IN`/`te-IN` from the device) -> on each final transcript the emergency keyword check first (strong hit: action `sos`, pending MCP action dropped, fixed SOS reply, no chat call), else the `/voice/ask` chat step via OpenRouter (`VOICE_CHAT_MODEL`, same prompt, context, structured action and MCP tool loop with spoken confirmation) -> Sarvam Bulbul streaming TTS over WebSocket (`linear16`, 16 kHz) in 640-byte frames, then `turn_done`. Barge-in (speech during the reply) stops the audio and closes the TTS socket. Needs both `SARVAM_API_KEY` and `OPENROUTER_API_KEY`.

**Untested against the live Sarvam API.** Built from docs.sarvam.ai (12 Dec 2026); unverified: the STT audio message for raw PCM (`encoding: "audio/wav"` with `input_audio_codec=pcm_s16le`, `sample_rate` as a string), the exact STT `data`/`events` wire JSON (docs give schemas only) and the default speaker ids. Cost (Sarvam pay-as-you-go pricing page, Dec 2026; check current pricing): STT ₹0.49 per minute of audio streamed (the whole session is streamed, not only speech), Bulbul v4 Flash about ₹2 per 1,000 characters, plus the OpenRouter chat tokens.

### Gemini live provider

`VOICE_LIVE_PROVIDER=gemini` relays `/voice/live` to the Google AI Studio Gemini Live API (`src/liveGemini.ts`), same device protocol: 16 kHz mic audio in, 24 kHz model audio resampled to 16 kHz, input/output transcription for transcripts, the keyword SOS check and the voice log; `interrupted` -> `speech_started`. Tools: `raise_sos`, `measure_vitals` and **all** enabled MCP tools. Read-only tools run at once. An action tool is never run when the model calls it: it becomes the device's pending action and the model asks the wearer. In a later turn the model calls `confirm_action`, and the backend runs the action only if that turn's own transcript is a plain yes (same `confirmIntent` as `/voice/ask`, waits up to 1.5 s for the transcript); anything else cancels it. SOS drops the pending action and blocks tools. Needs only `GEMINI_API_KEY` (no OpenRouter key).

**Partly checked against the live Gemini API (16 Dec 2026, `models/gemini-4-live`, text input from a scratch script, not through the backend or the watch):** header auth, the setup message with sanitised MCP schemas, tool calls, the weather -> "Shall I set a reminder ...?" -> "yes" -> `confirm_action` flow, and spoken replies (24 kHz audio, about 3–4 s from tool call to end of reply). The API sends `turnComplete` right after each `toolCall`; the provider keeps the turn open until the spoken answer. Unverified: mic audio input and input transcription timing, Hindi/Telugu, barge-in, and the full watch -> backend -> Gemini relay.

## Accounts, watch pairing and sharing

Caregivers sign up (`/auth/signup`) and reset passwords by emailed link (`/auth/password/forgot` + `/reset`; single-use, 30 min, stored hashed; a reset signs out web sessions and revokes app tokens). Without `SMTP_HOST` the reset/invite mail (with its link) is only written to the server log. A watch without a Kconfig token pairs itself: `/pair/start` gives a 6-digit code (10 min) that the caregiver enters under Add watch; the watch polls `/pair/status` for its device token. The pairing caregiver is the owner: only they set emergency contacts (max 5; each alert SMS goes to every contact, else `CAREGIVER_SMS_TO`), invite caregivers by email (8-char code, 7 days) or remove the watch. Rate limits are in memory, so run one API replica. Pairing is untested on hardware. API: [API.md](API.md).

| Env var | Default | Purpose |
| - | - | - |
| `CAREGIVER_SMS_TO` | (empty) | Fallback SMS number (E.164) for watches with no emergency contacts; empty = no SMS for them |
| `SMTP_HOST` | (empty) | SMTP server for reset/invite mail; empty = links only in the server log |
| `SMTP_PORT` | `587` | SMTP port (465 = implicit TLS) |
| `SMTP_USER`, `SMTP_PASS` | (empty) | SMTP credentials (secrets) |
| `SMTP_FROM` | `Bindu <no-reply@localhost>` | From address |
| `DASHBOARD_ORIGIN` | `http://localhost:5173` | Also the base of reset and invite links |
| `PAIR_TEST_CODE` | (empty) | Testing only: fixed 6-digit pairing code (invalid values ignored, warning logged). Leave empty in production |

## MCP integrations (assistant tools)

Caregivers connect remote [MCP](https://modelcontextprotocol.io) servers per watch (dashboard → Settings → Integrations); the voice assistant can then call their tools. The backend is the MCP client (`src/mcp.ts`, `@modelcontextprotocol/sdk`, Streamable HTTP only, no stdio, no OAuth). The watch keeps using `/voice/ask` unchanged.

1. Set `MCP_SECRET_KEY` in `.env` (64 hex chars; see `.env.example`). Without it the routes return 503 `mcp_disabled`.
2. In the dashboard add the server: name, `https://…` URL, optional header (a bare token is sent as `Authorization: Bearer <token>`).
3. Press **Test / refresh** to list tools, then turn on the ones the assistant may use. Tools start **off**; tools without `readOnlyHint: true` start as "ask wearer before running".
4. Ask the watch. Read-only tools run at once; action tools are read back to the wearer, who must say "yes" (or haan / avunu / sari…) within 60 s.

Every tool run is logged as an `MCP_TOOL_CALL` event (server, tool, ok/error, duration; no arguments). API: [API.md](API.md).

**Safety:** connect only trusted servers. Tool output is untrusted third-party text; the prompt treats it as data, but a model can still be misled, so keep write-type tools on "ask wearer". Emergencies win: a spoken SOS keyword skips tools and drops any pending action. Auth headers are stored AES-256-GCM encrypted and shown masked, but a URL embedding a key (`?key=…`) is stored and shown in plain text — prefer a header. URLs must be HTTPS; addresses resolving to private, loopback, link-local or cloud-metadata ranges are refused at connect time and redirects are not followed. `MCP_ALLOW_INSECURE=1` relaxes this for local testing only. Timeouts: 10 s connect, 15 s per tool call; responses over 1 MB rejected. Pending confirmations live in memory (one API process).

| Env var | Default | Purpose |
| - | - | - |
| `MCP_SECRET_KEY` | (empty) | 32-byte key (hex or base64) encrypting MCP auth headers; empty = MCP disabled |
| `MCP_ALLOW_INSECURE` | (empty) | `1` = allow `http://` and private/localhost MCP servers (dev only) |

## Still stubbed

- Deployment files exist (`deploy/`), but nothing is deployed; backups not set up.
- Real httpSMS delivery is implemented but untested against the live gateway.
- Vitals (HR/SpO2) are stored and shown but uncalibrated demo readings; temperature and medicine log are not implemented.

## Stack

- Node.js, TypeScript, Express (device ingestion, caregiver sign-in, acknowledgement); PostgreSQL (readings, assignments, alert history, durable SMS outbox); SSE for live dashboard updates.
- httpSMS adapter: `POST https://api.httpsms.com/v1/messages/send` with server-side `x-api-key`, E.164 `from`/`to`, `content` and an event-correlated `request_id` (don't assume it guarantees idempotency without verifying). API acceptance, handset send/delivery and caregiver acknowledgement are separate states.
- Container images on the existing Kubernetes VM (Deployments, Services, HTTPS ingress, PostgreSQL with persistent storage and backups); cluster access, storage class and ingress still to be checked.

The API authenticates each device, validates payloads, deduplicates event IDs, and persists alerts and outbox jobs before the SMS worker sends. Retries must account for provider idempotency/status support so an uncertain response doesn't duplicate messages. No MQTT broker or Firebase needed for v1.

SMS route: watch → backend → httpSMS hosted API → dedicated Android gateway phone (httpSMS app, internet, active SIM/SMS allowance, kept powered; can stay with the team) → caregiver. Works with watch Wi-Fi off if LTE data and every hop are reachable; needs internet. Direct modem SMS is an optional future fallback; missed-call reply support is deferred. Obstacle feedback and gestures stay local.

Use an httpSMS free allowance for the demo (recheck quotas at setup); carrier SMS charges still apply. Track quota and gateway heartbeat; consume authenticated webhooks for status where supported. Bindu on Kubernetes does not self-host httpSMS. VM, storage, SIM/data and SMS credits may cost; free delivery is not assumed. Credentials go in Kubernetes Secrets or a secret manager, never Git, firmware or browser code.

## Responsibilities
- Store readings: heart rate, SpO2, temperature, steps, stability score, location.
- Alert service: live in-dashboard updates and HTTP SMS to configured caregivers.
- Device alert events originate in `firmware/components/alerts`; gateway delivery runs in the backend.
- Medicine log and caregiver contacts.

## Example reading format (planned, not implemented)

```json
{
  "device_id": "bindu-001",
  "ts": "2026-10-27T09:15:00+05:30",
  "hr": 72,
  "spo2": 97,
  "temp_c": 36.8,
  "stability": 0.82,
  "mode": "DAY",
  "lat": 17.0,
  "lon": 82.0
}
```

Local secrets go in a git-ignored `.env` (see `.env.example`). Caregiver passwords are bcrypt-hashed, sessions are server-side cookies, device tokens are stored only as revocable SHA-256 hashes, and every caregiver endpoint checks device ownership.

## References

- [Express](https://expressjs.com/)
- [PostgreSQL](https://www.postgresql.org/about/)
- [Kubernetes workloads](https://kubernetes.io/docs/concepts/workloads/)
- [httpSMS API](https://docs.httpsms.com/)
- [httpSMS plans](https://auth.httpsms.com/)
