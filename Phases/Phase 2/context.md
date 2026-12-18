# Phase 2 — Local safety and obstacle assistance

Status: Fall + SOS demonstrated on the bench (2 Dec, demo10). Obstacle warning, stand-up guard and ALERT-exit code (6 Dec) are compile-only. Overview: [current-status](../../docs/current-status.md).

## Done

- Components `i2c_bus`, `feedback` (buzzer + DRV2605L), `buttons`, `fall_detect` (MPU-6050 ±8 g, 100 Hz), `alerts` (cancel window).
- Bench ([demo10 log](../../data/samples/fallsos-2026-12-02-demo10-full-demo.txt)): all I²C modules found; SOS held 1.5 s sends; fall (>2.5 g then 2 s still) starts a 10 s countdown with a beep per second; CANCEL inside it sends nothing; otherwise the alert sends.
- I²C boot probe retries up to 10×100 ms. Buzzer driven with a 2.7 kHz LEDC tone (works for active and passive).
- 6 Dec (untested): obstacle warning (forearm horizontal 1.5 s, then wrist bend; parking-sensor haptics), stand-up guard, ALERT mode exits on CANCEL or after 10 min, Kconfig pin allocation.

| Part | XIAO pin | GPIO |
| --- | --- | --- |
| Buzzer (active high) | D0 | 1 |
| SOS button to GND | D1 | 2 |
| CANCEL button to GND | D2 | 3 |
| I²C SDA (MPU 0x68, DRV2605L 0x5A) | D4 | 5 |
| I²C SCL, 100 kHz | D5 | 6 |

Wiring reference: [bench-wiring-full.svg](../../docs/bench-wiring-full.svg). Pin-check diagnostic: `firmware/diagnostics/pin-check` (beeps D0, logs D1/D2, checks SDA/SCL pull-ups, scans I²C).

- 18 Dec (Phase-2 R1, code only, not built here: no ESP-IDF on this PC): SOS hold 1.5 s -> 3 s, fall cancel window 10 s -> 15 s. The demo10 timings above are the old values.

## Open

- SOS line reads LOW ~0.9 s after boot (possible stuck button).
- Buzzer loudness and motor feel unconfirmed (if quiet, move the buzzer middle lead from 3V3 to 5V).
- Fall model (18 Dec, [ml/fall](../../ml/fall/README.md)) replaces the bench-tested rule: trained on public data only. Needs an ESP-IDF build, a flash and a side-by-side test against the old rule on the watch, with our own recordings. SOS during a fall countdown replaces it.
- Obstacle scanning needs the Phase 1 ToF accuracy fix; reject invalid/stale readings and signal sensor failure.
- Record response times, false activations and missed obstacles in supervised trials. One forward sensor cannot identify people or guarantee drop-off detection.

Next: [Phase 3](../Phase%203/context.md).
