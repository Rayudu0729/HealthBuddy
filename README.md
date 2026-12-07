# Bindu — Standalone Safety and Accessibility Wearable

Bindu is a standalone 4G wrist-wearable for older adults, blind and low-vision users, and their caregivers. Built for HackWithAditya 2026 (HealthTech track).

**Status (6 December 2026):** feature code for the forearm demo is written; everything builds and the backend/app tests pass, but **none of the new code has run on hardware yet**. The compact watch and custom PCB are a later phase. Details: [docs/current-status.md](docs/current-status.md) · [phase index](Phases/README.md) · [parts](docs/parts-list.md).

## Features

| Feature | Code | Hardware-tested |
| --- | --- | --- |
| SOS button → caregiver alert | Done | Yes (2 Dec bench, Wi-Fi) |
| Fall detection with cancel countdown | Done | Yes (bench), thresholds experimental |
| Stand-up guard (warns on fast stand-up / poor vitals) | Done | No |
| Alert uplink over Wi-Fi or A7670C LTE, with NVS-persisted queue | Done | Wi-Fi only; LTE modem not arrived |
| Strap-open notice (reed switch) | Done | No (parts not arrived) |
| Heart rate / SpO₂ (MAX30102) | Done | No (sensor ordered) |
| Gesture-activated obstacle warning (VL53L1X + haptics) | Done | Sensor ranges but reads ~32 % short |
| Battery level and low-battery alert | Done | No |
| AI voice assistant via OpenRouter (hold button to talk), voice prompts in en/hi/te | Done | No (audio parts not arrived) |
| Live caregiver call (double-tap to call, press to accept/hang up) | Done | No |
| Wake word (optional build) | Done | No |
| Caregiver dashboard: live events, vitals, battery, call panel, language | Done | Runs locally |
| SMS to caregiver via httpSMS gateway phone | Backend done | No (gateway phone not set up) |
| GPS location (NEO-6M, optional) on SOS/FALL, maps link in SMS | Done | No (GPS not wired) |
| Missed-call alert (both directions, SMS if wearer unanswered) | Done | No |
| Caregiver mobile app (Capacitor Android/iOS, notifications, FCM push) | Done | No (no APK built or run) |
| Dashboard in 6 languages (en/hi/te/mr/ta/kn) | Done | Translations need native review |
| MCP integrations: voice assistant uses caregiver-connected tools | Done | In-process test server only |
| Brand and premium UI (logo, icons, splash, dark mode) | Done | Screenshots only |
| Low-power sleep schedule | Done (light sleep off by default) | No |
| Wi-Fi CSI room-motion experiment ([Phase 8](Phases/Phase%208/context.md)) | Not started | — |

No clinical-accuracy, fall-prevention or clear-path claims are made.

## Architecture

Watch (Wi-Fi/LTE) → Express API + PostgreSQL → React dashboard (SSE live updates) and httpSMS → Android gateway phone → caregiver SMS. Voice and calls go through the backend (Wi-Fi only for now). API keys stay server-side.

## Repo layout

| Folder | What |
| --- | --- |
| `firmware/` | ESP-IDF v5.5 / FreeRTOS firmware for the XIAO ESP32-S3 Plus ([README](firmware/README.md): pins, gestures, wiring) |
| `backend/` | Node/TypeScript/Express API, PostgreSQL, httpSMS, voice and call relay ([README](backend/README.md), [API](backend/API.md), [deploy](backend/deploy/README.md)) |
| `app/` | React/Vite caregiver dashboard ([README](app/README.md)) |
| `ml/` | Walking-stability and anomaly experiments |
| `data/` | Recorded bench sessions |
| `docs/`, `Phases/` | Status, parts, plan and per-phase context |

## Quick start

```bash
# Database
docker compose up -d db

# Backend
cd backend && cp .env.example .env && npm install && npm run migrate && npm run dev

# Dashboard
cd app && npm install && npm run dev

# Firmware (ESP-IDF environment loaded)
cd firmware
idf.py -B build-demo menuconfig   # Wi-Fi, backend URL, device token (kept in git-ignored sdkconfig)
idf.py -B build-demo build
idf.py -B build-demo -p COMx flash monitor
```

LTE and wake-word builds, and the full pin map, are in [firmware/README.md](firmware/README.md). Coding-agent rules and commands: [AGENTS.md](AGENTS.md).

## Still needed

- OpenRouter API key, Android httpSMS gateway phone with SIM, Firebase files, `MCP_SECRET_KEY`, Android SDK 37, optional NEO-6M GPS, native review of translations.
- Hardware bring-up of each part as it arrives; verify back-pad GPIOs, thresholds, mic gain and volume.

## Team workflow

- Everyone commits their own work under their own Git name; the ownership viva checks commit history.
- Branch per feature, open a pull request, the lead reviews.
- Never commit API keys, Wi-Fi passwords or device tokens (`backend/.env` and firmware `sdkconfig` are git-ignored).

## Event dates (IST; verify with organiser)

- 17 Dec — baseline freeze
- 18–20 Dec — 48-hour on-site build

Submission: [project-submission.html](docs/project-submission.html) · [PDF](output/pdf/Bindu-Project.pdf) · [full plan](docs/HackWithAditya-Plan.html)

## Credits

- [ESP-IDF](https://github.com/espressif/esp-idf), FreeRTOS and [ESP-SR](https://github.com/espressif/esp-sr) (Espressif)
- STMicroelectronics VL53L1X Ultra Lite Driver
- [OpenRouter](https://openrouter.ai) (speech-to-text, chat, text-to-speech), [httpSMS](https://httpsms.com)
- React, Vite, Express, PostgreSQL, Tailwind, Capacitor
- [Model Context Protocol](https://modelcontextprotocol.io) (MCP integrations)
