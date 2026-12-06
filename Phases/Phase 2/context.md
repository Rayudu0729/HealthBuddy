# Phase 2 — Local safety and obstacle assistance

Planned: 13 November 2026 (Asia/Calcutta). Status: in progress — Fall + SOS demonstrated end to end on the bench (2 December, demo10): all I²C modules found, SOS sent, a fall cancelled with CANCEL, and a fall sent after the 10 s countdown. Sending is still a log stub, and obstacle work has not started.

**Code update — 6 December 2026 (evening):** 
Added firmware for the obstacle warning (VL53L1X; the gesture is forearm horizontal for 1.5 s, then a wrist bend; haptics like a parking sensor), the stand-up guard, an ALERT-mode exit after SOS (CANCEL, or automatically after 10 min), and Kconfig pin allocation. Compile-only: both builds pass. No hardware test yet; thresholds are untuned.

Build the local watch behaviours for blind/low-vision users and older adults after Phase 1 sensor validation. Obstacle work waits on the Phase 1 ToF accuracy issue.

## Requirements and work

- [ ] Import the validated local VL53L1X diagnostic into the main firmware, preserving the ST license and version.
- [x] Integrate MPU6050 readings, DRV2605L/motor, buzzer and debounced physical buttons. (Hardware run 2 Dec, demo10; buzzer loudness and motor feel still to be confirmed by ear and hand.)
- [~] Implement physical SOS activation and clear acknowledgement; reserve the SOS control for emergencies. (1.5 s hold works on hardware; the SOS line read LOW right at boot in demo8/demo10 and pincheck9 — check for a stuck button; the mode stays ALERT after an SOS.)
- [x] Implement the cancel/test interaction without ambiguous button actions. (Separate CANCEL button; cancelled a fall countdown on hardware, demo10.)
- [ ] Implement forearm-forward obstacle scanning and evaluate the proposed wrist-bending activation; add a sensor only if evidence shows the IMU cannot detect the interaction.
- [ ] Provide distinct activation/deactivation patterns, distance-dependent vibration and optional sound.
- [ ] Reject invalid/stale distance readings and signal sensing failure instead of implying a clear path.
- [ ] Evaluate experimental fall detection using controlled recordings and a cancellation window.
- [ ] Prioritise SOS and urgent obstacle feedback over informational notifications.

## 22 November 2026 Fall + SOS firmware

New components `i2c_bus`, `feedback` (buzzer + DRV2605L patterns) and `buttons`; `fall_detect` now reads the MPU-6050 at ±8 g, 100 Hz; `alerts` adds the cancel window. `idf.py -B build-demo build` in `firmware/` passes with no warnings. Sending is a log stub; no network upload yet.

| Part | XIAO pin | GPIO |
| --- | --- | --- |
| Buzzer (active high) | D0 | 1 |
| SOS button to GND | D1 | 2 |
| CANCEL button to GND | D2 | 3 |
| I²C SDA (MPU 0x68, DRV2605L 0x5A) | D4 | 5 |
| I²C SCL, 100 kHz | D5 | 6 |

Behaviour: SOS held 1.5 s → confirm pattern, alert sent. Impact > 2.5 g then 2 s still → 10 s countdown with a beep each second; CANCEL inside the window sends nothing. A missing MPU or DRV2605L disables only fall detection or haptics. Known gaps: mode stays ALERT after sending; SOS during a fall countdown replaces it; thresholds are untuned.

First flash on the personal PC (`D:\Bindu\fallsos-flash`) produced a 24-byte capture with only a bootloader fragment, so no runtime evidence yet. Re-capture with button and fall tests is next.

### 22 November 2026 bench wiring progress

The DRV2605L header is soldered and the board is in the breadboard at the end away from the XIAO, with pins in row E (INT, SDA, SCL, GND, VIN). It is not wired yet. The vibration motor, buzzer and buttons are not connected yet. The MPU-6050 and VL53L1X keep their existing wiring.

Breadboard notes: the two halves are numbered in opposite directions and the power rails break in the middle, so use pin names rather than hole numbers. With USB-C pointing right, the XIAO pins on the purple/blue-wire side are D0–D6 starting from the USB end; the other side is 5V, GND, 3V3 starting from the USB end. The XIAO GND, 3V3, D4 and D5 strips have no free holes.

Agreed wiring plan:

1. Move the VL53L1X GND (orange) and 3V3 (yellow) jumpers to the − and + rails, and wire the freed XIAO holes to the same rails. Bridge both rails across the middle break.
2. Move the VL53L1X SDA (dark blue) and SCL (green) jumpers to the DRV SDA/SCL strips, and wire the freed XIAO holes to the same strips (daisy chain). Wire DRV GND to −, VIN to +; leave INT open. Attach the motor to the +/− pads.
3. Buzzer: − to −, middle to +, S to D0.
4. SOS and CANCEL buttons across the centre gap: one leg to −, the diagonally opposite leg to D1 (SOS) or D2 (CANCEL).

Next: photo check of the wiring before USB power, then a serial capture of SOS, fall and cancel tests.

### 23 November 2026 bench wiring update

[Complete bench wiring SVG](../../docs/bench-wiring.svg). The user reported the DRV2605L signals, power and coin motor connected after installing the SOS and CANCEL buttons and wiring the buzzer. Runtime verification is pending.

- The DRV header starts at E0. With INT at that end, E1 is SDA, E2 SCL, E3 GND and E4 VIN. Leave INT open. Verify hole positions against the labels on the breakout.
- Both XIAO I²C strips were full. The user confirmed adding the DRV to the red VL53L1X SDA and SCL strips, keeping the sensors connected. B42 to C1 and B41 to C2 are in place; the user confirmed the strip alignment on 23 November 2026.
- DRV VIN shares XIAO 3V3 and DRV GND shares XIAO GND. The motor leads go to the dedicated OUT+ and OUT− pads.
- Buzzer orange S goes to XIAO D0 and green − goes to GND. Leave the yellow middle lead open until its function is identified. SOS connects D1 to GND on press, and CANCEL connects D2 to GND on press.

Next bench check: with USB unplugged, check for a 3V3-to-GND short and verify that both switches close only while pressed. Then boot the demo on the personal PC and capture DRV2605L detection and the SOS, fall and CANCEL tests. COM17 was the last recorded port.

### 23 November 2026 first hardware runs

- **Console fix.** demo.log and demo2.log held only a 24-byte bootloader fragment. The demo build used UART0 as the primary console and USB-Serial-JTAG as a secondary console, so app logs went to unwired TX/RX pins. The console is now USB-Serial-JTAG primary (`sdkconfig` and `sdkconfig.defaults`, matching tof-check). Rebuilt with no warnings; the binary is 0x41da0. Committed in e441eff.
- **demo3.log** ([sample](../../data/samples/fallsos-2026-11-23-demo3-usb-console.txt)) shows a clean boot to `Bindu ready` with no crash or reboot loop:
  - I²C is up on GPIO5/6 at 100 kHz.
  - `DRV2605L not found at 0x5A` → haptics off.
  - `MPU-6050 not found at 0x68` → fall detection disabled.
- **No beep and no vibration**, even though the firmware plays BOOT_READY. A button came loose during the run, so no SOS event was logged.
- **Diagnosis.** The MPU red LED is on, so it has power. Both devices NACK and the bus is not stuck low, so the likely cause is XIAO D4/D5 not reaching the module SDA/SCL rows: a wrong XIAO pin, SDA and SCL swapped, or a jumper not seated. This is a regression: the MPU answered (WHO_AM_I 0x74) before the rewiring. For the silent buzzer, the suspect is the yellow middle lead (probably VCC) left open; connect it to 3V3.

Next: trace D4→SDA and D5→SCL (swap at the XIAO if unsure), re-seat the jumpers, refit the button, connect the buzzer middle lead to 3V3, then flash and capture `demo4` (RESET, SOS hold, fall with CANCEL, fall left to send). Expect no `not found` lines.

### 1–2 December 2026 wiring diagnosis with a pin-check firmware

- **demo4 / demo5 (demo firmware):** still `MPU-6050 not found` and `DRV2605L not found`, with no `SOS pressed` or `CANCEL pressed` lines. One line in demo5 from before a reset showed an `i2c.master: probe device timeout`, so the lines were briefly held low while being rewired.
- **Wiring diagram:** [bench-wiring-full.svg](../../docs/bench-wiring-full.svg) (commit 0795ebe). It has a pin-to-pin schematic (XIAO top view) and a breadboard layout with a pre-power checklist. It replaces the earlier [bench-wiring.svg](../../docs/bench-wiring.svg) as the reference.
- **Pin-check firmware:** `firmware/diagnostics/pin-check` (ESP-IDF, USB console, 0x350b0). At boot it beeps D0 three times. It logs every change on D1 or D2. Every 1 s it reports, for SDA (D4) and SCL (D5), whether an external pull-up is present, meaning a powered module is attached, or the line is shorted to GND. It then scans 0x08–0x77. Flash and capture from `D:\Bindu\pincheck-flash` on the personal PC.
- **XIAO orientation on this board.** USB points right along the board and the Seeed shield faces up. The D edge is next to the top + and − rails: D0 is nearest USB, then D1–D6. The power edge reads 5V, GND, 3V3, D10–D7 from the USB end. The user reports D4 in column 58 and D5 in column 57 on that half; the earlier ToF-era table had 57 and 56, so the XIAO has probably moved one column. MPU SDA is column 24 and SCL is column 25.

| Capture | Change before it | D0 buzzer | D1 / D2 | SDA (D4) | SCL (D5) | I²C scan |
|---|---|---|---|---|---|---|
| pincheck–pincheck3 | none, then a direct-jumper test | 3 beeps | no LOW | no module | no module | nothing |
| pincheck4 | rewired per the SVG | 3 beeps | **LOW on press** ✅ | no module | no module | nothing |
| pincheck5 | new D4→MPU SDA and D5→MPU SCL jumpers | 3 beeps | — | **pull-up seen** ✅ | no module | nothing |
| pincheck6 | SCL jumper moved | 3 beeps | — | no module | no module | nothing |
| pincheck7 | both jumpers moved one pin towards USB | 3 beeps | — | no module | no module | nothing |

- **Status.** The buzzer (D0) and both buttons (D1/D2) are confirmed working. I²C is not working: the D4/D5 jumpers or the MPU's power jumpers moved after pincheck5. The MPU has not been detected on the bench since the 22 November rewiring.
- **Next:**
  1. Confirm the MPU red LED is on, since the pull-up test needs the MPU powered.
  2. Run a timed sweep with the MPU end fixed in column 24 and the XIAO end moved 57 → 58 → 59 → 56, about 15 s each. The log timestamps show the correct column. Repeat for SCL using column 25.
  3. Chain the VL53L1X and DRV2605L SDA/SCL onto the same strips and expect `I2C found: 0x29 0x5A 0x68`.
  4. Reflash the Fall + SOS demo from `D:\Bindu\fallsos-flash` and capture the SOS, fall and CANCEL tests.

### 2 December 2026 Fall + SOS demonstrated on hardware

- **I²C fixed on the bench.** pincheck8 and pincheck9 found `0x29 0x5A 0x68` every second with both pull-ups seen.
- **Boot-probe retry.** demo6 and demo7 still logged `not found` even though the wiring was good. `i2c_bus_probe` now retries up to 10 times, 100 ms apart. In demo8 and demo10 every device answered on the first try, so the boot misses were probably a contact that settled. The retry stays as a safeguard.
- **Buzzer drive.** On a steady DC level the 3-pin buzzer module gave no beep or only a very quiet one. `feedback.c` now drives D0 with a 2.7 kHz, 50 % LEDC tone (works for passive and active buzzers), and BOOT_READY is 3 × 150 ms. Loudness has not been confirmed by the user yet. If it is still quiet, move the module's middle lead from 3V3 to XIAO 5V.
- **demo8** ([sample](../../data/samples/fallsos-2026-12-02-demo8-full-flow.txt)): first run with every module found. It recorded an SOS and a fall at 7.2 g cancelled at 9 s.
- **demo10** ([sample](../../data/samples/fallsos-2026-12-02-demo10-full-demo.txt)), the full demo:
  1. DRV2605L (id 7) and MPU-6050 (WHO_AM_I 0x74) ready at boot.
  2. `SOS held 1500 ms` → `ALERT SENT (stub): SOS`.
  3. Fall at 8.8 g → countdown from 10 s → CANCEL at 7 s → `CANCELLED - nothing sent`.
  4. Fall at 8.1 g → full countdown → `ALERT SENT (stub): FALL 8.1 g`.
- **Open issues:**
  - SOS fires about 0.9 s after boot: the line is LOW at power-up. The user still needs to confirm whether SOS was held during RESET.
  - The mode stays ALERT after an SOS.
  - Alerts only go to the log: no backend or SMS yet.
  - Fall thresholds are untuned.
  - Buzzer volume and motor vibration are not yet confirmed.

Next: confirm the buzzer and motor by ear and hand, and fix or replace the SOS button. Then send alerts from the firmware to the backend over Wi-Fi (Phase 3/4) and tune the fall thresholds with controlled recordings.

## Completion evidence

Record real sensor/button/motor operation, alert response times, false activations and missed obstacles. Test ordinary wrist movement, different target surfaces/lighting, sensor disconnection and operation without internet. Use supervised obstacle trials and controlled fall simulations.

One forward-facing distance sensor cannot identify people, cover all directions or guarantee drop-off detection. Assistance supplements existing mobility aids.

## Next phase

[Phase 3: backend and caregiver dashboard](../Phase%203/context.md).
