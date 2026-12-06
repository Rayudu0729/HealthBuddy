# Bindu API contract (shared by backend/ and app/)
Base: /api/v1. JSON everywhere. Caregiver auth = server-side session cookie (httpOnly, sameSite=lax) for the web dashboard, or a bearer token for the native app (see "Native app" below). Errors: {"error": "<message>"} with proper status (400 validation, 401 unauthenticated, 403/404 not your device, 404 missing).
Device ids are text slugs, e.g. "bindu-001". Device status computed from last_seen: "online" (<2 min), "stale" (<10 min), "offline" (older or null/never).

Device ingestion:
- POST /api/v1/events  header Authorization: Bearer <device token>
  body {event_id: uuid, type: "SOS"|"FALL"|"FALL_CANCELLED"|"HEARTBEAT"|"STRAP_OPEN"|"STRAP_CLOSED"|"VITALS"|"BATTERY_LOW"|"STANDUP_WARNING"|"MISSED_CALL",
        value?: number, ts: ISO-8601, mode?: "DAY"|"NIGHT"|"ALERT"|"SAFETY", source?: "simulated",
        hr?: int 20..250, spo2?: int 50..100, battery?: int 0..100,
        lat?: number -90..90, lon?: number -180..180, fix_age_s?: int 0..86400}   (JSON integers, e.g. 72 not 72.0 or "72")
  201 new {event: Event, alert: Alert|null}; 200 duplicate (same device+event_id) with the same shape of the existing record; 401 missing/bad/revoked token; 400 invalid body.
  FALL_CANCELLED: store event; if there is an open FALL alert for that device, set it to state "cancelled" (no new SMS).
  SOS, FALL, STRAP_OPEN create an alert of the same type (state "open") and queue one SMS. STRAP_OPEN SMS text: "<device name>: watch strap opened / watch removed".
  STRAP_CLOSED: store event; open STRAP_OPEN alerts for that device -> "cancelled" (no SMS), response alert: null. Send STRAP_OPEN when the strap opens / watch is taken off, STRAP_CLOSED when it is closed / worn again.
  Server-generated event types (never sent by the device): CALL_STARTED (value null), CALL_ENDED (value = call duration in seconds). No alert, no SMS.
     MISSED_CALL (value null, direction "incoming" | "outgoing", see Live call). A device-sent MISSED_CALL is only stored.
     MCP_TOOL_CALL (value = duration ms, detail {server, tool, ok, error, duration_ms}; never the arguments): the voice assistant ran
     an MCP tool (see MCP integrations). Not accepted from devices (400).
  Location (optional, any type; the watch sends it on SOS / FALL when it has a GPS fix < 10 min old): lat + lon in degrees
     (both or neither), fix_age_s = age of the fix at the event, only together with lat/lon; else 400. Stored on the event and
     its alert. SOS / FALL SMS then ends with " Location: https://maps.google.com/?q=<lat>,<lon> (GPS fix <n> s old)" (6 decimals).
     Example: {"event_id":"<uuid>","type":"SOS","lat":17.385044,"lon":78.486671,"fix_age_s":12,"ts":"2026-12-06T10:00:00Z","mode":"ALERT"}
  VITALS: one heart-rate / SpO2 measurement. Required: hr (int bpm 20..250) and spo2 (int % 50..100), else 400. Send value = hr
     (shown in the generic event list). ts = when it was measured. Stored as event + vitals row; no alert, no SMS; SSE `vitals`.
     Example: {"event_id":"<uuid>","type":"VITALS","value":74,"hr":74,"spo2":97,"ts":"2026-12-06T10:00:00Z","mode":"DAY"}
     Readings are uncalibrated (demo); the dashboard labels them so.
  battery (optional, any event type; send it on every HEARTBEAT): int percent 0..100. The device's last battery is updated only if
     this event's ts is >= the stored battery time (late offline-queue uploads don't overwrite newer readings). 400 if out of range.
  BATTERY_LOW: value = battery percent (int 0..100; also updates the device battery). Send once when crossing the low threshold
     (firmware choice, dashboard warns below 15 %). Stored + shown; no alert, no SMS.
  STANDUP_WARNING: stand-up guard told the user to sit (value optional, e.g. seconds standing). Stored + shown in history; no alert, no SMS.
  Example heartbeat: {"event_id":"<uuid>","type":"HEARTBEAT","battery":64,"ts":"2026-12-06T10:00:00Z","mode":"DAY"}

AI voice assistant (device):
- POST /api/v1/voice/ask  header Authorization: Bearer <device token>, Content-Type: audio/wav
  body: a complete RIFF/WAVE file, PCM (format 1), 16000 Hz, mono, 16-bit little-endian, 0.1 s .. 30 s of audio
        (data chunk <= 960000 bytes; whole body <= 964096 bytes). Canonical 44-byte header recommended.
  200 Content-Type: audio/wav — the spoken reply as a canonical 44-byte-header WAV, PCM 16000 Hz mono 16-bit LE
        (Content-Length set; typically 2–10 s of audio, i.e. ~64–320 kB: stream it to the speaker or buffer it).
      headers X-Transcript: <encodeURIComponent(what the user said, max 1000 chars)>, X-Reply: <encodeURIComponent(reply text)>
              X-Action: "none" | "sos" | "measure_vitals"   (always present on 200 and 502; plain ASCII)
              Content-Language: "en" | "hi" | "te"           (the device language the reply was spoken in)
      If nothing was understood the reply is "Sorry, I didn't catch that. Please try again." (in the device language; still 200 + audio).
  X-Action — what the watch must do AFTER playing the reply:
      "none"            nothing.
      "sos"             the user asked for help / reported an emergency (any language: "help", "bachao", "madad karo", "kapadandi",
                        "sahayam", native script too; model decision + keyword fallback). The reply already says help is being
                        called. The watch MUST raise its normal SOS flow itself (POST /events type SOS -> alert + SMS); the backend
                        never creates an alert from /voice/ask. If the response is 502 with X-Action: sos, still raise SOS
                        (play a local cue instead of the reply).
      "measure_vitals"  the user asked for a fresh heart-rate / SpO2 reading: run the sensor and POST a VITALS event.
  The assistant gets the device's latest vitals (with measurement age) and battery as context, and replies in the device language.
  400 {"error"} bad WAV / wrong format / shorter than 0.1 s; 401 bad token; 413 {"error"} longer than 30 s or body too large;
  415 {"error"} Content-Type not audio/wav (also accepted: audio/x-wav, audio/wave, application/octet-stream);
  502 {"error":"Voice provider failed","stage":"stt"|"chat"|"tts","action":"none"|"sos"|"measure_vitals"} upstream AI failure
      (play a local "try again" cue; act on X-Action / action). A chat failure with an emergency keyword still returns 200 + sos.
  503 {"error"} assistant not configured on the server (OPENROUTER_API_KEY unset).
  The whole round trip can take several seconds (STT + chat + TTS); use an HTTP timeout of >= 60 s. Updates device last_seen.
  The assistant never creates alerts itself (see X-Action: sos).
  MCP tools (see MCP integrations): the device's enabled tools are offered to the model (max 32, max 3 tool rounds). Read-only tools
  run at once. Action tools (is_action) are not run: the reply asks the wearer and ends with "Say yes to confirm." (en/hi/te); the
  next /voice/ask within 60 s that is a plain yes (yes/haan/avunu/sari…) runs it, anything else cancels it. One pending action per
  device (in memory). A strong emergency keyword always wins: no tools, pending action dropped, normal SOS handling. Same response
  format for the watch; no firmware change.

Fixed device prompts (device):
- GET /api/v1/voice/prompt/:name[?lang=en|hi|te]  header Authorization: Bearer <device token>  [If-None-Match: <etag>]
  name: "sit_down" | "sos_sent" | "fall_check" | "low_battery" | "missed_call". Language = ?lang if given (invalid -> "en"), else the device language.
  Texts (en): sit_down "Please sit down and rest for 30 seconds before walking."; sos_sent "Help is on the way. Your family has been alerted.";
              fall_check "Did you fall? Press cancel if you are okay."; low_battery "Your watch battery is low. Please charge it soon."; missed_call "You missed a call from your family. Double tap the call button to call back."
  200 Content-Type: audio/wav, canonical 44-byte header, PCM 16000 Hz mono 16-bit LE (same format as /voice/ask replies)
      headers ETag: "<32 hex>" (changes when name/lang/text/TTS model/voice change), Cache-Control: private, max-age=86400,
      Content-Language: en|hi|te
  304 (empty body) when If-None-Match matches the current ETag -> keep playing the cached copy (store ETag next to the file).
  404 {"error"} unknown name; 401 bad token; 503 {"error"} not generated yet and OPENROUTER_API_KEY unset;
  502 {"error":"Voice provider failed","stage":"tts"} generation failed (nothing cached; retry later, fall back to a beep).
  Generated with TTS on first request (a few seconds), then served from the server cache. Fetch at boot / after a language change
  (the device can't see language changes: re-check with If-None-Match e.g. on each boot or every few hours) and store in flash.
  Does not update last_seen.

Live call (watch <-> caregiver dashboard), WebSocket:
- URL: ws(s)://<host>/api/v1/call/ws  (same host/port as the REST API)
- Device: send header "Authorization: Bearer <device token>" on the upgrade request. Bad/revoked token -> HTTP 401, no upgrade.
  Keep the socket open while online; reconnect with backoff (e.g. 1 s, 2 s, 4 s … max 30 s). A newer device connection replaces
  an older one (old one closed with code 4000). The server sends WebSocket ping every 25 s; answer with pong (esp_websocket_client
  does this automatically) or the socket is terminated after ~50 s.
- Caregiver: session cookie + ?device=<deviceId> (must own the device, else HTTP 404; no session 401; foreign Origin 403).
  Native app (Origin in NATIVE_ORIGINS): ?device=<deviceId>&access_token=<caregiver token>; the cookie is ignored (bad token 401).
- Text frames = JSON control messages (one object per frame):
    {"type":"call"}    initiate a call (either side)
    {"type":"ring"}    server -> callee: incoming call
    {"type":"accept"}  callee accepts; server forwards {"type":"accept"} to the caller -> call is ACTIVE
    {"type":"reject"}  callee declines while ringing; forwarded to the caller; call over
    {"type":"busy"}    callee is busy (same effect as reject; forwarded as busy). Server also replies busy to "call" when a call already exists for that device.
    {"type":"hangup"}  either side ends (ringing or active); forwarded to the other side; call over
    {"type":"error","message":"..."}  server -> client, e.g. "Device is offline", "Unknown message type", "Invalid JSON"
- Binary frames = raw PCM s16le, 16000 Hz, mono, 20 ms per frame = 320 samples = 640 bytes. Send one frame every 20 ms.
  Relayed unchanged to the other party only while the call is ACTIVE (dropped otherwise; frames > 6400 bytes dropped). Both directions.
- One call per device. Ringing times out after 30 s -> server sends {"type":"hangup"} to both sides.
  If either socket closes during a call, the other side receives {"type":"hangup"}.
- Device flows:
    Caregiver calls watch:  device <- {"type":"ring"}; play ringtone; user answers -> send {"type":"accept"} (or {"type":"reject"});
                            then stream mic frames and play received frames; send {"type":"hangup"} to end, stop on received hangup.
    Watch calls caregiver:  device -> {"type":"call"}; play ringback; wait for {"type":"accept"} (start audio) or
                            {"type":"reject"}/{"type":"busy"}/{"type":"hangup"} (stop). Send {"type":"hangup"} to cancel.
- Logged as events CALL_STARTED / CALL_ENDED once a call becomes active.
- Unanswered calls are logged as event MISSED_CALL (SSE `event`), direction from the watch's view:
    "incoming": caregiver's call ended while ringing by the 30 s timeout or a hangup (caregiver gave up / watch local timeout).
                No alert, no SMS. (The watch's own "busy"/"reject" is not a missed call.)
    "outgoing": wearer's call ended while ringing by the 30 s timeout or a caregiver "reject"/"busy" (not when the wearer
                cancels). Also opens an alert type MISSED_CALL (state "open") and queues the SMS
                "Bindu (<device name>) tried to call you" + ". Last known location: <maps link> (<ISO time>)" when any event had a location.

Caregiver:
- POST /api/v1/auth/login {email,password,client?:"web"|"native"} -> 200 {caregiver:{id,email,name}} | 401
    client "native" -> 200 {caregiver, token} and no session cookie (token valid 30 days, stored hashed)
- POST /api/v1/auth/logout -> 204 (with a bearer token: revokes that token)
- GET  /api/v1/auth/me -> 200 {caregiver} | 401
- GET  /api/v1/devices -> {devices: Device[]}
- GET  /api/v1/devices/:deviceId -> {device: Device}
- GET  /api/v1/devices/:deviceId/events?limit=50 -> {events: Event[]} newest first
- GET  /api/v1/devices/:deviceId/alerts?limit=50 -> {alerts: Alert[]} newest first
- PATCH /api/v1/devices/:deviceId {language: "en"|"hi"|"te"} -> {device: Device} (only that key; 400 otherwise; publishes SSE device)
- GET  /api/v1/devices/:deviceId/voice?limit=20 -> {exchanges: VoiceExchange[]} newest first (limit 1..200, default 20)
- GET  /api/v1/devices/:deviceId/vitals?limit=50 -> {vitals: Vitals[]} newest first
- POST /api/v1/alerts/:alertId/acknowledge -> {alert: Alert} (idempotent: already-acked returns current alert, 200)
- GET  /api/v1/stream  (SSE, caregiver session) — only that caregiver's devices.
   SSE messages: `event: device`  data: Device   (on any device last_seen change, e.g. heartbeat)
                 `event: event`   data: Event    (new device event)
                 `event: alert`   data: Alert    (new alert OR any update: ack, cancel, sms status change — client upserts by id)
                 `event: voice`   data: VoiceExchange (new assistant exchange)
                 `event: vitals`  data: Vitals (new VITALS reading; a `device` message with the updated Device.vitals follows)
                 `event: call`    data: {device_id, state: "ringing"|"active"|"ended", initiator: "device"|"caregiver"} (show an incoming-call banner for ringing+device; accept/reject by opening the call WebSocket)
   Comment `: ping` every 15 s. Each message has an `id:` (monotonic); on reconnect the client may simply refetch everything.
- POST   /api/v1/push/register {token, platform:"android"|"ios"} -> 200 {push_enabled: boolean} (FCM token of this phone; one row per
         token, re-registering moves it to the current caregiver; push_enabled = backend has FIREBASE_SERVICE_ACCOUNT_FILE)
- DELETE /api/v1/push/register {token} -> 204 (removes only the caller's own token; call before sign-out)

MCP integrations (caregiver auth; remote MCP servers whose tools the watch assistant may use):
- Disabled unless MCP_SECRET_KEY is set: every route then returns 503 {"error":"MCP integrations are disabled: ...","code":"mcp_disabled"}.
- GET    /api/v1/devices/:deviceId/mcp/servers -> {servers: McpServer[]}
- POST   /api/v1/devices/:deviceId/mcp/servers {name 1..40, url, header_name?: string|null, header_value?: string|null, enabled?: bool}
         -> 201 {server}. 409 duplicate name, 400 bad URL / header / more than 10 servers per device.
         Only header_value given -> "Authorization: Bearer <value>" (a value already starting with Bearer/Basic/Token is kept).
         Header value is stored AES-256-GCM encrypted and only returned masked ("••••" + last 4 chars).
- PATCH  /api/v1/mcp/servers/:serverId {name?, url?, header_name?, header_value?, enabled?} -> {server}. header_value null clears auth;
         omitting it keeps the stored secret. Changing URL/auth resets status to "unknown".
- DELETE /api/v1/mcp/servers/:serverId -> 204 (tools too)
- POST   /api/v1/mcp/servers/:serverId/refresh -> 200 {server}: connects (Streamable HTTP), lists tools, upserts them (new tools
         enabled false; is_action = !annotations.readOnlyHint unless the caregiver set it), removes tools that disappeared.
         On failure still 200 with status "error" + last_error (known tools kept).
- PATCH  /api/v1/mcp/tools/:toolId {enabled?: bool, is_action?: bool} -> {tool}
- 404 when the device/server/tool is not the caregiver's. URL: https only; http only to localhost/private addresses when
  MCP_ALLOW_INSECURE=1 (dev). Hosts resolving to private/loopback/link-local/metadata addresses are refused (checked at connect
  time, redirects not followed). Timeouts: 10 s connect/list, 15 s per tool call; responses capped at 1 MB.

Native app (Capacitor):
- Auth: login with client "native", then send "Authorization: Bearer <token>" on every caregiver request. EventSource/WebSocket can't
  set headers, so ?access_token=<token> is accepted only on GET /api/v1/stream and the call WebSocket (from a native Origin).
- CORS: NATIVE_ORIGINS (default capacitor://localhost,https://localhost) get CORS without credentials (Authorization header allowed);
  DASHBOARD_ORIGIN keeps credentialed CORS; other origins get none. Same-origin web behaviour is unchanged.
- FCM push: each new open SOS / FALL / MISSED_CALL alert (created < 10 min ago) is sent once to every registered phone of the
  device's caregivers: notification {title, body}, data {device_id, alert_id, type}, Android channel "alerts" (high priority,
  default sound, tag/collapse key alert-<id>). Tokens FCM reports as unregistered/invalid are deleted.

Shapes (snake_case, timestamps ISO strings, null when unknown):
Device = {id, name, last_seen: string|null, status: "online"|"stale"|"offline", open_alerts: number,
          battery: number|null (0..100), battery_at: string|null (device ts of that reading), language: "en"|"hi"|"te",
          vitals: {hr: number, spo2: number, measured_at: string}|null (latest reading)}
Vitals = {id: number, device_id, event_id, hr: number, spo2: number, measured_at (device ts), received_at}
Event  = {id: number, device_id, event_id, type, value: number|null, mode: string|null, source: "device"|"simulated", device_ts, received_at,
          lat: number|null, lon: number|null, fix_age_s: number|null, direction: "incoming"|"outgoing"|null (MISSED_CALL only),
          detail: object|null (MCP_TOOL_CALL: {server, tool, ok: bool, error: string|null, duration_ms})}
McpServer = {id: number, device_id, name, url, auth_header_name: string|null, auth_header_value: string|null (masked), enabled: bool,
          status: "unknown"|"connected"|"error", last_error: string|null, last_checked_at: string|null, created_at, updated_at, tools: McpTool[]}
McpTool = {id: number, name, description, input_schema: object, enabled: bool, is_action: bool (ask the wearer first), read_only_hint: bool}
Alert  = {id: number, device_id, event_id, type: "SOS"|"FALL"|"STRAP_OPEN"|"MISSED_CALL", value: number|null, source: "device"|"simulated", state: "open"|"acknowledged"|"cancelled", created_at, acknowledged_at: string|null, acknowledged_by: string|null (caregiver email/name), lat: number|null, lon: number|null, fix_age_s: number|null, sms: {status: "pending"|"sent"|"failed"|"none", attempts: number, last_error: string|null, sent_at: string|null}}
VoiceExchange = {id: number, device_id, transcript: string|null, reply: string|null, error: string|null, action: "none"|"sos"|"measure_vitals", created_at}
