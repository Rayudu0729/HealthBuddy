# Phase 7 — Compact wearable integration

Status: deferred. Current plan is a forearm demo from parts on hand ([current-status](../../docs/current-status.md)). Compact-watch summary: [findings](../../docs/compact-watch-findings-2026-12-06.md).

## Done (forearm demo firmware, untested)

- Audio firmware: INMP441/MAX98357A I2S, hold-to-talk AI, double-tap call, optional wake word. One mic/amp/speaker serves AI and caregiver web-app calls.
- 17 Dec: caregiver calls dropped about 80 ms after accept (socket closed 1006). Fix in `voice_call.c`, code only: audio send timeout 20 → 200 ms (a timed-out send aborts the websocket), Wi-Fi power save off during calls. Next: build, flash and check a sustained call.
- 20 Dec: a call ended about a second after accept when an audio write timed out. The Wi-Fi build now drops a microphone frame if the socket times out before its header is sent. Partial writes still close the socket.
- 17 Dec (later): caregiver voice quiet and choppy. Code only: call RX gain (300%), jitter prefill 6 / size 25, mic sent from a separate task. Next: build, flash, tune gain on the bench.
- 19 Dec: call delay stayed high after a late burst, and background noise ducked the wearer's mic. Code only: watch and app remove the standing delay, ducking checked before the RX gain, ducked mic level 30%. Next: build, flash, try a real call.
- 17 Dec: triple-tap = assistant (listens until silence, reuses the wake-word VAD); double-tap call now waits 0.5 s for a possible third tap. Code only. OpenRouter credits are empty (402).
- 18 Dec: `/voice/ask` moved to Gemini (`VOICE_PROVIDER=gemini`), deployed `push-12181209`; works from a PC, not yet heard on the watch.
- Battery ADC needs an external 2×100k divider. Back-pad GPIO numbers need checking on the board.
- Night mode runs 22:00 to 06:00 IST. Wi-Fi starts SNTP after getting an IP address and can use the backend's HTTPS response date as a fallback. Optional light sleep (`tools/sdkconfig.sleep`) still needs current and MPU motion-wake measurements on hardware.
- MAX30102 and mini rocker switch ordered 6 Dec and received ([orders](../../docs/order-list-2026-12-04.md)).

## Audio bench, 13 December 2026

- [Standalone recorder](../../firmware/diagnostics/audio-check/README.md) built and flashed with ESP-IDF 5.5.6. The user heard the tone and sweep, then confirmed clear voice playback with 30% volume and automatic clip gain. The [serial excerpt](../../data/samples/audio-check-2026-12-13.txt) shows D7 start, stop about 12 seconds later and return to ready. Clips stay in RAM and play automatically at 30 seconds.
- Keep INMP441 VDD on 3V3 and both GND and L/R permanently grounded. MAX98357A VIN on VUSB drove the 4 Ω, 3 W speaker. The 3V3 amp trial was silent. See the [wiring diagram](../../firmware/diagnostics/audio-check/wiring.svg).
- D6/GPIO43 (amp DIN) and D7/GPIO44 (extra button) conflict with LTE. Verify the intended GPIO38 and GPIO11 routing before integration. Seeed maps these to [Plus D11 and D19](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/#xiao-esp32-s3-plus-back), respectively. The board photo did not show those labels. Main firmware gain, calls, wake word and SOS still need integrated tests.

- [Pad Finder recheck](../../firmware/diagnostics/pad-finder/README.md) verified D7 and D19 independently after solder removal and confirmed D18/GPIO12. The earlier GPIO38 touch confirmed the amp DIN pad. The modem and audio peripherals still need integrated tests on the intended wiring.

## Open

- Case, strap, battery and charging for the forearm demo: check fit, antenna clearance, charging isolation and battery lead. The Robu box is not bought.
- Compact phase: single small case, custom PCB (not started), measured runtime, RF and fit.
- Measure idle/sensing/vibration/LTE consumption; echo control for simultaneous calls.
- Evidence: battery-powered wrist prototype with measured fit/runtime and SOS over LTE. No waterproofing or production-readiness claims.
