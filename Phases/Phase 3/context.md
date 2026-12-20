# Phase 3 — Backend and caregiver dashboard

Status: implemented with tests; deployed to pocket-k3s (https://bindu.rayududev.live); not exercised by the real watch. Overview: [current-status](../../docs/current-status.md).

## Done

- `backend/` (Express 5, PostgreSQL, zod, sessions, SSE, outbox with fake and httpSMS adapters) and `app/` (React/Vite dashboard). API contract: [backend/API.md](../../backend/API.md).
- Device identity with revocable tokens, caregiver sign-in and ownership checks, unique `event_id` dedupe (duplicate → 200, new → 201), durable SMS outbox with bounded retry, acknowledgement separate from delivery, stale/missing data shown explicitly.
- 6 Dec: STRAP_OPEN/CLOSED, VITALS, battery, STANDUP_WARNING and BATTERY_LOW events; OpenRouter voice assistant (`POST /voice/ask`, `X-Action` sos or measure_vitals, per-device en/hi/te, cached prompts); live-call WebSocket relay and dashboard call panel. Firmware now uploads events.
- 6 Dec (later): location + maps link in SMS, MISSED_CALL both ways, native bearer auth, optional FCM push, MCP integrations (Settings → Integrations); dashboard redesign in 6 languages; Capacitor Android/iOS app. None run on a phone or against real services.
- 16 Dec: on-demand GPS — caregiver Locate now and live tracking (15 s fixes, auto-stop 10 min, max 15) on the Device page with an embedded Google Map, and static map previews on SOS/FALL rows. Migration 009, `backend/src/location.ts`, SSE `location` / `location_state`; key `VITE_GOOGLE_MAPS_API_KEY` (Maps JavaScript + Static APIs). Backend and app tests pass; not run against real Google Maps or a watch.
- 12 Dec (in progress): caregiver sign-up, password reset, watch pairing by code, per-watch emergency contacts, sharing by invite. Firmware pairing was confirmed in the 13 Dec bench test.
- 13 Dec: BLE setup — Wi-Fi provisioning + pairing hand-off over BLE in firmware and app; code pairing kept as fallback.
- 13 Dec bench: the XIAO advertised after reboot with saved Wi-Fi credentials and accepted Wi-Fi credentials from the Android app. Authentication timed out and the app could retry. On a phone hotspot the watch acquired an IP, obtained a pairing code over HTTPS, and confirmed pairing through pair/status. BLE provisioning stopped after pairing.
- The OLED home screen shows the eight-character setup code during offline Bluetooth provisioning and the active six-digit backend code for manual pairing.
- 13 Dec: FCM push for SOS / FALL / STRAP_OPEN / MISSED_CALL alerts and BATTERY_LOW events to the watch owner and every caregiver (best-effort; SMS stays primary), invalid tokens removed, Android channel `bindu_alerts`. App id is now `com.rayudu.bindu`. Deployed with FCM enabled; debug APK built.
- Tests: backend 119/119 (pg-mem), app 61/61. `npm run simulate` sends labelled simulated events.

- 18 Dec (Phase-2 R4): account roles caregiver / wearer (login made by the watch owner) / admin (`npm run set-role`); wrong role -> 403 + audit entry; per-IP API rate limit (`RATE_LIMIT_PER_MIN`, 300) plus login and /events limits -> 429; audit log (`GET /admin/audit`, admin page in the app); wearer SOS from the app; fake-SMS log masks phone and location. Seed adds wearer@ / admin@bindu.local. Tests: backend 151/151, app 75/75. Not deployed.

- Safe / unsafe zones (19 Dec, tests and simulated locations only, not deployed, no real GPS): caregiver taps the map to place a circle (5 m to 500 m, default 5 m for testing); leaving a safe or entering an unsafe zone raises an alert, SMS and push. The map itself is untested with a real Google key. GPS error is often larger than 5 to 10 m, so small zones will give false or late alerts. Tests: backend 165/165, app 87/88 (the ReadAloud server-voice test already failed on Node 22 before this).

- 18 Dec (Phase-2 R3 + NFR): event history filter by type and date (API `?type=&from=&to=`, app timeline filter); device status adds `worn` (last strap event) and `last_event`; end-to-end flow test; `npm run latency` (local Docker: alert on caregiver stream p95 44 ms, SMS marked sent ~3 s); coverage backend 95.5 % lines (threshold 60 %), app 55.7 %; `docker compose up --build` runs the whole stack seeded; root `npm test`. Tests: backend 153/153, app 77/77. Battery runtime and real-watch latency not measured.
- 20 Dec: the wearer's app SOS sends the phone's GPS position if allowed (4 s cap; body `{lat, lon, fix_age_s?}`), so R3.1 has a real location source without GPS on the watch. Checked in Chrome and tests (backend 169, app 104); not yet on a phone, not deployed.

- 18 Dec (Phase-2 R5): Read aloud (phone voice, server TTS fallback `/speak`, cached, 20/min per account), auto-read of new SOS/fall alerts (Settings toggle), 5-step onboarding with replay, ack error translated, Lighthouse a11y 100 at 360 px on 5 screens. Tests: backend 155/155, app 83/83.

## Open

- Session cookie needs `secure` behind HTTPS; SSE reconnect after API restart untested.
- No real OpenRouter key or watch traffic yet.
- Push not yet confirmed on a real phone. iOS push not done (needs APNs).

Next: [Phase 4](../Phase%204/context.md).
