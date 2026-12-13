# Phase 3 — Backend and caregiver dashboard

Status: implemented locally with tests; not deployed; not exercised by the real watch. Overview: [current-status](../../docs/current-status.md).

## Done

- `backend/` (Express 5, PostgreSQL, zod, sessions, SSE, outbox with fake and httpSMS adapters) and `app/` (React/Vite dashboard). API contract: [backend/API.md](../../backend/API.md).
- Device identity with revocable tokens, caregiver sign-in and ownership checks, unique `event_id` dedupe (duplicate → 200, new → 201), durable SMS outbox with bounded retry, acknowledgement separate from delivery, stale/missing data shown explicitly.
- 6 Dec: STRAP_OPEN/CLOSED, VITALS, battery, STANDUP_WARNING and BATTERY_LOW events; OpenRouter voice assistant (`POST /voice/ask`, `X-Action` sos or measure_vitals, per-device en/hi/te, cached prompts); live-call WebSocket relay and dashboard call panel. Firmware now uploads events.
- 6 Dec (later): location + maps link in SMS, MISSED_CALL both ways, native bearer auth, optional FCM push, MCP integrations (Settings → Integrations); dashboard redesign in 6 languages; Capacitor Android/iOS app. None run on a phone or against real services.
- 12 Dec (in progress): caregiver sign-up, password reset, watch pairing by code, per-watch emergency contacts, sharing by invite. Firmware pairing: code written, untested on hardware.
- 13 Dec (code only): BLE setup — Wi-Fi provisioning + pairing hand-off over BLE in firmware and app; code pairing kept as fallback. Untested on hardware.
- Tests: backend 67/67 (pg-mem), app 28/28. `npm run simulate` sends labelled simulated events.

## Open

- Session cookie needs `secure` behind HTTPS; SSE reconnect after API restart untested.
- No real OpenRouter key or watch traffic yet.
- Caregiver push is code-only (needs Firebase files); no APK built yet.

Next: [Phase 4](../Phase%204/context.md).
