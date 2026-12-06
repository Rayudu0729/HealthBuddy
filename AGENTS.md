# AGENTS.md — HealthBuddy (Bindu)

Shared instructions for coding agents (Codex reads this file; Claude Code loads it via `CLAUDE.md`).

## Project

Bindu is a safety wearable for elderly users: physical SOS, fall detection with cancel, strap-open notice, vitals, obstacle feedback, AI voice and caregiver calls. Alerts go watch (Wi-Fi/LTE) → backend → httpSMS → caregiver.

- Current status, direction and open items: [docs/current-status.md](docs/current-status.md) — read it first.
- Parts: [docs/parts-list.md](docs/parts-list.md). Phases: [Phases/README.md](Phases/README.md).
- Current goal: forearm demo from already-ordered parts for the hackathon. The compact watch and PCB are a later phase.

## Layout

| Path | What |
| --- | --- |
| `firmware/` | ESP-IDF v5.5 C firmware for XIAO ESP32-S3 Plus; components in `firmware/components/` |
| `firmware/diagnostics/` | standalone bench sketches (tof-check, pin-check) |
| `backend/` | Node/Express/TypeScript + PostgreSQL + SSE; API in `backend/API.md` |
| `app/` | React/Vite caregiver dashboard |
| `docs/`, `Phases/` | status, parts and per-phase context |
| `data/samples/` | small bench logs (raw recordings are ignored) |

## Commands

Backend (`cd backend`): `npm run build`, `npm test`, `npm run dev`, `npm run migrate`, `npm run simulate`. Local DB: `docker compose up -d db` from the repo root.

App (`cd app`): `npm run build`, `npm run lint`, `npm test`; `npm run cap:sync` (build + Capacitor sync, Node 24+).

Firmware (`cd firmware`, ESP-IDF environment loaded):
- Wi-Fi demo: `tools\build_demo.cmd` (or `idf.py -B build-demo build`)
- LTE check: `idf.py -B build-lte -DSDKCONFIG=build-lte/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.lte" build`
- Wake word: `idf.py -B build-ww -DSDKCONFIG=build-ww/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.wakeword" build`
- Flash: `idf.py -B build-demo -p COMx flash monitor`

Before calling work done, run the build and tests for every part you changed and report the results honestly.

## Rules

- **Secrets:** never commit Wi-Fi passwords, device tokens or API keys. Firmware secrets live in git-ignored `sdkconfig` (never `sdkconfig.defaults`); backend secrets in `.env`. The OpenRouter key stays server-side only.
- **Env secrets:** `MCP_SECRET_KEY` and `FIREBASE_SERVICE_ACCOUNT_FILE` live in backend `.env`; `google-services.json` (Android) is never committed.
- **Locales:** any new UI string goes into all six `app/src/locales/*.json` (en/hi/te/mr/ta/kn).
- **Brand:** assets are in `app/public/brand` plus [docs/brand.md](docs/brand.md).
- **Pins:** all GPIOs are Kconfig options in `components/pins` (`bindu_pins.h`); don't hard-code pins. Pin map is in `firmware/README.md`.
- **Hardware truth:** nothing from the 6 Dec code has run on hardware. Don't claim a feature works on the device unless a bench log shows it; label thresholds and gains as untested.
- **Safety wording:** no clinical-accuracy, fall-prevention or clear-path claims. Invalid sensor readings must never be reported as safe.
- **Docs:** when status changes, update `docs/current-status.md` and the relevant `Phases/*/context.md`; keep them short and current (git keeps history).
- **Git:** commit or push only when asked. Don't commit `.claude/` or `firmware/diagnostics/pin-check/sdkconfig`.
- **Style:** small, surgical changes that follow the surrounding code; no speculative features.
- **Communication:** ask a clarifying question when a request is ambiguous; keep explanations brief.
