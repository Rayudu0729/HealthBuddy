# Phase 1 — Sensor bring-up and distance accuracy

Status: MPU6050 and VL53L1X work; VL53L1X accuracy unresolved, calibration on hold (since 22 Nov). Overview: [current-status](../../docs/current-status.md).

## Done

- MPU-6050 streams accel/gyro (WHO_AM_I 0x74, a clone value; address 0x68).
- VL53L1X: I²C ACK at 0x29, ID 0xEACC, ranging via ST ULD v3.5.5 (source and licence kept in `firmware/diagnostics/tof-check/main/vl53l1x`).
- Wiring: VCC→3V3, GND→GND, SDA→D4/GPIO5, SCL→D5/GPIO6; INT/SHUT unconnected. Breakout has pull-ups (~4.65 kΩ measured to VCC). D2/D3 alternate pins failed.

## Findings

- 15 Dec OLED bench on COM17: SSD1306 at 0x3C initialized at 400 kHz and 100 kHz with SDA GPIO5 and SCL GPIO6. Neither boot detected the MPU6050, MAX30102, DRV2605L or VL53L1X. Sensor wiring and power need a bench check.
- Readings are short and the error grows with distance (scale error, ~32 % short in the 22 Nov run). Long-mode medians: 10 cm → 67 mm, 30 cm → 204 mm. Short mode did not fix it; ROI change did not fix it.
- Offset and xtalk read 0 after init. ST's offset calibration needs a 17 % gray target at 140 mm; the user has none, so it was not run.
- A two-point correction (gain 1.460, +2 mm) was flashed (20 cm read 21.5 cm). A three-point fit (gain 1.449, −1 mm) is in `main.c` but not flashed. Valid only for 10–30 cm, not the 1.5 m obstacle range.
- Results shifted by up to ~2 cm with setup and between sessions; do not merge runs into one fit.
- I²C was intermittent (`ESP_ERR_INVALID_STATE` on ID/data-ready reads); the cause was never isolated. Long runs (314 s, 3,196 samples) had no errors.
- Raw logs: `data/samples/vl53l1x-2026-11-13-*`, `-11-14-*`, `-11-22-*`. Bench scripts: `firmware/tools/bench/`.

## Forearm OLED bench

The 0.96-inch, 128×64 OLED shares the XIAO ESP32-S3 Plus I²C bus with the MPU6050, DRV2605L and VL53L1X (the HW-827 pulse sensor that replaced the MAX30102 on 19 Dec is analog, on D0). Wire it with USB and battery disconnected. Use existing bus pull-ups and keep jumpers under 10 cm.

| OLED header | XIAO connection |
| --- | --- |
| V1 | GND, verified by continuity to the module's 1− pad |
| V2 | 3V3 |
| SCL | D5 / GPIO6 (`BINDU_PIN_I2C_SCL`) |
| SDA | D4 / GPIO5 (`BINDU_PIN_I2C_SDA`) |

ESP-IDF 5.5.6, HealthBuddy `0fcf45e`, COM17. The bench settings were `BINDU_DISPLAY_ENABLE=y`, `BINDU_DISPLAY_CTRL_SSD1306=y` and `BINDU_DISPLAY_I2C_ADDR=0x3C`. The last bench build used `BINDU_DISPLAY_I2C_HZ=100000` after testing 400000. COM17 showed `pin allocation ok (13 pins)` and `SSD1306 at 0x3C, 100000 Hz`. The SOS screen showed “Alert queued”, “No network” and “Retrying”. The clock later displayed the time.

The initial startup SOS came from an SOS switch wired to ground even when released. Moving the switch wire to a leg that closes only when pressed fixed the continuity check. Subsequent boot captures showed no fresh SOS. A local CANCEL screen fix was built and flashed. The physical CANCEL response, fall countdown and no-finger vitals screen still need verification.

All four other I²C devices failed detection at both OLED clock rates. A later boot at 100 kHz logged `I2C software timeout`. With the XIAO disconnected from the breadboard and powered only by USB, the same meter read approximately 3.7 V at 3V3 and 5.63 V at VBUS. Meter accuracy and actual rail voltage are unresolved. Verify the readings before reconnecting the modules.

## Open

- Borrow a gray calibration target, follow ST's offset procedure, then verify at 10, 20, 50, 100 and 150 cm.
- Compare a second VL53L1X module. Obstacle alerts stay experimental until then.
- Invalid readings must never be reported as a clear path.

## Notes

- Use the official ESP-IDF monitor for capture (it resets the MCU); plain serial opens returned empty data. Capture on the PC the board is attached to; RDP COM redirection breaks on reset.

Links: [Phase 0](../Phase%200/context.md) · [Build tracker](../../docs/build-tracker.md) · [Parts](../../docs/parts-list.md) · [ST UM2510](https://www.st.com/resource/en/user_manual/um2510-a-guide-to-using-the-vl53l1x-ultra-lite-driver-stmicroelectronics.pdf) · [datasheet](https://www.st.com/resource/en/datasheet/vl53l1x.pdf)
