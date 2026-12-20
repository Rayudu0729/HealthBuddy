# Bindu — Standalone Safety and Accessibility Wearable

Bindu is a standalone 4G wrist-wearable for older adults, blind and low-vision users, and their caregivers. Built for HackWithAditya 2026 (HealthTech track).

**Status (20 December 2026, Phase-2):** the forearm demo watch runs and sends SOS, fall, strap-open and heartbeat events to the live backend (https://bindu.rayududev.live), which sends caregiver SMS; backend 169 and app 104 tests pass. Proof for every Phase-2 check: [EVIDENCE.md](EVIDENCE.md). Next: 6 h battery run, fall-model accuracy on the watch itself, GPS on the watch (an SOS from the app already carries the phone's location). The compact watch and custom PCB are a later phase. Details: [docs/current-status.md](docs/current-status.md) · [phase index](Phases/README.md) · [parts](docs/parts-list.md).

## Features

| Feature | Code | Hardware-tested |
| --- | --- | --- |
| SOS button (hold 3 s) → caregiver alert | Done | Yes (Wi-Fi; 18–19 Dec on the live backend) |
| Fall detection with cancel countdown | Done; trained model since 18 Dec ([results](ml/fall/README.md)) | Countdown and old rule: yes (bench). Model: no |
| Stand-up guard (warns on fast stand-up / poor vitals) | Done | No |
| Alert uplink over Wi-Fi or A7672S LTE, with NVS-persisted queue | Done | Wi-Fi: yes, live backend. LTE: modem works on a separate ESP32 board (19 Dec), not yet from the watch |
| Strap-open notice (reed switch) | Done | Yes (48 removal alerts on the live backend) |
| Heart rate / SpO₂ (MAX30102) | Code only (20 Dec switch back) | No |
| Gesture-activated obstacle warning (VL53L1X + haptics) | Done | Sensor ranges but reads ~32 % short |
| Battery level and low-battery alert | Done | Low-battery events received from the real watch (14 on the live backend); level not calibrated |
| AI voice assistant via OpenRouter (hold button to talk), voice prompts in en/hi/te | Done | Speaker and mic: yes (bench, 13 Dec). Assistant on the watch: no |
| Live caregiver call (double-tap to call, press to accept/hang up) | Done | A 25 s call held on 17 Dec; later audio fixes not retested |
| Wake word (optional build) | Done | No |
| Caregiver dashboard: live events, vitals, battery, call panel, language | Done | Live at https://bindu.rayududev.live |
| SMS to caregiver via httpSMS gateway phone | Done | Yes (44/44 production SMS sent, p50 1–3 s) |
| GPS location (NEO-6M or modem GNSS, optional) on SOS/FALL, maps link in SMS; caregiver "Locate now" and live tracking (15 s fixes, auto-stop after 10 min) on an embedded Google Map | Done | No (GPS not wired) |
| Phone location on an SOS sent from the wearer's app | Done (20 Dec) | Checked in Chrome; not yet on a phone |
| Safe / unsafe zones on the map: alert on leaving a safe or entering an unsafe zone | Done | No (simulated locations only) |
| Missed-call alert (both directions, SMS if wearer unanswered) | Done | 1 event from the real watch on the live backend |
| Caregiver mobile app (Capacitor Android/iOS, notifications, FCM push) | Done | Signed release APK built; not yet installed on a phone |
| Dashboard in 6 languages (en/hi/te/mr/ta/kn) | Done | Translations need native review |
| MCP integrations: voice assistant uses caregiver-connected tools | Done | In-process test server only |
| Brand and premium UI (logo, icons, splash, dark mode) | Done | Screenshots only |
| Low-power sleep schedule | Done (light sleep off by default) | No |

No clinical-accuracy, fall-prevention or clear-path claims are made.

## Architecture

![Bindu architecture](docs/architecture.svg)

Watch (Wi-Fi/LTE) → Express API + PostgreSQL → React dashboard (SSE live updates) and httpSMS → Android gateway phone → caregiver SMS. Voice and calls go through the backend (Wi-Fi only for now). API keys stay server-side.

## Repo layout

| Folder | What |
| --- | --- |
| `firmware/` | ESP-IDF v5.5 / FreeRTOS firmware for the XIAO ESP32-S3 Plus ([README](firmware/README.md): pins, gestures, wiring) |
| `backend/` | Node/TypeScript/Express API, PostgreSQL, httpSMS, voice and call relay ([README](backend/README.md), [API](backend/API.md), [deploy](backend/deploy/README.md)) |
| `app/` | React/Vite caregiver dashboard ([README](app/README.md)) |
| `ml/` | Fall model training and results (`ml/fall`), server-side trend analysis plan |
| `data/` | Recorded bench sessions |
| `docs/`, `Phases/` | Status, parts, plan and per-phase context |

## Quick start (one command)

Needs only Docker. From the repo root:

```bash
docker compose up --build
```

Open http://localhost:3000. The stack (Postgres + API serving the dashboard) migrates and seeds itself:

| Login | Password | Role |
| --- | --- | --- |
| demo@bindu.local | bindu-demo-123 | caregiver, owner of watch `bindu-001` |
| wearer@bindu.local | bindu-demo-123 | wearer of `bindu-001` (sees it, can send SOS) |
| admin@bindu.local | bindu-demo-123 | admin (audit log only) |

Simulate the watch: `docker compose exec api node dist/simulate.js SOS` (or STRAP_CLOSED, FALL, HEARTBEAT --battery 80 ...). Without `HTTPSMS_API_KEY`/`HTTPSMS_FROM` no SMS is sent and the alert shows it as failed. Stop with `docker compose down` (`-v` also deletes the data).

### Environment variables

Local Docker needs none. For `npm run dev`, copy `backend/.env.example` to `backend/.env` (never commit it); the main ones:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres URL (default `postgres://bindu:bindu@localhost:5432/bindu`) |
| `SESSION_SECRET` | cookie signing secret (set a long random value outside local dev) |
| `DASHBOARD_ORIGIN` | dashboard URL for CORS and links |
| `HTTPSMS_API_KEY`, `HTTPSMS_FROM` | httpSMS gateway; unset = no SMS is sent, alerts show it as failed |
| `CAREGIVER_SMS_TO` | fallback SMS number when a watch has no emergency contacts |
| `RATE_LIMIT_PER_MIN` | API requests per minute per IP (default 300, 0 = off) |
| `OPENROUTER_API_KEY` / `GEMINI_API_KEY`, `VOICE_PROVIDER` | AI voice (optional) |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | FCM push (optional) |
| `MCP_SECRET_KEY` | MCP integrations (optional) |
| `SEED_CAREGIVER_EMAIL`, `SEED_CAREGIVER_PASSWORD` | `npm run seed` demo account |

Full list with comments: [backend/.env.example](backend/.env.example). App: `VITE_API_BASE`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_PUSH_ENABLED` ([app/README.md](app/README.md)).

### Tests and performance

```bash
npm run install:all   # once: backend + app dependencies
npm test              # all backend + app tests (one command)
npm run coverage      # coverage reports in backend/coverage and app/coverage (backend threshold 60 %)
npm run lint && npm run build
npm run latency       # with the Docker stack running: alert latency + 50 concurrent events
```

- End-to-end flow test: [backend/test/e2e-flow.test.ts](backend/test/e2e-flow.test.ts) (sign up, pair, SOS with GPS, live alert, SMS, status, history filter, acknowledge, removal).
- Flow test of the app's real pages: [app/src/App.flow.test.tsx](app/src/App.flow.test.tsx) (sign-in, live SOS, acknowledge, wearer SOS with location, language switch).
- Latency (18 Dec, local Docker, simulated SOS): alert on the caregiver stream p95 44 ms, SMS marked sent p95 about 3 s (outbox polls every 3 s); [result](data/samples/latency-2026-12-18-docker-local.json). Real watch over Wi-Fi: about 4–7 s from watch to SMS ([EVIDENCE.md](EVIDENCE.md)); LTE is not measured yet.
- Battery runtime (target 6 h) is not measured yet. Procedure: charge fully, boot the Wi-Fi demo build (heartbeat every 60 s), leave it running untouched, then filter the watch history by Heartbeat: runtime = last heartbeat minus first.

### Development without Docker for the API

```bash
# Database
docker compose up -d db

# Backend
cd backend && cp .env.example .env && npm install && npm run migrate && npm run seed && npm run dev

# Dashboard
cd app && npm install && npm run dev

# Firmware (ESP-IDF environment loaded)
cd firmware
idf.py -B build-demo menuconfig   # Wi-Fi, backend URL, device token (kept in git-ignored sdkconfig)
idf.py -B build-demo build
idf.py -B build-demo -p COMx flash monitor
```

Low on memory? Skip the Vite dev server: run `npm run build` in the repo root, set `APP_DIST=../app/dist` and `DASHBOARD_ORIGIN=http://localhost:3000` in `backend/.env`, then `npm start` in `backend/` and open http://localhost:3000.

LTE and wake-word builds, and the full pin map, are in [firmware/README.md](firmware/README.md). Coding-agent rules and commands: [AGENTS.md](AGENTS.md).

Open items (keys, gateway phone, Firebase files, `MCP_SECRET_KEY`, Android SDK 37, GPS, translation review, hardware bring-up): [docs/current-status.md](docs/current-status.md).

## Team workflow

- Commit your own work under your own Git name (the ownership viva checks history); branch per feature, PR, lead reviews.
- Never commit API keys, Wi-Fi passwords or device tokens (`backend/.env` and firmware `sdkconfig` are git-ignored).

## Event dates (IST; verify with organiser)

- 17 Dec — baseline freeze
- 18–20 Dec — 48-hour on-site build

Submission proof: [EVIDENCE.md](EVIDENCE.md) · [current status](docs/current-status.md). Earlier documents: [November abstract](docs/project-submission.html) · [original plan](docs/HackWithAditya-Plan.html)

## Credits

- [ESP-IDF](https://github.com/espressif/esp-idf), FreeRTOS and [ESP-SR](https://github.com/espressif/esp-sr) (Espressif)
- STMicroelectronics VL53L1X Ultra Lite Driver
- [OpenRouter](https://openrouter.ai) (speech-to-text, chat, text-to-speech), [httpSMS](https://httpsms.com)
- React, Vite, Express, PostgreSQL, Tailwind, Capacitor
- [Model Context Protocol](https://modelcontextprotocol.io) (MCP integrations)
