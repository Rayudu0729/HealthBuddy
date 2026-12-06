# Phase 1 — Sensor bring-up and distance accuracy

Status: MPU6050 and VL53L1X work; VL53L1X accuracy unresolved, calibration on hold (since 22 Nov). Overview: [current-status](../../docs/current-status.md).

## Done

- MPU-6050 streams accel/gyro (WHO_AM_I 0x74, a clone value; address 0x68).
- VL53L1X: I²C ACK at 0x29, ID 0xEACC, ranging via ST ULD v3.5.5 (source and licence kept in `firmware/diagnostics/tof-check/main/vl53l1x`).
- Wiring: VCC→3V3, GND→GND, SDA→D4/GPIO5, SCL→D5/GPIO6; INT/SHUT unconnected. Breakout has pull-ups (~4.65 kΩ measured to VCC). D2/D3 alternate pins failed.

## Findings

- Readings are short and the error grows with distance (scale error, ~32 % short in the 22 Nov run). Long-mode medians: 10 cm → 67 mm, 30 cm → 204 mm. Short mode did not fix it; ROI change did not fix it.
- Offset and xtalk read 0 after init. ST's offset calibration needs a 17 % gray target at 140 mm; the user has none, so it was not run.
- A two-point correction (gain 1.460, +2 mm) was flashed (20 cm read 21.5 cm). A three-point fit (gain 1.449, −1 mm) is in `main.c` but not flashed. Valid only for 10–30 cm, not the 1.5 m obstacle range.
- Results shifted by up to ~2 cm with setup and between sessions; do not merge runs into one fit.
- I²C was intermittent (`ESP_ERR_INVALID_STATE` on ID/data-ready reads); the cause was never isolated. Long runs (314 s, 3,196 samples) had no errors.
- Raw logs: `data/samples/vl53l1x-2026-11-13-*`, `-11-14-*`, `-11-22-*`. Bench scripts: `firmware/tools/bench/`.

## Open

- Borrow a gray calibration target, follow ST's offset procedure, then verify at 10, 20, 50, 100 and 150 cm.
- Compare a second VL53L1X module. Obstacle alerts stay experimental until then.
- Invalid readings must never be reported as a clear path.

## Notes

- Use the official ESP-IDF monitor for capture (it resets the MCU); plain serial opens returned empty data. Capture on the PC the board is attached to; RDP COM redirection breaks on reset.

Links: [Phase 0](../Phase%200/context.md) · [Build tracker](../../docs/build-tracker.md) · [Parts](../../docs/parts-list.md) · [ST UM2510](https://www.st.com/resource/en/user_manual/um2510-a-guide-to-using-the-vl53l1x-ultra-lite-driver-stmicroelectronics.pdf) · [datasheet](https://www.st.com/resource/en/datasheet/vl53l1x.pdf)
