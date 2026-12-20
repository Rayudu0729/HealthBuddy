# Bindu API contract (shared by backend/ and app/)
Base: /api/v1. JSON. Caregiver auth = httpOnly sameSite=lax session cookie (web) or bearer token (native app, see "Native app"). Errors: {"error": "<message>"}; 400 validation, 401 unauthenticated, 403/404 not your device, 404 missing.
Device ids are text slugs, e.g. "bindu-001". Device status from last_seen: "online" (<2 min), "stale" (<10 min), "offline" (older, null or never).

Device ingestion:
- POST /api/v1/events  header Authorization: Bearer <device token>
  body {event_id: uuid, type: "SOS"|"FALL"|"FALL_CANCELLED"|"HEARTBEAT"|"STRAP_OPEN"|"STRAP_CLOSED"|"VITALS"|"BATTERY_LOW"|"STANDUP_WARNING"|"MISSED_CALL",
        value?: number, ts: ISO-8601, mode?: "DAY"|"NIGHT"|"ALERT"|"SAFETY", source?: "simulated",
        hr?: int 20..250, spo2?: int 50..100, battery?: int 0..100,
        lat?: number -90..90, lon?: number -180..180, fix_age_s?: int 0..86400}   (JSON integers: 72, not 72.0 or "72")
  201 new {event: Event, alert: Alert|null}; 200 duplicate (same device+event_id), same shape as the existing record; 401 missing/bad/revoked token; 400 invalid body.
  FALL_CANCELLED: store event; an open FALL alert for the device -> "cancelled" (no new SMS).
  SOS, FALL, STRAP_OPEN create an alert of the same type (state "open") and queue one SMS per emergency contact (none: CAREGIVER_SMS_TO). STRAP_OPEN SMS: "<device name>: watch strap opened / watch removed".
  STRAP_CLOSED: store event; open STRAP_OPEN alerts for the device -> "cancelled" (no SMS); response alert: null. Send STRAP_OPEN when the strap opens / watch is taken off, STRAP_CLOSED when closed / worn again.
  Server-generated types (never from the device): CALL_STARTED (value null), CALL_ENDED (value = duration s). No alert, no SMS.
     MISSED_CALL (value null, direction "incoming"|"outgoing", see Live call). A device-sent MISSED_CALL is only stored.
     MCP_TOOL_CALL (value = duration ms, detail {server, tool, ok, error, duration_ms}; never the arguments): an MCP tool run by the voice assistant (see MCP integrations). Not accepted from devices (400).
  Location (optional, any type; the watch sends it on SOS / FALL with a GPS fix < 10 min old): lat + lon in degrees (both or neither); fix_age_s = fix age at the event, only with lat/lon; else 400. Stored on the event and its alert. SOS / FALL SMS then ends with " Location: https://maps.google.com/?q=<lat>,<lon> (GPS fix <n> s old)" (6 decimals).
     Example: {"event_id":"<uuid>","type":"SOS","lat":17.385044,"lon":78.486671,"fix_age_s":12,"ts":"2026-12-06T10:00:00Z","mode":"ALERT"}
  VITALS: one HR / SpO2 measurement. Required: hr (int bpm 20..250) and spo2 (int % 50..100), else 400. Send value = hr (shown in the generic event list). ts = measurement time. Stored as event + vitals row; no alert, no SMS; SSE `vitals`. Readings are uncalibrated (demo); the dashboard labels them so.
     Example: {"event_id":"<uuid>","type":"VITALS","value":74,"hr":74,"spo2":97,"ts":"2026-12-06T10:00:00Z","mode":"DAY"}
  battery (optional, any type; send on every HEARTBEAT): int 0..100, else 400. The device's battery updates only if the event ts >= the stored battery time (late offline-queue uploads don't overwrite newer readings).
  BATTERY_LOW: value = battery % (int 0..100; also updates the device battery). Send once when crossing the low threshold (firmware choice; dashboard warns below 15 %). Stored + shown; no alert, no SMS.
  STANDUP_WARNING: stand-up guard told the user to sit (value optional, e.g. seconds standing). Stored + shown in history; no alert, no SMS.
  Example heartbeat: {"event_id":"<uuid>","type":"HEARTBEAT","battery":64,"ts":"2026-12-06T10:00:00Z","mode":"DAY"}

AI voice assistant (device):
- POST /api/v1/voice/ask  header Authorization: Bearer <device token>, Content-Type: audio/wav
  body: complete RIFF/WAVE, PCM (format 1), 16000 Hz, mono, 16-bit LE, 0.1 s .. 30 s (data chunk <= 960000 bytes; whole body <= 964096 bytes). Canonical 44-byte header recommended.
  200 Content-Type: audio/wav — the spoken reply, canonical 44-byte-header WAV, PCM 16000 Hz mono 16-bit LE (Content-Length set; typically 2–10 s, ~64–320 kB: stream or buffer).
      headers X-Transcript: <encodeURIComponent(what the user said, max 1000 chars)>, X-Reply: <encodeURIComponent(reply text)>
              X-Action: "none" | "sos" | "measure_vitals"   (always present on 200 and 502; plain ASCII)
              Content-Language: "en" | "hi" | "te"           (language the reply was spoken in = device language)
      Nothing understood: reply is "Sorry, I didn't catch that. Please try again." (device language; still 200 + audio).
  X-Action — what the watch must do AFTER playing the reply:
      "none"            nothing.
      "sos"             the user asked for help / reported an emergency (any language: "help", "bachao", "madad karo", "kapadandi", "sahayam", native script too; model decision + keyword fallback). The reply already says help is being called. The watch MUST raise its normal SOS flow itself (POST /events type SOS -> alert + SMS); the backend never creates an alert from /voice/ask. On 502 with X-Action: sos, still raise SOS (play a local cue instead of the reply).
      "measure_vitals"  the user asked for a fresh HR / SpO2 reading: run the sensor and POST a VITALS event.
  The assistant gets the device's latest vitals (with measurement age) and battery as context and replies in the device language.
  400 {"error"} bad WAV / wrong format / shorter than 0.1 s; 401 bad token; 413 {"error"} longer than 30 s or body too large;
  415 {"error"} Content-Type not audio/wav (also accepted: audio/x-wav, audio/wave, application/octet-stream);
  502 {"error":"Voice provider failed","stage":"stt"|"chat"|"tts","action":"none"|"sos"|"measure_vitals"} upstream AI failure (play a local "try again" cue; act on X-Action / action). A chat failure with an emergency keyword still returns 200 + sos.
  503 {"error"} assistant not configured (OPENROUTER_API_KEY unset, or GEMINI_API_KEY with VOICE_PROVIDER=gemini).
  Provider (VOICE_PROVIDER): "openrouter" (default) or "gemini" (Gemini generateContent for STT/TTS, its OpenAI-compatible /chat/completions for chat; GEMINI_STT_MODEL, GEMINI_CHAT_MODEL, GEMINI_TTS_MODEL). Same request and response either way.
  Round trip takes several seconds (STT + chat + TTS): HTTP timeout >= 60 s. Updates device last_seen.
  MCP tools (see MCP integrations): the device's enabled tools are offered to the model (max 32, max 3 tool rounds). Read-only tools run at once. Action tools (is_action) are not run: the reply asks the wearer and ends with "Say yes to confirm." (en/hi/te); the next /voice/ask within 60 s that is a plain yes (yes/haan/avunu/sari…) runs it, anything else cancels it. One pending action per device (in memory). A strong emergency keyword always wins: no tools, pending action dropped, normal SOS handling. Same response format; no firmware change.

Fixed device prompts (device):
- GET /api/v1/voice/prompt/:name[?lang=en|hi|te]  header Authorization: Bearer <device token>  [If-None-Match: <etag>]
  name: "sit_down" | "sos_sent" | "fall_check" | "low_battery" | "missed_call". Language = ?lang (invalid -> "en"), else the device language.
  Texts (en): sit_down "Please sit down and rest for 30 seconds before walking."; sos_sent "Help is on the way. Your family has been alerted.";
              fall_check "Did you fall? Press cancel if you are okay."; low_battery "Your watch battery is low. Please charge it soon."; missed_call "You missed a call from your family. Double tap the call button to call back."
  200 Content-Type: audio/wav, canonical 44-byte header, PCM 16000 Hz mono 16-bit LE (same as /voice/ask replies)
      headers ETag: "<32 hex>" (changes with name/lang/text/TTS model/voice), Cache-Control: private, max-age=86400, Content-Language: en|hi|te
  304 (empty body) when If-None-Match matches the current ETag -> keep playing the cached copy (store the ETag next to the file).
  404 {"error"} unknown name; 401 bad token; 503 {"error"} not generated yet and no voice key set (see /voice/ask);
  502 {"error":"Voice provider failed","stage":"tts"} generation failed (nothing cached; retry later, fall back to a beep).
  Generated by TTS on first request (a few seconds), then served from the server cache. Fetch at boot / after a language change (the device can't see language changes: re-check with If-None-Match on each boot or every few hours) and store in flash. Does not update last_seen.

Live call (watch <-> caregiver dashboard), WebSocket:
- URL: ws(s)://<host>/api/v1/call/ws  (same host/port as the REST API)
- Device: header "Authorization: Bearer <device token>" on the upgrade request. Bad/revoked token -> HTTP 401, no upgrade. Keep the socket open while online; reconnect with backoff (1 s, 2 s, 4 s … max 30 s). A newer device connection replaces an older one (old closed with code 4000). The server pings every 25 s; answer with pong (esp_websocket_client does this) or the socket is terminated after ~50 s.
- Caregiver: session cookie + ?device=<deviceId> (must own the device, else HTTP 404; no session 401; foreign Origin 403).
  Native app (Origin in NATIVE_ORIGINS): ?device=<deviceId>&access_token=<caregiver token>; the cookie is ignored (bad token 401).
- Text frames = JSON control messages (one object per frame):
    {"type":"call"}    initiate a call (either side)
    {"type":"ring"}    server -> callee: incoming call
    {"type":"accept"}  callee accepts; forwarded to the caller -> call ACTIVE
    {"type":"reject"}  callee declines while ringing; forwarded to the caller; call over
    {"type":"busy"}    callee is busy (same effect as reject; forwarded as busy). The server also replies busy to "call" when a call already exists for that device.
    {"type":"hangup"}  either side ends (ringing or active); forwarded to the other side; call over
    {"type":"error","message":"..."}  server -> client, e.g. "Device is offline", "Unknown message type", "Invalid JSON"
- Binary frames = raw PCM s16le, 16000 Hz, mono, 20 ms = 320 samples = 640 bytes; send one every 20 ms. Relayed unchanged to the other party only while ACTIVE (dropped otherwise; frames > 6400 bytes dropped). Both directions.
- One call per device. Ringing times out after 30 s -> server sends {"type":"hangup"} to both. If either socket closes during a call, the other side receives {"type":"hangup"}.
- Device flows:
    Caregiver calls watch:  device <- {"type":"ring"}; play ringtone; on answer send {"type":"accept"} (or {"type":"reject"}); then stream mic frames and play received frames; send {"type":"hangup"} to end, stop on received hangup.
    Watch calls caregiver:  device -> {"type":"call"}; play ringback; wait for {"type":"accept"} (start audio) or {"type":"reject"}/{"type":"busy"}/{"type":"hangup"} (stop). Send {"type":"hangup"} to cancel.
- Logged as events CALL_STARTED / CALL_ENDED once a call becomes active.
- Unanswered calls are logged as event MISSED_CALL (SSE `event`), direction from the watch's view:
    "incoming": caregiver's call ended while ringing by the 30 s timeout or a hangup (caregiver gave up / watch local timeout). No alert, no SMS. (The watch's own "busy"/"reject" is not a missed call.)
    "outgoing": wearer's call ended while ringing by the 30 s timeout or a caregiver "reject"/"busy" (not when the wearer cancels). Also opens an alert type MISSED_CALL (state "open") and queues the SMS "Bindu (<device name>) tried to call you" + ". Last known location: <maps link> (<ISO time>)" when any event had a location.

Live voice assistant (device), WebSocket — hands-free real-time conversation. Three server-side providers behind the same protocol (VOICE_LIVE_PROVIDER): "openrouter" (default; realtime model, UNTESTED against the live OpenRouter realtime API, built on the OpenAI Realtime GA schema), "sarvam" (Sarvam STT -> /voice/ask chat -> Sarvam TTS; UNTESTED against the live Sarvam API) or "gemini" (Google AI Studio Gemini Live API; UNTESTED against the live Gemini API). The watch does not need to know which one runs. POST /voice/ask stays the fallback.
- URL: ws(s)://<host>/api/v1/voice/live  (same host/port as the REST API)
- Auth: header "Authorization: Bearer <device token>" on the upgrade. Bad/revoked token -> HTTP 401, no upgrade. One session per device: a newer connection replaces the older (old gets {"type":"end","reason":"replaced"}, closed with code 4000). Server pings every 25 s (answer with pong).
- If OPENROUTER_API_KEY is unset (or, for provider sarvam, SARVAM_API_KEY; for provider gemini only GEMINI_API_KEY counts): {"type":"error","message":"Voice assistant not configured ..."} then close 1011.
- Device -> server:
    {"type":"start"}   open the session; wait for {"type":"ready"} before streaming (audio before ready is dropped)
    binary             mic PCM s16le, 16000 Hz, mono, 20 ms = 640 bytes per frame, one every 20 ms (frames > 6400 bytes dropped). Stream continuously; the server-side VAD finds turns.
    {"type":"stop"}    end the session -> {"type":"end","reason":"stopped"}, socket closed 1000
- Server -> device:
    {"type":"ready","provider":"openrouter"|"sarvam"|"gemini"}   session open, start streaming (provider is informational; ignore it)
    {"type":"speech_started"} / {"type":"speech_stopped"}   VAD; on speech_started stop playing any reply (barge-in)
    binary                                         reply PCM s16le 16000 Hz mono, frames <= 640 bytes; play as received
    {"type":"transcript","role":"user"|"assistant","text":"..."}
    {"type":"turn_done"}                           the reply for this turn is complete
    {"type":"action","action":"sos"|"measure_vitals"}   same meaning as X-Action of /voice/ask: the watch raises its normal SOS / starts a measurement. The backend never creates the alert.
    {"type":"error","message":"..."}               non-fatal unless followed by end
    {"type":"end","reason":"stopped"|"idle"|"max_duration"|"replaced"|"upstream_error"|"upstream_closed"|"upstream_timeout"|"internal_error"|"server_shutdown"}   then the socket closes
- Limits: ends after 20 s with no user speech ("idle"), 3 min max per session ("max_duration"); the provider must answer within 10 s ("upstream_timeout"). One session per socket: reconnect for the next one.
- Safety: emergency wins. The model can call raise_sos / measure_vitals; independently every user transcript runs the /voice/ask keyword check: a strong keyword ("bachao", "madad karo", ...) sends action sos at once; a weak one ("help") sends sos if the provider fails before answering. At most one sos per turn.
- Same context as /voice/ask (device language en/hi/te, latest vitals with age, battery). Each completed turn is stored as a voice exchange (SSE `voice`). MCP: provider openrouter offers only read-only tools (action tools need /voice/ask's spoken confirmation); provider sarvam runs the /voice/ask chat step, so it offers all enabled tools with the same spoken "yes" confirmation; provider gemini offers all enabled tools plus confirm_action: an action tool call is not run but stored as the pending action (the model asks), and confirm_action runs it only when a later turn's user transcript is a plain yes (anything else cancels it). Calls are logged as MCP_TOOL_CALL. Sarvam: a final user transcript that arrives before the previous one was answered is merged into it (one reply).

Caregiver:
- POST /api/v1/auth/login {email,password,client?:"web"|"native"} -> 200 {caregiver:{id,email,name}} | 401
    client "native" -> 200 {caregiver, token}, no session cookie (token valid 30 days, stored hashed)
- POST /api/v1/auth/logout -> 204 (with a bearer token: revokes it)
- GET  /api/v1/auth/me -> 200 {caregiver} | 401
- GET  /api/v1/devices -> {devices: Device[]}
- GET  /api/v1/devices/:deviceId -> {device: Device} · Device includes `worn` (last STRAP_CLOSED = true / STRAP_OPEN = false, null if never) and `last_event` {type, at} (newest non-HEARTBEAT)
- GET  /api/v1/devices/:deviceId/events?limit=50 -> {events: Event[]} newest first · R3 history filter: `type=SOS,FALL` (up to 10 types), `from`/`to` (ISO time, or YYYY-MM-DD = that UTC day start/end) on received time; bad values -> 400 "Invalid filter: …"
- GET  /api/v1/devices/:deviceId/alerts?limit=50 -> {alerts: Alert[]} newest first
- POST /api/v1/speak {text (1-400 chars), lang: en|hi|te|mr|ta|kn} -> audio/wav (R5 read-aloud fallback; caregiver or wearer; 20/min per account; cached per text+lang; 503 without a voice key, 502 on TTS failure)
- PATCH /api/v1/devices/:deviceId {language?, name?, age?, notes?} -> {device: Device} (see Wearer profile; publishes SSE device)
- GET  /api/v1/devices/:deviceId/voice?limit=20 -> {exchanges: VoiceExchange[]} newest first (limit 1..200, default 20)
- GET  /api/v1/devices/:deviceId/vitals?limit=50 -> {vitals: Vitals[]} newest first
- POST /api/v1/alerts/:alertId/acknowledge -> {alert: Alert} (idempotent: already-acked returns the current alert, 200)
- GET  /api/v1/stream  (SSE, caregiver session) — only that caregiver's devices.
   `event: device`  data: Device   (any device last_seen change, e.g. heartbeat)
   `event: event`   data: Event    (new device event)
   `event: alert`   data: Alert    (new alert OR any update: ack, cancel, sms status change — client upserts by id)
   `event: voice`   data: VoiceExchange (new assistant exchange)
   `event: vitals`  data: Vitals (new VITALS reading; a `device` message with the updated Device.vitals follows)
   `event: call`    data: {device_id, state: "ringing"|"active"|"ended", initiator: "device"|"caregiver"} (show an incoming-call banner for ringing+device; accept/reject by opening the call WebSocket)
   `event: location`        data: LocationFix (fix or "no fix" uploaded for a locate request / tracking session; see On-demand location)
   `event: location_state`  data: LocationState (locate requested / answered, tracking started / stopped)
   Comment `: ping` every 15 s. Each message has a monotonic `id:`; on reconnect the client may simply refetch everything.
- POST   /api/v1/push/register {token, platform:"android"|"ios"} -> 200 {push_enabled: boolean} (FCM token of this phone; one row per token, re-registering moves it to the current caregiver; push_enabled = backend has FIREBASE_SERVICE_ACCOUNT_FILE)
- DELETE /api/v1/push/register {token} -> 204 (removes only the caller's own token; call before sign-out)

MCP integrations (caregiver auth; remote MCP servers whose tools the watch assistant may use):
- Disabled unless MCP_SECRET_KEY is set: every route then returns 503 {"error":"MCP integrations are disabled: ...","code":"mcp_disabled"}.
- GET    /api/v1/devices/:deviceId/mcp/servers -> {servers: McpServer[]}
- POST   /api/v1/devices/:deviceId/mcp/servers {name 1..40, url, header_name?: string|null, header_value?: string|null, enabled?: bool} -> 201 {server}. 409 duplicate name; 400 bad URL / header / more than 10 servers per device.
         Only header_value given -> "Authorization: Bearer <value>" (a value already starting with Bearer/Basic/Token is kept). Stored AES-256-GCM encrypted, returned masked ("••••" + last 4 chars).
- PATCH  /api/v1/mcp/servers/:serverId {name?, url?, header_name?, header_value?, enabled?} -> {server}. header_value null clears auth; omitting it keeps the stored secret. Changing URL/auth resets status to "unknown".
- DELETE /api/v1/mcp/servers/:serverId -> 204 (tools too)
- POST   /api/v1/mcp/servers/:serverId/refresh -> 200 {server}: connects (Streamable HTTP), lists tools, upserts them (new tools enabled false; is_action = !annotations.readOnlyHint unless the caregiver set it), removes tools that disappeared. On failure still 200 with status "error" + last_error (known tools kept).
- PATCH  /api/v1/mcp/tools/:toolId {enabled?: bool, is_action?: bool} -> {tool}
- 404 when the device/server/tool is not the caregiver's. URL: https only; http only to localhost/private addresses when MCP_ALLOW_INSECURE=1 (dev). Hosts resolving to private/loopback/link-local/metadata addresses are refused (checked at connect time, redirects not followed). Timeouts: 10 s connect/list, 15 s per tool call; responses capped at 1 MB.

Accounts, watch pairing, contacts and sharing:
Common: 429 {"error":"Too many requests"} + Retry-After (s). Limits are in memory (run one API replica). E.164 = ^\+[1-9]\d{7,14}$. Device language stays "en"|"hi"|"te". Owner-only routes: 403 {"error":"Only the watch owner can do this"} for non-owner caregivers.

Caregiver accounts:
- POST /api/v1/auth/signup (no auth; 5/h per IP) body {name 1..80, email, phone E.164, password 8..128, client?: "web"|"native"} -> 201 {caregiver:{id,email,name,phone}, token?} (same session/token behaviour as /auth/login); 400; 409 {"error":"Email already registered"}; 429.
- GET /api/v1/auth/me also returns caregiver.phone (null for old accounts).
- POST /api/v1/auth/password/forgot (no auth; 5/15min per IP, 3/h per email silently) body {email} -> always 202 {"ok":true}. If exists: link <DASHBOARD_ORIGIN>/reset-password?token=<token>, 30 min, emailed (SMTP_*); SMTP unset -> link only in server log. New request doesn't cancel older unexpired links.
- POST /api/v1/auth/password/reset (no auth; 10/15min per IP) body {token, password 8..128} -> 204; 400 {"error":"Invalid or expired link"}. Effect: new password, link used, all native tokens revoked, web sessions signed out.

Watch pairing (watch, no auth):
- POST /api/v1/pair/start (20/10min per IP, 5/10min per hardware_id) body {hardware_id: 12 lowercase hex} -> 201 {code:"482190", secret:"<base64url 43>", expires_in:600, poll_s:5}; 400; 429.
  Testing only: PAIR_TEST_CODE (exactly 6 digits) makes /pair/start always return that code; an older still-pending request with it is expired. Leave empty in production.
- POST /api/v1/pair/status (600/10min per IP, 150/10min per hardware_id) body {hardware_id, secret} -> 200 {status:"pending", expires_in} | 200 {status:"paired", device_id:"bindu-3fa2c1", token:"<device token>"} (re-poll within 10 min of claim revokes previous token, returns new); 410 {"error":"Pairing expired"} (unknown/expired/wrong secret/window over); 400; 429.
- POST /api/v1/pair/audio (3/10min per hardware_id) body {hardware_id, secret} (pending only) -> 200 audio/wav 16 kHz mono 16-bit: "Your Bindu pairing code is 4, 8, 2, 1, 9, 0. Again: ..." (English); 410 not pending; 503 voice not configured; 502 {"error":"Voice provider failed","stage":"tts"}; 429.
- POST /api/v1/device/call-numbers header Authorization: Bearer <device token>, body {} -> 200 {numbers: ["+919800000001", ...]} emergency contacts in order (max 5), else [CAREGIVER_SMS_TO], else []; 401. LTE watches dial numbers[0] and accept modem calls only from these numbers.
- POST /api/v1/pair/release header Authorization: Bearer <device token>, body {} -> 204 revokes this device's tokens; 401.

Watch pairing (caregiver):
- POST /api/v1/devices/pair caregiver auth (10/10min per caregiver, 30/10min per IP) body {code 6 digits, name 1..60, language "en"|"hi"|"te", age?: int 0..130, notes?: <=500} -> 201 {device} (caller owner; single use); 404 {"error":"Code not found or expired"}; 400; 429.
- DELETE /api/v1/devices/:deviceId owner -> 204 unpair: revoke all device tokens, remove caregivers, contacts, pending invites; history kept. Watch gets 401 and re-pairs. 403; 404.

Wearer profile:
- Device gains age: number|null, notes: string|null (name = wearer name).
- PATCH /api/v1/devices/:deviceId any caregiver, strict body >=1 field {language?, name? 1..60, age? int 0..130|null, notes? <=500|null} -> 200 {device}; 400. Notes: caregiver free text, not used by assistant, no medical interpretation.

Emergency contacts:
- GET /api/v1/devices/:deviceId/contacts any caregiver -> 200 {contacts:[{name, phone}]} (SMS order)
- PUT /api/v1/devices/:deviceId/contacts owner body {contacts:[{name 1..60, phone E.164}] max 5, no duplicate phones} -> 200 {contacts}; 400; 403.
  SMS: SOS/FALL/STRAP_OPEN/outgoing MISSED_CALL enqueue one SMS per contact (same text). No contacts -> CAREGIVER_SMS_TO if set. Duplicate event_id never enqueues again.
- Alert.sms gains sent:int, total:int; status "none"|"pending"(any pending)|"sent"(any sent)|"failed"; attempts=max, sent_at=earliest sent, last_error=newest error.

Sharing:
- GET /api/v1/devices/:deviceId/access any caregiver -> 200 {role:"owner"|"caregiver", caregivers:[{id,name,email,role}], invites:[{id,email,expires_at}]} (invites [] for non-owners)
- POST /api/v1/devices/:deviceId/invites owner (20/h per caregiver) body {email} -> 201 {invite:{id,email,expires_at}, code:"K7Q2M9XD", link:"<DASHBOARD_ORIGIN>/invite?code=K7Q2M9XD", emailed: bool}; 400; 403; 409 already a caregiver.
- DELETE /api/v1/invites/:inviteId owner of its device -> 204; 404.
- POST /api/v1/invites/accept caregiver auth (10/10min per caregiver) body {code} -> 200 {device} (caller email must equal invite email; becomes caregiver; idempotent); 404 {"error":"Invite not found or expired"}; 429.
- DELETE /api/v1/devices/:deviceId/caregivers/:caregiverId -> 204 (owner removes a caregiver, or caregiver removes self). Owner can't remove self (use DELETE /devices/:id). 403; 404.
- SSE /stream: the device list reloads when access changes (pair / accept / remove / leave / unpair).

Roles, rate limits and audit (Phase-2 R4):
- Account role caregivers.role: "caregiver" (sign-up), "wearer" (made by a watch owner, linked to that one watch with access role "wearer"), "admin" (`npm run set-role -- <email> admin`). Login, signup and /auth/me return caregiver.role.
- Wrong account role -> 403 {"error":"Your role cannot do this"} and an `access.denied` audit entry. Watch reads (GET /devices, /devices/:id, events, alerts, voice, vitals, location, contacts, access, /stream): caregiver or wearer. All other caregiver routes (locate, track, PATCH device, acknowledge, contacts PUT, pair, invites, remove, MCP): caregiver only. Admins get 403 on all watch data. Wearers get no `call` SSE events and the call WebSocket answers 404.
- POST /api/v1/devices/:deviceId/wearer owner (10/h per caregiver) body {name 1..80, email, password 8..128} -> 201 {wearer:{id,name,email,role:"wearer"}}; 409 email registered or watch already has a wearer; 400; 403. Removing the wearer (DELETE /devices/:id/caregivers/:wearerId) or the watch deletes that login.
- POST /api/v1/devices/:deviceId/sos wearer only (5/min) -> 201 {event, alert}: SOS with source "app", same alert/SMS/push path as the watch button. Optional body {lat, lon, fix_age_s?} = phone GPS fix (both or neither, else 400), stored on the event and alert and linked in the SMS.
- GET /api/v1/admin/audit admin only, query limit 1..500 (100), action? (e.g. auth.login_failed), from?/to? ISO datetime -> 200 {entries:[{id, at, actor_id, actor_email, actor_role, action, device_id, target, outcome:"ok"|"denied"|"failed", ip}]} newest first. Entries never hold passwords, tokens, phone numbers or coordinates.
- Audited actions: auth.login, auth.login_failed, auth.signup, auth.password_reset, access.denied, device.pair, device.update, device.remove, contacts.update, invite.create, invite.revoke, invite.accept, access.remove, access.leave, wearer.create, location.locate, location.track_start, location.track_stop, zone.create, zone.remove, alert.acknowledge, sos.app, integration.add, integration.remove.
- Rate limits: every /api/v1 route RATE_LIMIT_PER_MIN per IP (default 300, 0 = off); POST /auth/login 20/15min per IP and 10/15min per email; POST /events 120/min per watch. Over -> 429 + Retry-After.
- Logs: the log of unsent SMS masks the phone (+91******3210) and replaces map links/coordinates with [location].

Native app (Capacitor):
- Auth: login with client "native", then "Authorization: Bearer <token>" on every caregiver request. EventSource/WebSocket can't set headers, so ?access_token=<token> is accepted only on GET /api/v1/stream and the call WebSocket (from a native Origin).
- CORS: NATIVE_ORIGINS (default capacitor://localhost,https://localhost) get CORS without credentials (Authorization header allowed); DASHBOARD_ORIGIN keeps credentialed CORS; other origins get none. Same-origin web behaviour unchanged.
- FCM push: each new open SOS / FALL / STRAP_OPEN / MISSED_CALL alert and each BATTERY_LOW event (created < 10 min ago) is sent once to every registered phone of the watch owner and all shared caregivers (best-effort, fire-and-forget; SMS is unaffected). notification {title, body}; data {device_id, deviceId, type, eventId, alert_id, alertId} (alert_id/alertId omitted for BATTERY_LOW); Android channel "bindu_alerts" (high priority, default sound, tag/collapse key alert-<id> or event-<id>). Tokens FCM reports as unregistered/invalid are deleted. Startup logs "push: FCM enabled (project <id>)" or "push: disabled".

Shapes (snake_case, timestamps ISO strings, null when unknown):
Device = {id, name, last_seen: string|null, status: "online"|"stale"|"offline", open_alerts: number,
          battery: number|null (0..100), battery_at: string|null (device ts of that reading), language: "en"|"hi"|"te",
          vitals: {hr: number, spo2: number, measured_at: string}|null (latest reading), age: number|null, notes: string|null}
Vitals = {id: number, device_id, event_id, hr: number, spo2: number, measured_at (device ts), received_at}
Event  = {id: number, device_id, event_id, type, value: number|null, mode: string|null, source: "device"|"simulated", device_ts, received_at,
          lat: number|null, lon: number|null, fix_age_s: number|null, direction: "incoming"|"outgoing"|null (MISSED_CALL only),
          detail: object|null (MCP_TOOL_CALL: {server, tool, ok: bool, error: string|null, duration_ms})}
McpServer = {id: number, device_id, name, url, auth_header_name: string|null, auth_header_value: string|null (masked), enabled: bool,
          status: "unknown"|"connected"|"error", last_error: string|null, last_checked_at: string|null, created_at, updated_at, tools: McpTool[]}
McpTool = {id: number, name, description, input_schema: object, enabled: bool, is_action: bool (ask the wearer first), read_only_hint: bool}
Alert  = {id: number, device_id, event_id, type: "SOS"|"FALL"|"STRAP_OPEN"|"MISSED_CALL", value: number|null, source: "device"|"simulated", state: "open"|"acknowledged"|"cancelled", created_at, acknowledged_at: string|null, acknowledged_by: string|null (caregiver email/name), lat: number|null, lon: number|null, fix_age_s: number|null, sms: {status: "pending"|"sent"|"failed"|"none", attempts: number, last_error: string|null, sent_at: string|null, sent: number, total: number}}
VoiceExchange = {id: number, device_id, transcript: string|null, reply: string|null, error: string|null, action: "none"|"sos"|"measure_vitals", created_at}

On-demand location ("Locate now" and live tracking; watch polls, nothing is pushed to the watch):
- LocationState = {device_id, locate_pending: bool, locate_requested_at: ISO|null, tracking: bool, track_interval_s: int|null, track_started_at: ISO|null, track_until: ISO|null}.
  A locate request not answered within 300 s reads as not pending. A session ends by itself at track_until (no SSE at that moment: clients compare track_until with their clock).
- LocationFix = {id, device_id, reason: "locate"|"track", status: "fix"|"no_fix"|"disabled", lat, lon, fix_age_s, sats, hdop (null unless status "fix"; sats/hdop optional), received_at}.
  "no_fix" = GPS on but no fix since boot (or fix older than 1 day); "disabled" = firmware built without GPS.
Caregiver (any caregiver of the watch; 404 otherwise):
- GET    /api/v1/devices/:deviceId/location?limit=100 -> {state: LocationState, fixes: LocationFix[]} newest first (limit 1..200)
- POST   /api/v1/devices/:deviceId/location/locate -> 202 {state} (publishes SSE location_state)
- POST   /api/v1/devices/:deviceId/location/track {interval_s?: 10..60 (default 15), duration_s?: 60..900 (default 600)} -> 200 {state}; starting again restarts the session; 400 (strict body)
- DELETE /api/v1/devices/:deviceId/location/track -> 200 {state} (stops the session)
Watch (Authorization: Bearer <device token>; POST because the LTE transport only sends POST):
- POST /api/v1/device/location/poll body {} -> 200 Commands = {locate: bool, track: {interval_s, remaining_s} | null}; 401.
- POST /api/v1/device/location body {reason: "locate"|"track", status: "fix"|"no_fix"|"disabled", lat?, lon?, fix_age_s? 0..86400 (all three required with "fix", none otherwise), sats? 0..99, hdop? 0..99.9}
    -> 201 {stored: true, ...Commands} stored + SSE location (and location_state when it answered a locate request; any stored upload answers it);
    -> 200 {stored: false, ...Commands} when no matching request is active (locate expired / tracking stopped): not stored;
    400 invalid body; 401.

Zones (safe / unsafe circles; checked on the server against every uploaded fix):
- Zone = {id, device_id, name (1..40), kind: "safe"|"unsafe", lat, lon, radius_m: int 5..5000, inside: bool|null (null = no fix checked yet), checked_at: ISO|null}.
- GET    /api/v1/devices/:deviceId/zones -> {zones: Zone[]} (caregiver or wearer)
- POST   /api/v1/devices/:deviceId/zones {name, kind, lat, lon, radius_m} -> 201 {zone}; 400; 409 above 10 zones (caregiver only)
- DELETE /api/v1/devices/:deviceId/zones/:zoneId -> 204; 404 (caregiver only)
- While a watch has a zone, Commands.track is always {interval_s: 15, remaining_s: 900}, so it keeps uploading without a session (more battery use). Repeated "no_fix" / "disabled" answers are stored once.
- Event + alert ZONE_LEFT: was inside a safe zone, now outside it and in no other safe zone. Needs 2 fixes in a row outside, or 1 fix more than 30 m beyond the edge. Event + alert ZONE_UNSAFE: entered an unsafe zone (1 fix). Both queue SMS and push; Alert.zone and event detail.zone hold the name. Event ZONE_BACK (no alert): inside the safe zone again; the open alert stays until acknowledged.
- Fixes older than 60 s and repeats of the same GPS reading are not checked.
- Test without GPS: `npm run simulate -- LOCATION --lat 17.385 --lon 78.4867` (alerts are marked SIMULATED).
