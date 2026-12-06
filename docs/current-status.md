# Bindu — Current project status

Updated 6 December 2026. This is the single overview; phase files and other docs link here instead of repeating it.

## Direction

For the hackathon (about a week away) build a **forearm demo from the parts already ordered**. The compact watch and custom PCB are a later phase ([summary](compact-watch-findings-2026-12-06.md)). Parts status: [parts-list.md](parts-list.md).

## Code (commit 6d13127, 6 Dec) — compile/test only

- **Firmware** builds (Wi-Fi, LTE and wake-word variants):
  - LTE/Wi-Fi uplink with an NVS-persisted event queue (A7670C transport untested)
  - strap-open reed sensor, MAX30102 vitals, VL53L1X obstacle warning (gesture + haptics)
  - stand-up guard, battery ADC, ALERT mode exits after SOS
  - I2S audio, OpenRouter AI voice (hold = talk, double-tap = call caregiver, press = accept/hang up), optional wake word
  - pins allocated in Kconfig, listed in [firmware/README.md](../firmware/README.md)
- **Backend and dashboard:** support for all of the above, voice assistant, live-call WebSocket relay and call panel; deploy files in [backend/deploy](../backend/deploy/README.md). Tests: backend 39/39, app 10/10 pass.

## Bench evidence (hardware)

- **2 Dec, demo10** ([log](../data/samples/fallsos-2026-12-02-demo10-full-demo.txt)): MPU6050, DRV2605L and VL53L1X found on I²C; SOS hold sends an alert; a fall is cancelled with CANCEL; an uncancelled fall sends after the 10 s countdown. Buzzer (D0) and both buttons work. Wiring: [bench-wiring-full.svg](bench-wiring-full.svg).
- **VL53L1X:** ranges and returns ID 0xEACC, but reads about 32 % short (scale error, not offset) and I²C was intermittent. A gain fit is in the diagnostic only; not valid beyond 10–30 cm. See [Phase 1](../Phases/Phase%201/context.md).
- Nothing from the 6 Dec code has run on hardware.

## Not verified

- Back-pad GPIO numbers; fall/obstacle thresholds, mic gain and volume are guesses.
- No real OpenRouter or httpSMS calls; Docker image not built.
- Voice and calls are Wi-Fi only (not over LTE); no echo cancellation, only ducking.
- SOS line read LOW at boot (possible stuck button); buzzer loudness and motor feel unconfirmed.

## Still needed from the user

- OpenRouter API key.
- Android httpSMS gateway phone with SIM.
- Optional: NEO-6M GPS.

## Next

1. Bench-test the Wi-Fi uplink with the local backend.
2. Arrange the OpenRouter key, gateway phone and tunnel.
3. Test each part as it arrives.

## Scope and architecture

- Core: physical SOS, experimental fall detection with cancel, gesture obstacle feedback, strap-open notice, caregiver dashboard and SMS. No clinical accuracy, fall prevention, clear-path guarantee, battery runtime or watch size is established. Camera excluded.
- Stack: C / ESP-IDF / FreeRTOS on XIAO ESP32-S3 Plus; React/Vite app; Node/Express/PostgreSQL/SSE backend.
- Alert route: watch (Wi-Fi/LTE) → backend → httpSMS → Android gateway → caregiver. Keep credentials server-side.
- Wi-Fi CSI room motion is the last, optional phase ([Phase 8](../Phases/Phase%208/context.md)).

## Navigation

[Phase index](../Phases/README.md) · [Build tracker](build-tracker.md) · [Parts](parts-list.md) · [Orders](order-list-2026-12-04.md) · [Submission](project-submission.html)
