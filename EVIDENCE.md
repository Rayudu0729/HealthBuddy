# Bindu — Phase-2 evidence (Team Givers, HWA26-7DWY)

Proof for each Phase-2 check, R1–R5 and NFR. Every row names a file, test or measurement in this repo or on the live
server. Status is one of **Met**, **Partly met** or **Not met**. Where a check is not fully met, the row says so.
Captured 19 Dec 2026; tests, coverage, Lighthouse and local latency re-measured on 20 Dec.

Live system: https://bindu.rayududev.live (backend on k3s, image `push-12190010`). Real watch on it: `bindu-9588fe`.

## Summary

| Req | Check | Status | Main evidence |
| --- | --- | --- | --- |
| R1.1 | ESP32-S3 + MPU6050 + button + vibration + distance sensor on the wrist | Partly met | Forearm demo build (XIAO ESP32-S3, MPU6050, VL53L1X, motor); real watch sent 311 events to production |
| R1.2 | SOS held 3 s → caregiver app within 10 s | Met | `SOS_HOLD_MS 3000`; real watch: SOS uplink p50 2.8 s, SMS 1.2 s later |
| R1.3 | Fall → alert with 15 s cancel window | Met | `FALL_CANCEL_WINDOW_S 15`; real watch: 4 FALL, 2 FALL_CANCELLED |
| R1.4 | Removing the watch → removal alert | Met (reed switch, not IR) | 48 STRAP_OPEN alerts from the real watch, each with an SMS |
| R2.1 | ≥ 150 labelled IMU windows | Met (public data) | WEDA-FALL: 969 recordings (350 falls, 619 activities) |
| R2.2 | Lightweight model running on the ESP32 | Partly met | 60-tree random forest in plain C on the watch; parity test vs trained model; not yet measured on the watch |
| R2.3 | Held-out fall recall ≥ 90 %, false alarms ≤ 5 % | Met | Leave-one-person-out: 92.6 % recall, 3.1 % false alarms |
| R2.4 | Obstacle: faster vibration when closer, ≥ 3 levels | Met in code | 3 pulse levels: 120 / 300 / 700 ms |
| R3.1 | Events stored with time and location | Met (phone GPS) | Wearer's app SOS carries the phone's GPS fix; `events.device_ts`, `received_at`, `lat`/`lon`; tests |
| R3.2 | App shows battery, worn / not worn, last event | Met | Watch status card; tests |
| R3.3 | SMS/push for SOS and fall within 15 s | Met | Production: 44/44 SMS sent; SOS p50 1.2 s, fall p50 3.3 s, max 7.6 s |
| R3.4 | History filter by type and date | Met | `HistoryFilter.test.tsx`, e2e test |
| R4.1 | Roles wearer / caregiver / admin, 403 on wrong role | Met | `backend/test/roles.test.ts` |
| R4.2 | Validation, 429 rate limits, no crashes | Met | zod on every body; rate limiter; tests |
| R4.3 | Hashed passwords, secrets in .env, no sensitive fields leaked | Met | bcrypt; `.env` git-ignored; tests |
| R4.4 | Audit log of critical actions, admin-only | Met | `audit_log` table, `/api/v1/admin/audit`; tests |
| R5.1 | English, Telugu, Hindi with a language switch | Met | `app/src/locales/{en,te,hi}.json` (+mr/ta/kn); key-parity test |
| R5.2 | Key alert read aloud in the chosen language | Met | Read aloud (phone te-IN/hi-IN voice, else server TTS) |
| R5.3 | 360 px, no horizontal scroll, Lighthouse ≥ 90 | Met | Lighthouse accessibility 100 on 7 pages at 360 px (20 Dec) |
| R5.4 | Onboarding ≤ 5 steps, replayable | Met | 5-step onboarding; replay in Settings |
| NFR.1 | Alert latency < 10 s; ≥ 6 h on battery | Partly met | Latency met (real watch about 4 s to SMS); battery not measured |
| NFR.2 | Tests with one command, coverage ≥ 60 % | Met | `npm test`: 169 backend + 104 app tests pass; lines covered: backend 95.6 %, app 76.8 % |
| NFR.3 | End-to-end test of the main flow | Met | `backend/test/e2e-flow.test.ts` |
| NFR.4 | One-command setup + README | Met | `docker compose up --build`; README run steps, env vars, test commands |

## R1 — Wrist prototype

- **Hardware (forearm demo):**
  - XIAO ESP32-S3 Plus, MPU6050 IMU, SOS and cancel buttons, vibration motor, VL53L1X distance sensor, OLED, strap reed switch.
  - Pins are in [firmware/README.md](firmware/README.md).
  - This is a forearm build, not the compact watch; the compact watch and PCB are a later phase.
- **SOS:**
  - Hold for 3 s: `SOS_HOLD_MS 3000` in [buttons.h](firmware/components/buttons/include/buttons.h).
  - The alert goes to `POST /api/v1/events`, which sends an SSE event to the caregiver app, an SMS and an FCM push.
- **Fall:**
  - 15 s cancel countdown on the OLED: `FALL_CANCEL_WINDOW_S 15` in [alerts.c](firmware/components/alerts/alerts.c).
  - CANCEL during the countdown sends nothing. CANCEL after sending posts `FALL_CANCELLED`, and the backend cancels the alert.
- **Removal:** reed switch on the strap ([strap.c](firmware/components/strap/strap.c)) sends `STRAP_OPEN` / `STRAP_CLOSED`. It is a magnetic switch, not skin-contact or IR.
- **Real watch on production** (`bindu-9588fe`, 18–19 Dec):

  | Event | Count |
  | --- | --- |
  | HEARTBEAT | 168 |
  | STRAP_CLOSED | 65 |
  | STRAP_OPEN | 48 |
  | BATTERY_LOW | 14 |
  | FALL | 4 |
  | SOS | 3 |
  | CALL_STARTED / CALL_ENDED | 3 / 3 |
  | FALL_CANCELLED | 2 |
  | MISSED_CALL | 1 |

  - Each SOS, FALL and STRAP_OPEN opened an alert. Every one of them got an SMS.
  - Since 19 Dec the OLED shows "Alert sent" once the backend accepts the alert. This change is compiled but not yet flashed.

## R2 — Fall model and obstacle feedback

Details: [ml/fall/README.md](ml/fall/README.md). Raw numbers: [results.json](ml/fall/results/results.json).

- **Data:**
  - WEDA-FALL public wrist dataset: 969 recordings from 25 people (350 falls, 619 daily activities such as walking, sitting and wrist movements).
  - This is public data, not windows we recorded ourselves.
- **Model:**
  - Random forest of 60 trees on 24 features, exported to C (`fall_forest.h`). It runs on the watch with no network.
  - `test_parity.py` checks that the watch C code gives the same answers as the trained model.
- **Result on held-out people** (leave-one-person-out):

  | Detector | Falls caught | False alarms |
  | --- | --- | --- |
  | Old threshold rule | 76.9 % | 18.4 % |
  | **Trained model** | **92.6 %** (95 % CI 89.3–94.9) | **3.1 %** (2.0–4.7) |

- **Limits:**
  - The falls were acted by young people.
  - The sensor in the dataset is a Fitbit, not our MPU6050.
  - Accuracy has not yet been measured on the Bindu watch.
  - No clinical-accuracy or fall-prevention claim is made.
- **Obstacle feedback:** pulse period by distance in [obstacle.c](firmware/components/obstacle/obstacle.c): near 120 ms, mid 300 ms, far 700 ms (3 levels).
  - The bench VL53L1X ranges, but reads about 32 % short ([data/samples](data/samples/)). No clear-path claim is made.

## R3 — Backend and app

- **Storage:** every event has the device time, the server time and optional `lat`/`lon`/`fix_age_s`. A GPS location adds a maps link to the SMS.
  - Phone GPS (20 Dec): an SOS from the wearer's app sends the phone's position if allowed. The app waits at most 4 s for it, so location never holds back an SOS ([phoneLocation.ts](app/src/lib/phoneLocation.ts)). Checked in Chrome with a set position; not yet on a phone.
  - Tests: `api.test.ts` ("stores an optional GPS location…"), `roles.test.ts` ("app SOS carries the phone GPS fix…"), `phoneLocation.test.ts` and `location.test.ts`.
  - The real watch has no GPS wired yet, so its production events have no location.
- **Live status:** battery, worn / not worn (from the strap) and last event, pushed over SSE. Tests: `DeviceExtras.test.tsx`, `live.test.ts`.
- **SMS** (httpSMS gateway phone, test tier):
  - 44 of 44 production SMS were sent, none failed.
  - Time from alert to SMS sent:

    | Alert | Count | p50 | max |
    | --- | --- | --- | --- |
    | SOS | 3 | 1.2 s | 2.8 s |
    | FALL | 3 | 3.3 s | 7.6 s |
    | STRAP_OPEN | 38 | 2.0 s | 7.2 s |

  - Delivery to the phone was confirmed by httpSMS for the 18 Dec test SMS (within 5 s).
- **SMS recipients:** the watch's emergency contacts, else the phone numbers of accounts linked to the watch, else a server fallback number. Test: `api.test.ts`.
- **History filter:** by type and date range. Tests: `HistoryFilter.test.tsx` and the e2e test.

## R4 — Security

Tests: [roles.test.ts](backend/test/roles.test.ts) and `accounts.test.ts`.

- **Roles:** caregiver (owner or member), wearer and admin. A wrong role gets 403:
  - A wearer cannot acknowledge alerts or change settings.
  - A caregiver cannot read the audit log.
  - The admin cannot see watch data.
- **Validation:**
  - zod schemas on every request body, with 400 on bad input.
  - A central error handler, so bad input never crashes the server.
- **Rate limits:**
  - Every API route is rate-limited per IP and returns 429 with Retry-After.
  - Login, sign-up, password reset, pairing, app SOS, TTS and watch events have stricter limits.
- **Secrets and data:**
  - Passwords are hashed with bcrypt and never returned.
  - Device and session tokens are stored as hashes.
  - API keys exist only on the server (`.env` or Kubernetes secrets, both git-ignored).
  - SMS logs mask phone numbers and remove locations.
- **Audit log:** critical actions are recorded with user, time, action and result: login (and failed logins), sign-up, password reset, pairing, watch settings change, watch removal, contacts update, wearer account creation, alert acknowledge, and denied access. Only admins can read it, at `/api/v1/admin/audit`.

## R5 — Languages and accessibility

- **Languages:** English, Telugu and Hindi, plus Marathi, Tamil and Kannada.
  - Every screen string comes from [app/src/locales](app/src/locales).
  - `i18n.test.tsx` fails if any language is missing a key.
  - The Telugu wording still needs a native-speaker check.
- **Read aloud:** alerts and watch status are spoken in the chosen language.
  - It uses the phone's te-IN / hi-IN voice when the phone has one; otherwise the server's TTS (`POST /api/v1/speak`).
  - New SOS and fall alerts are read aloud on their own. Test: `ReadAloud.test.tsx`.
- **360 px:** Lighthouse accessibility score is 100 on home, login, watches, watch, alerts, settings and add watch at 360×740, measured after the 19 Dec redesign ([result](data/samples/lighthouse-a11y-360-2026-12-20.json)).
- **Onboarding:** 5 steps, starting with language choice. It can be replayed from Settings.

## NFR — Performance, tests, setup

- **Latency (20 Dec, simulated, local Node + PostgreSQL, no SMS gateway):** alert on the caregiver stream p50 9 ms, p95 15 ms over 10 runs; 50 of 50 concurrent events accepted ([result](data/samples/latency-2026-12-20-local.json)).
- **Latency (18 Dec, simulated, local Docker):**
  - Alert on the caregiver stream: p95 44 ms.
  - SMS marked sent: p95 about 3 s.
  - 50 concurrent events: all OK.
  - Result: [latency-2026-12-18-docker-local.json](data/samples/latency-2026-12-18-docker-local.json). Script: `npm run latency`.
- **Latency (real watch over Wi-Fi):**
  - Watch to server: p50 2.8 s for SOS and 3.1 s for falls (only events sent after the watch's clock synced).
  - Server to SMS sent: 1.2–3.3 s.
  - Total about 4–7 s, under the 10 s target.
- **Battery:** the 6 h run is **not measured yet**. The procedure is in the README.
- **Tests (20 Dec, clean clone, Node 22):**
  - `npm test` runs everything: backend 169/169 pass (18 files), app 104/104 pass (25 files).
  - `npm run lint` is clean.
- **Coverage** (`npm run coverage`):

  | Part | Lines | Statements |
  | --- | --- | --- |
  | Backend | 95.6 % | 89.2 % |
  | App | 76.8 % | 73.3 % |

- **App flow test:** [App.flow.test.tsx](app/src/App.flow.test.tsx) runs the real pages: sign-in, live SOS, acknowledge, wearer SOS with location, language switch.
- **End-to-end test:** [e2e-flow.test.ts](backend/test/e2e-flow.test.ts) covers sign-up, pairing, emergency contact, SOS with GPS, live alert, SMS with a map link, status, history filter, acknowledge and removal.
- **Setup:** `docker compose up --build` starts Postgres and the API with the dashboard, seeded with demo logins. The [README](README.md) has run steps, env vars and test commands.
- **Firmware build:** the Wi-Fi demo compiles with ESP-IDF v5.5 (19 Dec).
- **Android release APK:** built and signed (3.5 MB, targetSdk 37); not yet installed on a phone.

## Next steps

- 6 h battery run on the watch (not measured yet).
- Fall-model accuracy on the Bindu watch itself (not measured yet).
- Skin-contact or IR wear sensor; a reed switch is used instead.
- GPS wired on the watch; until then location comes from the phone.
- A native-speaker review of the Telugu text.
