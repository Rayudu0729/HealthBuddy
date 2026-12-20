# Pending work — 13 Dec 2026

Working list from 13 December; some items are done since. Current state: [current-status.md](current-status.md).

Combined from audits of the firmware, backend/deploy and app, plus the 13 Dec bench checks. **You** = needs hardware, accounts or config; **Code** = repo change. Nothing below has been shown working on hardware unless a bench log says so.

## 1. Hardware (forearm demo)

| # | Item | Who | Notes |
|---|---|---|---|
| 1 | Rewire audio and the Call button onto the back pads: amp DIN → GPIO38 (D11), Call/AI → GPIO11 (D19). Then rerun audio-check with `AUDIO_CHECK_AMP_DIN=38`, `AUDIO_CHECK_BUTTON=11` | You | Back pads verified 13 Dec (`D:\Bindu\pad-finder\recheck-summary.txt`); D7–D19 solder bridge removed. Frees D6/D7 for the LTE UART |
| 2 | SOS GPIO2 stuck LOW | You | 20 of 20 idle samples read LOW (current-status.md); it was HIGH on 2 Dec. Check for a short or bridge near D1 |
| 3 | MAX30102 gives no finger reading | You + Code | Capture raw IR. Check the 1.8 V/3.3 V pull-up note; maybe lower `CONTACT_IR_MIN` (vitals_algo.c) |
| 4 | Test the main firmware audio: gain, volume, amp on VUSB (silent on 3V3) | You | README still says "5V (or 3V3, quieter)", which is misleading |
| 5 | Voice on the watch: AI assistant, calls, prompts, missed-call cue | You | Code only. Live voice uses Sarvam |
| 6 | Tune the fall threshold (`IMPACT_G 2.5f // TODO`) and the stand-up thresholds | You + Code | Needs on-wrist recordings |
| 7 | VL53L1X reads about 32 % short; gray-target calibration never run | You | Obstacle alerts stay experimental |
| 8 | Strap reed switch (GPIO4), buzzer loudness, motor feel | You | Not bench-tested |
| 9 | Battery ADC divider: wire it and calibrate | You | The Plus's divider ratio is undocumented |
| 10 | **OLED: kept (decided 13 Dec).** Order the 1.3" SH1106 I2C, then wire it and write the display code | You + Code | parts-list.md still says "to order later" |
| 11 | Haptic braille | Decision | Still undecided |
| 12 | Measure current draw (idle, sensing, LTE); light sleep untested | You | |
| 13 | Wake word only has the "Hi ESP" placeholder; "Hey Bindu" needs Espressif's custom wake-word service | You | |

## 2. LTE (KTRON A7672S + GNSS ordered 12 Dec)

- When it arrives:
  - Run lte-check.
  - Use a 2 A peak supply with reverse-polarity protection.
  - Check PWRKEY behaviour.
  - Test the main LTE build.
- Check the Jio SIM in a phone; registration was denied earlier (CEREG 0,3).
- Code is written but untested:
  - HTTP over LTE, including `AT+HTTPREAD` for pairing
  - modem GNSS, which needs its antenna
- Final test: Wi-Fi off → SOS → LTE → backend → SMS.
- Code follow-ups:
  - BLE setup for LTE builds
  - voice/calls are Wi-Fi only

## 3. Pairing and setup

- Test on the watch:
  - code pairing with `PAIR_TEST_CODE`
  - BLE setup with the app on a phone; the setup code is printed on serial at boot
- Local `sdkconfig` files on other machines must drop `# CONFIG_BT_ENABLED is not set` before BLE builds in.
- **Remove `PAIR_TEST_CODE`** from the cluster once testing is done.

## 4. Backend and deploy (https://bindu.rayududev.live)

| # | Item | Who |
|---|---|---|
| 1 | **SMS:** httpSMS gateway phone + SIM; set `HTTPSMS_FROM` and `CAREGIVER_SMS_TO`, or per-watch contacts. Without the key no SMS is sent and the alert shows it as failed | You |
| 2 | Fail fast at startup when the httpSMS key is set but `HTTPSMS_FROM` is empty; show "SMS disabled" in the UI | Code |
| 3 | **Push (FCM):** Firebase project `bindu-2c383` exists. Needs `google-services.json`, the service-account secret and the k8s mount (prompt given 13 Dec) | You + Code |
| 4 | **Email:** `SMTP_*` not set; reset and invite links only appear in the pod log | You |
| 5 | **OpenRouter credits:** `/voice/ask`, `/pair/audio` and AI chat fail without them | You |
| 6 | Rate limits for `POST /auth/login` and for `/voice/ask` / `/voice/live` (paid APIs) | Code |
| 7 | Check the session cookie is `Secure` behind the tunnel, or set `COOKIE_SECURE=true` | You |
| 8 | Firewall NodePort 30300, which is open as plain HTTP on the node | You |
| 9 | Postgres backups (CronJob `pg_dump`); none today | Code |
| 10 | Pin image tags/digests; replace the seed-job image placeholder `ghcr.io/OWNER/...` | Code |
| 11 | Monitoring and alerts (outbox failures, SMS gateway heartbeat) | Code |
| 12 | Tests for the HttpSms, SMTP, FCM and RateLimiter adapters | Code |
| 13 | Single replica only (state in memory); SSE reconnect after a restart untested | Known limit |

## 5. App

- Install Android SDK **platform 37**, which the build needs; only 36 is installed.
- Build the APK with `VITE_API_BASE=https://bindu.rayududev.live`.
- Test on a phone:
  - BLE setup
  - push
  - native login
  - mic/live-call permissions
  - TalkBack
- iOS: never built. It needs a Mac, plus an APNs key for push.
- Translations (hi/te/mr/ta/kn) are machine-assisted and need a native speaker's review. All 371 keys are present in all six.
- Watch voice language is en/hi/te only, while the app has six languages. Decide whether to add mr/ta/kn.
- No live-voice status in the app; no automated accessibility checks; icon-only buttons need `aria-label`.

## 6. Stale docs to fix

- `current-status.md`:
  - "Docker image not built" and "commit 3d53c4c, 6 Dec" are out of date.
  - The test counts (backend 67, app 28) are old; now about 126 and 61.
  - Live voice/Sarvam is missing.
  - The 13 Dec pad check is not recorded.
- `backend/README.md`, `backend/deploy/README.md` and `Phases/Phase 3` still say "not deployed". The deploy env-var list is incomplete.
- `backend/API.md` marks Sarvam as untested; it now works from the pod.
- `firmware/README.md`:
  - still says "stubs"
  - "Reviewed 13 November"
  - names only the A7670C modem
- Phase 5 says "no replacement purchase recorded"; Phase 7 still says "verify GPIO38/GPIO11".
- `docs/build-tracker.md` was last reviewed 13 Nov; its checkboxes are stale.
- AGENTS.md lists only the tof-check and pin-check diagnostics; it's missing audio-check, lte-check and pad-finder.
- `app/README.md` says "no Firebase needed".
