# VL53L1X distance diagnostic

Standalone ESP-IDF v5.5.6 project for XIAO ESP32-S3 Plus, using STSW-IMG009 ULD v3.5.5. USB Serial/JTAG console, 16 MB flash, SDA GPIO5 (D4), SCL GPIO6 (D5), 100 kHz I2C by default. Sensor VCC to 3V3, GND to GND; leave INT/SHUT unconnected for the single-sensor setup. Separate from Bindu's main firmware and OTA layout. Overview: [current-status.md](../../../docs/current-status.md).

## Active application (14 November)

Ranging `main.c` plus ST ULD, D4/GPIO5 SDA, D5/GPIO6 SCL, **50 kHz**, short mode (1), 50 ms budget, 100 ms period. It verifies ID 0xEACC, waits for boot, initialises the ST driver and reports offset/crosstalk read after init. Valid status-0 samples print cm (raw mm / 10.0) and raw mm; other statuses are labelled invalid. No calibration correction added. Bus errors include the ESP-IDF error and register address; waits are bounded and communication errors stop the diagnostic instead of reusing stale data. Every measurement logs `TOF_QUALITY` fields (status, raw distance, ambient, signal per SPAD, SPAD count) from the same ULD result block, with no extra reads or calibration writes; these are ULD fields, not calibrated reflectance.

Short mode did not remove the ~2 cm short reading at 20 cm (white target); physical setup varied across the session, so no single correction is established. ST UM2510 specifies a 17 % gray target at 140 mm for offset calibration, followed by host storage/reapplication of the returned value; the white-card tests are not that setup. Latest five-minute 20 cm capture: 3,196 valid samples over 314.14 s, mean 196.642 mm, range 174–208 mm, zero invalid readings, zero I2C errors (raw log/summary under `data/samples`; 14 November quality log is the raw evidence).

`main/communication_check.c` is the original address/ID-only diagnostic (not compiled by default). It reports idle levels on GPIO5/GPIO6, probes 0x29, scans 0x08–0x77 if the probe fails and reads the ID only after an ACK; digital high is not a voltage or signal-quality measurement. To use it, change `main/CMakeLists.txt` to compile `communication_check.c` instead of `main.c` and the ST API source (to restore ranging, compile `main.c` and `vl53l1x/VL53L1X_api.c` with the `vl53l1x` include directory).

## Build and monitor

Activate the ESP-IDF environment, change to this directory, run `idf.py build`. With the intended board confirmed, `idf.py -p COM3 flash monitor` (recheck the port). Flashing replaces the running application and partition table with this diagnostic's factory layout. Exit the monitor with Ctrl+]. Build/flash logs are in ignored `tmp/tof-check`.

## Evidence log

**13 November 2026**
- Communication-only build probed ESP_ERR_NOT_FOUND. After user wiring/voltage checks and a reflash, six IDs returned 0xEACC; cause not established.
- Ranging build: 147 valid samples, zero invalid, zero I2C errors; raw 107–117 mm (mean 111.69 mm). Target distance unconfirmed, so not an accuracy validation (`data/samples/vl53l1x-2026-11-13-ranging.txt`). Earlier 1 November accuracy discrepancies and intermittent faults remain relevant.
- Confirmed 10 cm target: 157 valid readings, raw mean 79.6624 mm (74–87 mm). Confirmed 20 cm target: 21 valid readings, raw mean 170.6667 mm (167–175 mm), then ESP_ERR_INVALID_STATE on reads at registers 0x0030/0x0031 and on the stop-ranging write 0x0087. Both runs used the ESP-IDF monitor, whose startup resets the MCU. Offset=0 mm, xtalk=0 after init. No constant correction validated; bus reliability and accuracy unresolved. Transcripts in `data/samples` and Phase 1 context.
- Next: controlled readings at known 10, 20 and 50 cm measured from the optical windows.

**14 November 2026**
- *Hash-verified unmodified ranging build, rev 0fa8f47 (D:\Bindu, COM17):* first ID read failed with ESP_ERR_INVALID_STATE. The communication-only build (hashes verified) over five cycles: SDA=1/SCL=1, no ACK at 0x29 (ESP_ERR_NOT_FOUND), zero devices and zero bus errors per scan. Monitor reset the MCU at startup and was closed. Not proof of sensor failure or adequate pull-ups; check sensor-side power, ground, continuity, shutdown state and signalling. No distance samples.
- *Alternate pins:* communication diagnostic on SDA D2/GPIO3, SCL D3/GPIO4; ID reads at 50 kHz even when the probe fails (ESP-IDF 5.5.6 `i2c_master_probe` uses a fixed 100 kHz, so the scan stays at 100 kHz). Five cycles: idle inputs high, no ACK at 0x29, zero scanned devices, failed 50 kHz ID reads (ESP_ERR_INVALID_STATE). Earlier MPU6050 substitution on D4/D5 repeatedly ACKed at 0x68 with the same scanner. User measured VCC 3.27 V, SDA/SCL 3.26 V, XSHUT 3.24 V and SDA-to-VCC/SCL-to-VCC 4.65 kohm unpowered. This raises suspicion of the breakout or its contacts; damage not confirmed.
- *Communication restored on D4/D5:* with the original mapping (orange VCC to 3V3, yellow GND, red SDA to D4/GPIO5, brown SCL to D5/GPIO6) and 50 kHz ID reads, five cycles ACKed 0x29 (100 kHz probe) and returned ID 0xEACC. Cause not isolated (wiring handling, reset and read speed all changed). No distance readings; no reliability/accuracy claim.
- *Confirmed 20 cm ranging attempt:* white card at 20 cm; ID 0xEACC, offset=0 mm, xtalk=0, 26 valid-status samples from 31 to 355 mm (mean 196.69 mm). The large variation means the mean is not an accuracy pass; scene stability unconfirmed. At uptime 3021 ms the interrupt-clear write 0x0086 failed with ESP_ERR_INVALID_STATE and ranging stopped; stop write 0x0087 also failed. Communication stays intermittent even at 50 kHz. Evidence: `data/samples/vl53l1x-2026-11-14-target-20cm*`. No correction applied.

## Vendor source

`main/vl53l1x` holds unmodified API/core `VL53L1X_api.c` and `VL53L1X_api.h`, API/platform `vl53l1_platform.h` and `vl53l1_types.h`, and `API/LICENSE.txt` from the user-downloaded STSW-IMG009.zip. ESP-IDF platform functions are in `main/main.c`; the STM32 platform implementation is not copied. Preserve vendor notices and licence terms.

Official source: https://www.st.com/en/embedded-software/stsw-img009.html
ZIP SHA256: 5E8114C0F036CF8FAF30E19B3D864455B2459DB50DBF6CAFC7480E13A58A10A1
