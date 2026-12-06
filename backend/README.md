# Bindu backend (Member 1)

Reviewed 22 November 2026. [Current project status](../docs/current-status.md).

Self-hosted API for wearable events, caregiver access and HTTP SMS delivery (Node + TypeScript + Express + PostgreSQL). The device/dashboard contract is in [API.md](API.md).

## Run locally

```sh
# from repo root
docker compose up -d db
cd backend
cp .env.example .env        # set CAREGIVER_SMS_TO to queue SMS; empty = no SMS
npm install
npm run migrate
npm run seed                # demo caregiver + device bindu-001; prints/saves a device token
npm run dev                 # http://localhost:3000
npm run simulate -- SOS     # or FALL | FALL_CANCELLED | HEARTBEAT | STRAP_OPEN | STRAP_CLOSED, optional --count 3
```

Demo login: `demo@bindu.local` / `bindu-demo-123` (override with `SEED_CAREGIVER_EMAIL` / `SEED_CAREGIVER_PASSWORD`). `simulate` reads `backend/.device-token` (or `DEVICE_TOKEN`) and posts to `API_URL` (default `http://localhost:3000`). Re-running `seed` issues a new token and revokes the old one.

`npm run build` compiles to `dist/`, `npm start` runs it, `npm test` runs vitest (in-memory Postgres, no Docker needed). Without `HTTPSMS_API_KEY` the SMS worker uses a fake adapter that only logs.

## Voice assistant and live calls

- `POST /api/v1/voice/ask` (device): 16 kHz mono 16-bit WAV in, spoken reply WAV (same format) out. Pipeline via OpenRouter, server-side key only: speech-to-text (`POST /audio/transcriptions`, base64 `input_audio`) -> chat completion (short replies for an elderly user; advises SOS on emergencies) -> text-to-speech (`POST /audio/speech`). TTS output is converted/resampled to 16 kHz in TypeScript (`src/wav.ts`), no ffmpeg. Each exchange is stored in `voice_exchanges` and shown on the dashboard.
- `/api/v1/call/ws` (WebSocket on the same HTTP server, `ws` package): two-way 16 kHz PCM between watch and dashboard. Call state is in memory, so run one API process. Call start/end are logged as `CALL_STARTED` / `CALL_ENDED` events.
- Assistant extras: replies in the per-device language (`en`/`hi`/`te`, set on the dashboard), gets the latest vitals and battery as context, and returns `X-Action: none|sos|measure_vitals`. SOS is decided by the chat model (structured JSON output) plus a keyword fallback ("help", "bachao", "madad karo", "kapadandi", "sahayam", native script); the backend never creates the alert — the watch raises its normal SOS.
- `GET /api/v1/voice/prompt/:name` (device): fixed prompts (`sit_down`, `sos_sent`, `fall_check`, `low_battery`, `missed_call`) generated once via TTS per name+language+voice, cached in the `voice_prompts` table, served with an ETag.
- Multilingual TTS limits: OpenRouter's speech API has no language parameter; Gemini 2.5 Flash TTS detects the language from the text. Hindi is a GA locale; Telugu is listed but quality/accent can be weaker — test on the device before relying on it. Other TTS models (e.g. OpenAI voices) may pronounce Hindi/Telugu text poorly. Whisper STT handles all three; mixed-language speech (Hinglish) is transcribed as spoken.
- Exact device contract: [API.md](API.md).
- Hosting (Docker, Cloudflare quick tunnel, VPS): [deploy/README.md](deploy/README.md).

| Env var | Default | Purpose |
| - | - | - |
| `OPENROUTER_API_KEY` | (empty) | Required for `/voice/ask`; empty = 503 |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | API base |
| `VOICE_STT_MODEL` | `openai/whisper-1` | Speech-to-text model |
| `VOICE_CHAT_MODEL` | `openai/gpt-4o-mini` | Reply model |
| `VOICE_TTS_MODEL` | `google/gemini-2.5-flash-tts` | Text-to-speech model |
| `VOICE_TTS_VOICE` | `Kore` | Voice id (model-specific; list: `GET https://openrouter.ai/api/v1/audio/speech/models`) |
| `VOICE_TTS_FORMAT` | `wav` | `wav` (only Gemini TTS supports it; rate read from header) or `pcm` (raw s16le mono) |
| `VOICE_TTS_PCM_RATE` | `24000` | Sample rate of `pcm` TTS output (OpenRouter does not document it per provider; check yours) |
| `VOICE_LANGUAGE` | (empty) | Optional ISO-639-1 STT hint (leave empty when devices use different languages) |
| `VOICE_TIMEZONE` | `Asia/Kolkata` | Time zone for "current time" and reading times in the assistant prompt |
| `TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Express `trust proxy` (`true`/`false`/hop count/list). Needed behind a tunnel or reverse proxy so HTTPS is detected |
| `COOKIE_SECURE` | `auto` | Session cookie `Secure` flag: `auto` = only when the request is HTTPS (via `X-Forwarded-Proto` from a trusted proxy), `true`, `false` |
| `APP_DIST` | (empty) | Path to the built dashboard (`app/dist`). Set = serve it at `/` on the same origin (production) |

To use a non-Gemini TTS model set `VOICE_TTS_FORMAT=pcm` and the provider's PCM rate. Docs used: [STT](https://openrouter.ai/docs/guides/overview/multimodal/stt), [TTS](https://openrouter.ai/docs/guides/overview/multimodal/tts), [Audio](https://openrouter.ai/docs/guides/overview/multimodal/audio).

## MCP integrations (assistant tools)

Caregivers can connect remote [MCP](https://modelcontextprotocol.io) servers per watch (dashboard → Settings → Integrations); the voice assistant can then call their tools. The backend is the MCP client (`src/mcp.ts`, `@modelcontextprotocol/sdk`, Streamable HTTP only, no stdio, no OAuth). The watch keeps using `/voice/ask` unchanged.

1. Set `MCP_SECRET_KEY` in `.env` (64 hex chars; see `.env.example`). Without it the routes return 503 `mcp_disabled`.
2. In the dashboard add the server: name, `https://…` URL, optional header (a bare token is sent as `Authorization: Bearer <token>`).
3. Press **Test / refresh** to list the tools, then turn on the ones the assistant may use. Tools start **off**; tools without `readOnlyHint: true` start as "ask wearer before running".
4. Ask the watch. Read-only tools run at once; action tools are read back to the wearer, who must say "yes" (or haan / avunu / sari…) within 60 s.

Every tool run is logged as an `MCP_TOOL_CALL` event (server, tool, ok/error, duration; no arguments). API: [API.md](API.md).

**Safety:** only connect servers you trust. Tool output is untrusted text from a third party; the prompt treats it as data, but a model can still be misled, so keep write-type tools on "ask wearer". Emergencies always win: a spoken SOS keyword skips tools and drops any pending action. Auth headers are stored AES-256-GCM encrypted and only shown masked, but a URL that embeds a key (`?key=…`) is stored and shown in plain text — prefer a header. URLs must be HTTPS; addresses that resolve to private, loopback, link-local or cloud-metadata ranges are refused at connect time and redirects are not followed. `MCP_ALLOW_INSECURE=1` relaxes this for local testing only. Timeouts: 10 s connect, 15 s per tool call; responses over 1 MB are rejected. Pending confirmations live in memory (one API process).

| Env var | Default | Purpose |
| - | - | - |
| `MCP_SECRET_KEY` | (empty) | 32-byte key (hex or base64) encrypting MCP auth headers; empty = MCP disabled |
| `MCP_ALLOW_INSECURE` | (empty) | `1` = allow `http://` and private/localhost MCP servers (dev only) |

## Still stubbed

- Deployment files exist (`deploy/`), but nothing is deployed; backups are not set up.
- Real httpSMS delivery is implemented but untested against the live gateway.
- Vitals (HR/SpO2) are stored and shown but uncalibrated demo readings; location, temperature and medicine log are not implemented.

## Selected stack

- Node.js, TypeScript and Express: HTTPS API for device ingestion, caregiver sign-in and alert acknowledgement.
- PostgreSQL: readings, device/caregiver assignments, alert history and a durable SMS outbox.
- Server-Sent Events (SSE): live dashboard updates; caregiver actions use authenticated API requests.
- httpSMS gateway adapter: authenticated `POST https://api.httpsms.com/v1/messages/send`, using server-side `x-api-key`, E.164 `from`/`to` numbers, message `content` and an event-correlated `request_id`. Keep gateway credentials server-side; API acceptance, handset send/delivery and caregiver acknowledgement are separate states. Do not assume `request_id` guarantees idempotency without verifying provider behaviour.
- Container images deployed to the user's existing Kubernetes VM: frontend/API Deployments, Services and HTTPS ingress; PostgreSQL with persistent storage and backups. Cluster access, storage class and ingress configuration remain to be checked before deployment.

The planned wearable will send telemetry/events over HTTPS through Wi-Fi or LTE data. The API authenticates each device, validates payloads and deduplicates event IDs. It persists accepted alerts and outbox jobs before an SMS worker attempts delivery through the HTTP gateway. Retries must account for provider idempotency/status support so an uncertain response does not blindly create duplicate messages. No MQTT broker or Firebase service is required for the first version.

The selected SMS route is watch → internet → backend → httpSMS hosted API → dedicated Android gateway phone → caregiver. The gateway phone runs the httpSMS Android app, has internet and an active SIM/SMS allowance, and remains powered and connected; it can stay with the team rather than near the wearer. It can work with watch Wi-Fi unavailable if LTE data and all delivery components are reachable; it does not work without internet. Direct modem SMS is an optional future fallback, not the selected initial delivery route. Obstacle feedback and gesture detection remain local. Missed-call reply support needs separate telephony/gateway integration and is deferred.

Use an available httpSMS free allowance for the demo; recheck current quotas and account requirements during setup. Carrier SMS allowances/charges still apply. Track quota use and gateway heartbeat, and consume authenticated/verified webhooks for status where supported. Do not infer that running Bindu on Kubernetes also self-hosts httpSMS; self-hosting that gateway is a separate integration.

Use open-source software and the existing infrastructure to avoid new managed-platform subscriptions. VM resources, storage, SIM/data and SMS gateway credits may still have costs; free SMS delivery is not assumed. Keep credentials in appropriately configured Kubernetes Secrets or an existing secret manager, not Git, firmware or browser code. Local development uses a local Node.js/PostgreSQL environment and a fake SMS adapter; no real SMS is sent by tests.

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

Local secrets belong in a git-ignored `.env` (see `.env.example`). Caregiver passwords are bcrypt-hashed, sessions are server-side cookies, device tokens are stored only as SHA-256 hashes and are revocable, and every caregiver endpoint checks device ownership.

## References

- [Express](https://expressjs.com/)
- [PostgreSQL](https://www.postgresql.org/about/)
- [Kubernetes workloads](https://kubernetes.io/docs/concepts/workloads/)
- [httpSMS API](https://docs.httpsms.com/)
- [httpSMS plans](https://auth.httpsms.com/)
