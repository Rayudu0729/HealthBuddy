# Phase 3 — Backend and caregiver dashboard

Status: implemented locally with tests; not deployed; not exercised by the real watch. Overview: [current-status](../../docs/current-status.md).

## Done

- `backend/` (Express 5, PostgreSQL, zod, sessions, SSE, outbox with fake and httpSMS adapters) and `app/` (React/Vite dashboard). API contract: [backend/API.md](../../backend/API.md).
- Device identity with revocable tokens, caregiver sign-in and ownership checks, unique `event_id` dedupe (duplicate → 200, new → 201), durable SMS outbox with bounded retry, acknowledgement separate from delivery, stale/missing data shown explicitly.
- 6 Dec: STRAP_OPEN/CLOSED, VITALS, battery, STANDUP_WARNING and BATTERY_LOW events; OpenRouter voice assistant (`POST /voice/ask`, `X-Action` sos or measure_vitals, per-device en/hi/te, cached prompts); live-call WebSocket relay and dashboard call panel. Firmware now uploads events.
- Tests: backend 39/39 (pg-mem), app 10/10. `npm run simulate` sends labelled simulated events.

## Open

- Session cookie needs `secure` behind HTTPS; SSE reconnect after API restart untested.
- No real OpenRouter key or watch traffic yet.
- Caregiver background push is out of scope.

Next: [Phase 4](../Phase%204/context.md).
