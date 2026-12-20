# Bindu — Current project status

Updated 20 December 2026. This is the single overview; phase files and other docs link here instead of repeating it.

## Direction

For the hackathon (about a week away) build a **forearm demo from the parts on hand**. The compact watch and custom PCB are a later phase ([summary](compact-watch-findings-2026-12-06.md)). All 4 and 6 December orders were reported received by 12 December. Parts status: [parts-list.md](parts-list.md).

## Code (commit 3d53c4c, 6 Dec) — compile/test only

- **Firmware** (Wi-Fi, LTE and wake-word builds pass):
  - LTE/Wi-Fi uplink with an NVS-persisted event queue (replacement modem works on a plain ESP32; XIAO retest pending)
  - Wi-Fi time sync starts after the watch gets an IP address. A successful HTTPS response from the backend can set the clock if SNTP has not completed.
  - 18 Dec (Phase-2 R1, code only): SOS hold 3 s, fall cancel window 15 s
  - strap-open reed sensor, MAX30102 vitals on the I2C bus (20 Dec: switched back from the HW-827 analog pulse sensor, which is dropped; code only, not compiled with ESP-IDF or tested on hardware), VL53L1X obstacle warning (gesture + haptics), stand-up guard, battery ADC
  - I2S audio, OpenRouter AI voice (hold = talk, triple-tap = talk until silence (17 Dec, code only), double-tap = call caregiver, press = accept/hang up), optional wake word
  - fall model (18 Dec, code only, not built with ESP-IDF, untested on hardware): random forest trained on public WEDA-FALL data replaces the impact-then-still rule. On unseen people it caught 92.6 % of acted falls with 3.1 % false alarms; the old rule got 76.9 % / 18.4 % ([ml/fall](../ml/fall/README.md)). The old rule still runs and is logged for comparison
  - optional NEO-6M GPS (off by default, UART on back pads GPIO40/39): SOS/FALL carry the last fix if < 10 min old. Showcase overlay `tools/sdkconfig.wifi-neo6m` (19 Dec, not compiled yet): Wi-Fi uplink, NEO-6M on the modem's D6/D7 wires, no modem ([wiring](forearm-wiring-wifi-neo6m.svg))
  - 19 Dec bench: the replacement A7672S (A7672S-FASE, firmware A7672M7_V1.11.1) gave 0 UART bytes through the XIAO while fed from a LiPo on its BAT pad. On a plain ESP32 with 5 V on its VCC pin it worked: Jio registered (CSQ 24–26), SMS accepted, a call connected, HTTP 200; GNSS on but no fix yet indoors. The [LTE wiring](forearm-wiring-lte.svg) now feeds modem VCC from the XIAO 5V pin (USB bench only), with VDD and the BAT pad open; not yet retested on the XIAO
  - memory (19 Dec, not compiled or measured on hardware): Wi-Fi / TLS / BLE buffers and the call jitter buffer moved to PSRAM, free-memory and per-task stack log every minute, AI replies no longer fall back to internal RAM ([firmware README](../firmware/README.md), Memory)
  - optional modem GNSS as GPS source (A7672S, `BINDU_GPS_SOURCE_MODEM`), with LTE uplink (`tools/sdkconfig.lte-gnss`) or, since 19 Dec, Wi-Fi uplink with the modem used only as GPS (`tools/sdkconfig.wifi-gnss`, no SIM). The 19 Dec changes are checked on a PC only (parser samples, simulated modem), not compiled with ESP-IDF or run on hardware
  - on-demand location (16 Dec, code only, not compiled here): polls `/api/v1/device/location/poll` every `BINDU_LOCATE_POLL_S` (30 s) while the link is up; answers "Locate now" and uploads the last fix every 15 s during tracking; reports "no fix" / "disabled" without GPS
  - missed-call cue and voice prompt on the watch
  - Wi-Fi calls drop an unsent microphone frame if the WebSocket write times out before sending it.
  - modem calls in LTE builds (16 Dec, compile-only): dial the first emergency contact, answer, hang up, incoming calls ring only from caregiver numbers (caller ID); numbers from `POST /api/v1/device/call-numbers`. Audio on the modem's own mic/speaker pins, or (overlay `tools/sdkconfig.lte-bridge`, compile-only) through the watch mic/amp with an analog bridge: the A7672S has no PCM
  - 16 Dec: commit 0e81aa4 Wi-Fi, LTE and LTE+GNSS builds pass (ESP-IDF 5.5.6, run on the other PC)
  - LTE PPP (16 Dec, compile-only, untested): `BINDU_LTE_PPP` (overlay `tools/sdkconfig.lte-ppp`) runs the A7672S through esp_modem in CMUX: PPP on one channel (esp_netif, so uplink and AI voice use esp_http_client as on Wi-Fi), AT for calls/GNSS on the other
  - pins in Kconfig, listed in [firmware/README.md](../firmware/README.md)
- **Backend** (tests 136/136 pass; deployed to pocket-k3s, https://bindu.rayududev.live, FCM enabled 13 Dec): events, voice assistant, live-call WebSocket relay, location + maps link in SMS, on-demand location (Locate now, tracking sessions 15 s / max 15 min, SSE `location` / `location_state`), MISSED_CALL both ways (SMS when the wearer's call is unanswered), native bearer-token auth, FCM push (firebase-admin) for SOS/FALL/STRAP_OPEN/BATTERY_LOW/MISSED_CALL to owner + caregivers (SMS stays primary; dead tokens removed), deploy files in [backend/deploy](../backend/deploy/README.md).
- **Accounts and pairing (12 Dec, in progress):** caregiver sign-up, password reset by email (SMTP optional), Add watch by 6-digit pairing code, up to 5 emergency contacts per watch (SMS to each; `CAREGIVER_SMS_TO` is fallback), sharing a watch by invite. Firmware pairing was confirmed on the XIAO via a phone hotspot.
- **BLE setup (13 Dec, bench-tested):** app (Android/iOS) finds `BINDU_xxxxxx`, takes the 8-char setup code from serial/sticker, sends Wi-Fi over ESP-IDF BLE provisioning (Security 1), then claims the watch with the pairing code it returns. 6-digit code entry stays as fallback (web, LTE). The Android-to-watch setup passed over a phone hotspot. LTE builds have no BLE yet.
- **OLED pairing:** the watch home screen shows the eight-character setup code during offline Bluetooth provisioning and the six-digit pairing code once the backend issues it.
- **MCP integrations:** caregivers connect remote MCP servers per watch (Settings → Integrations); the voice assistant uses the enabled tools. Read-only tools run directly, action tools need a spoken "yes", SOS always wins. Needs `MCP_SECRET_KEY`; SSRF guard. Tested against an in-process server only. See [backend/README](../backend/README.md).
- **Gemini Live provider (16 Dec, tests only):** `VOICE_LIVE_PROVIDER=gemini` runs hands-free `/voice/live` on Google AI Studio (`GEMINI_API_KEY`, model `models/gemini-4-live`) with all MCP tools; action tools run only after the wearer's spoken "yes" (`confirm_action`). Real API checked with text input only (16 Dec): tool calls, ask-then-yes flow and spoken replies work; mic audio, hi/te and the watch relay are untested.
- **Dashboard** (tests 72/72, lint and build pass): Device page location card with Locate now / Start-Stop tracking and an embedded Google Map (pin + trail; `VITE_GOOGLE_MAPS_API_KEY`, plain links without it), static map previews on SOS/FALL rows; premium Tailwind v4 redesign with motion (reduced-motion safe), light/dark, responsive. UI in en/hi/te/mr/ta/kn with switcher; translations need native review. Screenshots in [docs/ui](ui/). See [app/README](../app/README.md).
- **Phase-2 R4 roles and audit (18 Dec, deployed to pocket-k3s `push-12182108` with R3 + NFR):** caregiver / wearer / admin roles with 403 on a wrong role, 429 rate limits on the whole API, login and watch events, admin-only audit log of critical actions (no phones, coordinates or secrets), wearer SOS button in the app. See [API.md](../backend/API.md) and [Phase 3](../Phases/Phase%203/context.md).

- **Zones:** Safe / unsafe zones (19 Dec, tests and simulated locations only, not deployed, no real GPS): caregiver taps the map to place a circle (5 m to 500 m, default 5 m for testing); leaving a safe or entering an unsafe zone raises an alert, SMS and push. The map itself is untested with a real Google key. GPS error is often larger than 5 to 10 m, so small zones will give false or late alerts. See [API.md](../backend/API.md).

- **Phone GPS on app SOS (20 Dec, tests and Chrome only, not deployed):** the wearer's SOS button sends the phone's position if allowed (max 4 s wait), stored on the event and alert and linked in the SMS. Android and iOS location permissions added; APK not rebuilt. Tests now 169 backend / 104 app, app lines 76.8 %; Lighthouse 100 on 7 pages at 360 px ([result](../data/samples/lighthouse-a11y-360-2026-12-20.json)).
- **Phase-2 R3 + NFR (18 Dec):** history filter by type/date, worn / last-event status, end-to-end flow test, latency script (local Docker: alert on caregiver stream p95 44 ms, queue to fake SMS sender ~3 s, no real SMS sent; [result](../data/samples/latency-2026-12-18-docker-local.json)), coverage (backend 95.5 % lines), one-command `docker compose up --build`. Not measured: 6 h battery runtime, latency from a real watch. Run steps: [README](../README.md#quick-start-one-command).

- **Phase-2 R5 (18 Dec, deployed to pocket-k3s `push-12182151`):** app in en/hi/te (+mr/ta/kn) with language switch; Read aloud on alerts and watch status, new SOS/fall alerts read aloud by themselves (phone voice te-IN/hi-IN, else server TTS `POST /api/v1/speak`); 5-step onboarding with language choice, replay in Settings; Lighthouse accessibility 100 on login, watches, watch, alerts and settings at 360 px ([result](../data/samples/lighthouse-a11y-360-2026-12-18.json)). Server TTS on the cluster made 4.5 s of Telugu audio in ~3 s (not yet listened to on a phone); Telugu wording needs a native-speaker check.
- **SMS recipients (19 Dec, `push-12190010`):** alert SMS go to the watch's emergency contacts, else to the phones of accounts linked to it, else `CAREGIVER_SMS_TO`. Production httpSMS uses the user API key; a test SMS to the gateway phone was delivered on 18 Dec.
- **Maps key at runtime (19 Dec):** the backend serves `GOOGLE_MAPS_API_KEY` (k8s Secret `bindu-secrets`) to the dashboard at `/config.js`, so the key changes with a pod restart, no rebuild. Production currently holds a placeholder key, so maps show Google's error until the real key is set. The APK still uses the build-time `VITE_GOOGLE_MAPS_API_KEY`.
- **Watch alert screen (19 Dec, firmware, compiled only):** after an SOS/fall the OLED switches from "Sending..." to "Alert sent to caregiver" once the backend accepts it (before, it stayed on "Sending..." until CANCEL or 10 min). Not yet flashed or seen on the watch.

- **Mobile app:** Capacitor 9 Android/iOS projects in `app/`, app id `com.rayudu.bindu`; bearer-token login, local notifications, FCM push (Android, channel `bindu_alerts`). Debug APK builds (13 Dec) with JDK 21 (`C:\Program Files\Android\openjdk\jdk-21.0.8`) and `VITE_API_BASE` + `VITE_PUSH_ENABLED=true`. iOS needs a Mac; iOS push not done (needs APNs). Signed release APK also builds in Docker (19 Dec, `app/android/Dockerfile`, same key as the 18 Dec APK; not yet installed on a phone).
- **Brand:** dot + pulse-ring logo in teal and gold, icons, splash, branded loaders. Guide: [brand.md](brand.md); images in [docs/brand](brand/).

## Bench evidence (hardware)

[Forearm wiring and staged bench-test plan](forearm-wiring-plan.md)

- **16 Dec, A7672S LTE board arrived** — Full forearm wiring including the modem is drawn in [forearm-wiring-lte.svg](forearm-wiring-lte.svg) (not powered or tested). No boost needed: C11+ beeps to the regulator output (module VBAT, 3.4–4.2 V), and the unpopulated 2-hole pad by L1 beeps to C11+ and GND, so the switched LiPo goes into that pad (+ hole marked) and the VCC header stays open. 17 Dec: all parts bought (antennas, SIM, bridge passives); the SVG now draws every wire pin to pin, including a 100k/100k battery divider on GPIO10. See [Phase 5](../Phases/Phase%205/context.md#a7672s-wiring-16-dec-untested).

- **15–16 Dec, forearm OLED** — The 0.96-inch SSD1306 rendered the queued SOS screen and the clock. The clock showed the time after the XIAO joined Wi-Fi. COM17 logged `pin allocation ok (13 pins)` and detected the OLED at `0x3C` at both 400 and 100 kHz. The MPU6050, MAX30102, DRV2605L and VL53L1X were absent in both tests, and a later boot at 100 kHz logged an I²C timeout. After rewiring (18 Dec, reported by the user, no log saved yet) the MPU6050 and VL53L1X are detected. See [OLED wiring and bench status](../Phases/Phase%201/context.md#forearm-oled-bench). The panel worked after correcting the SOS switch on build `0fcf45e`. No fresh SOS appeared in subsequent boot captures. The 100 kHz build includes the CANCEL display fix. CANCEL, the fall countdown and no-contact vitals still need bench verification.

- **14 Dec, caregiver voice call** — COM17 showed an incoming caregiver ring at 00:04:31.852 IST. The watch auto-answered in ALERT mode and logged `call active` at 00:04:36.861 IST, then `call ended (socket lost)` at 00:04:36.979 IST. The retry captured another incoming ring at 00:06:12.326 IST and TLS connection timeouts around it. The timeouts were not tied to the call socket. A sustained call, two-way audio, and the watch-originated double-tap call remain unverified.
- **17 Dec, call drop on accept** — relay logs (now logging close codes) showed the watch accept a caregiver call, then its call socket close with code 1006 after 79 ms; the watch did not reboot. Likely cause: `call_send_audio` used a 20 ms send timeout, and esp_websocket_client aborts the connection when a send times out. Fix (code only, not built here — ESP-IDF missing on this PC — and untested on hardware): 200 ms audio send timeout, Wi-Fi power save off during a call.
- **17 Dec, call audio** — after the send fix a call held 25.6 s (04:50 IST) with no drop, but caregiver voice was quiet and broken up on the watch. Fix (code only, not compiled, untested): `BINDU_CALL_RX_GAIN_PCT` (default 300%, clipped), jitter buffer prefill 3 → 6 frames and size 12 → 25 (existing `sdkconfig` files keep the old values until changed), mic frames sent from their own `call_tx` task so a slow send drops a frame instead of stalling the speaker.
- **19 Dec, home page for all wearers** — signed-out visitors now get a public home page (`app/src/pages/Landing.tsx`): pick older people, blind and low-vision people, school children or bikers and see what the watch does for them; sign-in moved to `/login`. The signed-in home and sign-in use the same photos ([brand.md](brand.md)). It says that use beyond older people is still being tested and that crashes are not detected. Checked in Chrome at 360–1440 px, light and dark; not on a phone, not deployed; translations need a native check.
- **19 Dec, app redesign** — new dawn / night theme with our own illustrations, home summary (online, worn, open alerts, lowest battery), readings on each watch card, illustrated onboarding and sign-in ([brand.md](brand.md)); the empty Alerts page card, which never became visible, is fixed. Checked in Chrome at 360–1440 px, light and dark; not yet on a phone, not deployed.
- **19 Dec, no demo behaviour left on by default** — without `HTTPSMS_API_KEY` the server marked alert SMS as "sent" although only a fake sender logged them; now they show as failed ("SMS is not set up on this server"). `BINDU_STANDUP_DEMO_ALWAYS` is off by default (it warned on every stand-up). The app shows worn as unknown once the watch is offline. Not deployed or flashed.
- **19 Dec, call delay** — after a late burst both playback buffers stayed full for the rest of the call (watch up to 500 ms, app up to 400 ms), and the mic ducking compared the caregiver audio after its 300 % gain, so background noise cut the wearer's voice. Fix (logic tested on a PC; firmware not compiled, not tried in a real call): both sides remove the standing delay back to ~120 ms, ducking is checked before the gain, `BINDU_CALL_DUCK_PCT` default 10 → 30 (existing `sdkconfig` files keep 10).
- **18 Dec, `/voice/ask` on Gemini** — `VOICE_PROVIDER=gemini` moves `/voice/ask`, spoken prompts and the pairing code off OpenRouter to the Gemini key: STT `gemini-3.5-flash-lite`, chat `gemini-3.5-flash-lite` (MCP tools and spoken confirm kept), TTS `gemini-3.8-flash-tts` voice Kore. A PC run against the real API answered a question, ran a confirmed action and raised SOS from Hindi speech, about 6 s per turn. Deployed to pocket-k3s (`push-12181209`). Not yet heard on the watch.

- **17 Dec, AI not answering** — the backend has no `/voice/ask` request from the watch at all (`voice_exchanges` empty). The wearer was triple-tapping, which the firmware did not support (taps 1–2 = call caregiver, tap 3 = hang up). Added triple-tap = assistant with listen-until-silence (code only, untested). Also: the OpenRouter account is out of credits (HTTP 402), so `/voice/ask` and voice prompts fail until credits are added or the voice path moves to Gemini; the watch has no `/voice/live` client.

- **13 Dec, physical strap switch** — Reed continuity tracked the magnet on the meter. After reconnecting the reed to D3 and GND, COM17 showed CLOSED at 23:56:11.649 IST and a fresh magnet-triggered OPEN at 23:56:35.917 IST. Firmware queued `00000014-0000-8004-b251-2884858aa49c` for that opening. The full queue dropped an older event. The final re-close, HTTP delivery, and matching caregiver event remain unconfirmed.

- **13 Dec, strap GPIO4/D3** — COM17 at 115200 reported OPEN at boot. Bringing the magnet near did not produce CLOSED during the first observation. With the magnet away, bridging D3 to GND produced CLOSED at 23:46:07.808 IST. Removing the jumper produced OPEN at 23:46:20.494 IST and queued `00000010-0000-8005-8d6e-2884858aa49c`. The serial read was subsequently canceled. Reed-switch continuity, physical strap transitions, HTTP delivery, and caregiver app confirmation remain pending. See [Phase 6](../Phases/Phase%206/context.md).

- **13 Dec, BLE watch setup** — XIAO ESP32-S3 Plus on COM17 advertised after reboot with saved Wi-Fi credentials. The fixed Android app opened the setup-code field and delivered Wi-Fi credentials over BLE. The test access point timed out during authentication; provisioning reported failure and accepted a second attempt. A phone hotspot assigned an IP. TLS certificate validation passed, pair/start returned HTTP 201, and pair/status confirmed pairing with HTTP 200. BLE provisioning stopped after pairing. The watch uploaded queued bench events.

- **13 Dec, [pad-finder recheck](../firmware/diagnostics/pad-finder/README.md)** — After solder removal, D7/GPIO44 and D19/GPIO11 read open on the meter and triggered independently. D18/GPIO12 also passed. D11/GPIO38 was confirmed before the repair and booted HIGH afterward. LTE UART operation remains to be tested.

- **13 Dec, [audio-check](../firmware/diagnostics/audio-check/README.md)** — The user heard clear voice playback after two D7 presses on the XIAO ESP32-S3 Plus. The standalone recorder uses the LTE UART pins and leaves SOS inactive. See [Phase 7](../Phases/Phase%207/context.md) before integrating.

- **2 Dec, demo10** ([log](../data/samples/fallsos-2026-12-02-demo10-full-demo.txt)): MPU6050, DRV2605L and VL53L1X found on I²C; SOS hold sends an alert; a fall is cancelled with CANCEL; an uncancelled fall sends after the 10 s countdown. Buzzer (D0) and both buttons work. Wiring: [bench-wiring-full.svg](bench-wiring-full.svg).
- **VL53L1X:** ranges and returns ID 0xEACC, but reads about 32 % short (scale error, not offset) and I²C was intermittent. A gain fit is in the diagnostic only; not valid beyond 10–30 cm. See [Phase 1](../Phases/Phase%201/context.md).
- **LTE bench:** The XIAO and both UART wires passed loopback. The A7670C answered over USB but returned zero bytes over the XIAO UART. Jio registration was denied after setting jionet, with no specific reject cause reported. The A7670C later smoked after a reversed battery connection and is out of service. See [Phase 5](../Phases/Phase%205/context.md).

## Not verified

- The LTE data path and phone apps remain unverified. Verify back-pad GPIOs, fall/obstacle thresholds and main firmware audio levels on hardware.
- No real OpenRouter, httpSMS or third-party MCP calls. FCM is live on the server but no push confirmed on a phone yet.
- APK built, not yet installed on a phone; iOS untouched.
- AI voice is Wi-Fi only on hardware; over LTE it needs the PPP build, compile-only. LTE calls are code only; the analog call bridge is unbuilt and untested (component values are first guesses). Wi-Fi calls: no echo cancellation, only ducking.
- SOS GPIO2 read LOW in 20 of 20 idle samples with the internal pull-up enabled; buzzer loudness and motor feel unconfirmed.

## Still needed from the user

- OpenRouter API key; Android httpSMS gateway phone with SIM.
- `MCP_SECRET_KEY`.
- Optional: NEO-6M GPS (wiring in [firmware/README.md](../firmware/README.md)).
- Native-speaker review of the hi/te/mr/ta/kn translations.

## Night mode / light sleep
- `is_night()` works from the synced clock (22:00-06:00 IST default). Optional light sleep (`tools/sdkconfig.sleep`, off by default) with button + MPU6050 motion wake is code-complete, builds, untested on hardware. Open: fall-detect polling still wakes the CPU; MPU motion detect without the high-pass filter is unverified.

## Next

1. Bench-test the Wi-Fi uplink with the local backend.
2. Arrange the OpenRouter key, gateway phone, Firebase files and tunnel.
3. Build the APK and try it on a phone.
4. Bench-test the received parts individually. Verify the Jio SIM in an LTE phone, fit antennas, feed the modem VCC pin 5 V from the XIAO 5V pin (USB), then bench the A7672S over UART.

## Scope and architecture

- Core: physical SOS, experimental fall detection with cancel, gesture obstacle feedback, strap-open notice, caregiver dashboard and SMS. No clinical accuracy, fall prevention, clear-path guarantee, battery runtime or watch size is established. Camera excluded.
- Stack: C / ESP-IDF / FreeRTOS on XIAO ESP32-S3 Plus; React/Vite app; Node/Express/PostgreSQL/SSE backend.
- Alert route: watch (Wi-Fi/LTE) → backend → httpSMS → Android gateway → caregiver. Keep credentials server-side.

## Navigation

[Phase index](../Phases/README.md) · [Build tracker](build-tracker.md) · [Parts](parts-list.md) · [Orders](order-list-2026-12-04.md) · [Submission](project-submission.html)
