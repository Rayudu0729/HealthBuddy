# Bindu forearm wiring and bench-test plan

XIAO ESP32-S3 Plus. Finish each gate before soldering the next stage. All component values, voltages, timings, settings and thresholds below are **untested for this assembled forearm build**. In the 15–16 Dec bench runs only the OLED answered and one boot timed out. The 2 Dec SOS, CANCEL, buzzer and audio results are prior bench evidence.

At every stage, unplug USB and disconnect the LiPo before soldering or using continuity/ohms. Ring out every new wire end to end and check adjacent pads, signal-to-rail and rail-to-GND for unintended shorts. Then energize only the stage under test and measure its rails against common GND before functional testing. Stop on unexpected voltage, heat, resets or lost devices. Remove the latest addition and retest the last good configuration. Load ESP-IDF 5.5.6, run commands from the stated repo-relative directory, and replace COM17 if the XIAO enumerates elsewhere. Disconnect USB for the battery-only test. Keep the bench offline when generating test alerts.

## 1. Power and battery sense

| Part pin | Destination | Colour |
| --- | --- | --- |
| Good 1S LiPo + / − | BMS B+ / B− | Red / black |
| BMS P+ | Rocker switch input | Red |
| Rocker output (VBAT_SW) / BMS P− | XIAO BAT+ / BAT−; P− also feeds common GND | Purple / black |
| VBAT_SW through 100 kΩ; GND through 100 kΩ | Shared midpoint to D16 / GPIO10 (ADC_BAT) | Orange at midpoint |

**Meter gate.** Keep the LiPo involved in the reversal out of service. If a good cell, BMS or both resistors cannot be confirmed on hand, stop the affected battery work. Verify switch open/off and closed/on and meter both resistors with power removed. Verify positive BAT+ relative to BAT− at the disconnected mating leads, then verify the divider midpoint is about half of VBAT_SW before landing it on GPIO10. The SVG says to leave ADC_BAT open and assumes an onboard divider. The firmware README and Seeed's bare Plus documentation specify an external divider. Verify the actual board revision and check for an existing divider before fitting another. Never apply raw VBAT to GPIO10. [Seeed Plus ADC documentation](https://files.seeedstudio.com/wiki/XIAO/Seeed_Studio_XIAO_ESP32-S3_Series_Datasheet-26.11.3.pdf#page=59)

**Flash and pass.** From `firmware`, run `idf.py -B build-forearm -DSDKCONFIG=build-forearm/sdkconfig menuconfig`. Enable battery monitoring, confirm divider ratio 2000 and set default logging to Debug for the ADC line. Run `idf.py -B build-forearm -DSDKCONFIG=build-forearm/sdkconfig -p COM17 build flash monitor`. Expect `Bindu ready` and `power: battery <mV> mV (smoothed <mV>) = <%>%` with the reported cell voltage tracking the meter. If USB is connected for that read, compare contemporaneous readings because charging changes the voltage. Then unplug USB and verify battery-only operation and switch-off with the meter. No ADC line? Check log level, enable/ratio, the pad and midpoint. Before attaching any module, recheck the isolated USB-powered XIAO rails with a trusted meter. The earlier ~3.7 V on 3V3 and ~5.63 V on VBUS are unresolved.

## 2. Shared I²C

Every row uses SDA → D4/GPIO5 (blue), SCL → D5/GPIO6 (yellow), and the supply wiring below. Add exactly one row per power cycle.

| Add in order | Supply pins → XIAO | Expected address and treatment |
| --- | --- | --- |
| SSD1306 OLED | V2 → 3V3 (red), V1 → GND (black) | 0x3C; confirm V1 continuity to module 1− |
| MPU6050 | VCC → 3V3 (red), GND → GND (black) | 0x68; INT open |
| MAX30102 | VIN → 3V3 (red), GND → GND (black) | 0x57; INT open |
| DRV2605L | VIN → 3V3 (red), GND → GND (black) | 0x5A; IN open and motor deferred. If the module exposes a separate EN, README requires it high; verify its board wiring first |
| VL53L1X | VIN → 3V3 (red), GND → GND (black) | 0x29; XSHUT and module GPIO1/INT open |

**Meter gate.** With each breakout isolated and unpowered, trace each SDA/SCL pull-up to its rail and measure resistance. Keep exactly one **external** pair across the bus, both to 3V3. Disconnect duplicate pairs and any 1.8 V pair, especially on the MAX30102, only after identifying them. The existing firmware and pin-check also enable weak XIAO internal pull-ups, so a literal single pair including the internal pulls conflicts with stock firmware. Keep leads short. With power on, confirm each module's input supply and both idle bus lines near the measured 3V3 rail. If adding a board drags a line down or drops an earlier ACK, remove it and check crossed wires, solder bridges, supply at its header and pull-up destination before trying again.

**Flash and pass.** From `firmware/diagnostics/pin-check`, run `idf.py -B build -p COM17 build flash monitor`. After every addition, require repeated `I2C found:` results with the new address and all earlier ones, SDA and SCL reporting `OK - module pull-up seen`, and no bus errors. Read the addresses before the fixed parenthetical legend. For a ToF identity check, from `firmware/diagnostics/tof-check` run `idf.py -B build -p COM17 build flash monitor`; require the sensor ID line to report `0xEACC`. Ranging accuracy is still unresolved. For the OLED screen check, enable SSD1306 at 0x3C and 100000 Hz via the Stage 1 menuconfig and reflash with that command. Require `SSD1306 at 0x3C, 100000 Hz` and a visible screen.

## 3. Inputs

| Part pin | XIAO | Colour |
| --- | --- | --- |
| SOS normally open contacts | D1/GPIO2 and GND | Red signal / black |
| CANCEL normally open contacts | D2/GPIO3 and GND | Yellow / black |
| Call/AI normally open contacts | D19/GPIO11 and GND | Green / black |
| Normally open strap reed leads | D3/GPIO4 and GND | White / black |

**Meter gate.** Each switch is open released and continuous when actuated. The magnet closes the reed and removing it opens it. Check GPIO11 against its neighbours, especially D7/GPIO44, which previously bridged. With input pull-ups active, each input should read near 3V3 released and near GND actuated. Leave CANCEL released at reset (GPIO3 strap). If stuck low, check for same-side legs on the tactile switch or a solder bridge.

**Flash and pass.** Run Stage 2 pin-check and require each of `D1 (SOS)` and `D2 (CANCEL)` to log HIGH → LOW → HIGH independently. From `firmware/diagnostics/pad-finder`, run `idf.py -B build -p COM17 build flash monitor`. With buttons released and magnet away at boot, require `PAD HIT: GPIO11 (Seeed label D19)` and `released GPIO11` on Call/AI, and `PAD HIT: GPIO4 (Seeed label D3)` and `released GPIO4` on the reed, with no neighbouring pin following either input. README mislabels the Call/AI pad D11; pins Kconfig and the pad check identify GPIO11 as D19 and GPIO38 as D11. For firmware strap verification, enable the strap in Stage 1 menuconfig and reflash. Require `strap CLOSED` → `strap OPEN` → `strap CLOSED` with magnet movement.

## 4. Buzzer and motor

| Part pin | Destination | Colour |
| --- | --- | --- |
| Active buzzer + / − | XIAO D0/GPIO1 / GND | Brown / black |
| Coin motor leads | DRV2605L OUT+ / OUT− | Pink / grey |

**Meter gate.** Confirm buzzer polarity, motor lead continuity and no unintended short from either motor output to GND or 3V3. Verify the driver's 3V3 rail with power on. GPIO1 is the buzzer in the normal build. The optional LTE call bridge uses it as an ADC and moves the buzzer to GPIO42. Keep the bridge disabled for this plan.

**Flash and pass.** Run Stage 2 pin-check and require `D0: beeping the buzzer 3 times now` plus three audible beeps. Reflash the Stage 1 build and require `DRV2605L ready (ERM, library 1)` and a physical motor pulse during the `Bindu ready` boot cue. If silent, check buzzer polarity, driver ACK/enable, motor leads and supply sag during the cue.

## 5. I²S audio

| Part pin | Destination | Colour |
| --- | --- | --- |
| INMP441 VDD / GND / L/R | XIAO 3V3 / GND / GND | Red / black / black |
| INMP441 SCK + MAX98357A BCLK | XIAO D8/GPIO7 | Blue |
| INMP441 WS + MAX98357A LRC | XIAO D9/GPIO8 | Yellow |
| INMP441 SD | XIAO D10/GPIO9 | White |
| MAX98357A DIN | XIAO D11/GPIO38 | Green |
| MAX98357A VIN / GND | XIAO VUSB / GND for USB bench; SVG calls for VBAT_SW for battery trial | Red (VUSB) or purple (VBAT_SW) / black |
| Speaker leads | MAX98357A OUT+ / OUT−; leave amp SD and GAIN open | Pink / grey |

**Meter gate.** Verify shared clock continuity, separate data lines, no GPIO38-to-neighbour bridge and neither speaker lead grounded. Measure mic VDD and amp VIN before recording. Phase 7 heard clear playback on VUSB and silence in the 3V3 amp trial. Start with VUSB; disconnect power before moving VIN to the SVG's switched battery feed and repeat the gate. Keep VUSB and VBAT_SW separate.

**Flash and pass.** From `firmware/diagnostics/audio-check`, run `idf.py -B build menuconfig`. Set `AUDIO_CHECK_AMP_DIN=38` and `AUDIO_CHECK_BUTTON=11`, then run `idf.py -B build -p COM17 build flash monitor`. Require startup `GPIO BCLK=7 WS=8 mic SD=9 amp DIN=38 button=11` (followed by volume). Press Call/AI, speak, then press again. Require a varying signal in `RECORD RMS ...`, `PLAYBACK (... s)`, and intelligible playback through the speaker. Recorder prompts may still say D7. Silence or clipping? Check L/R, SD versus DIN, clocks, amp supply, speaker wiring and diagnostic gain/volume. The old GPIO43/44 diagnostic defaults conflict with modem UART.

## 6. A7672S LTE + GNSS

| Part pin | Destination | Colour |
| --- | --- | --- |
| Marked + hole of two-hole BAT pad by L1 | VBAT_SW, via short thick lead | Purple |
| Other BAT hole and modem GND | Common GND/BMS P− | Black |
| Modem VDD | XIAO 3V3, logic reference | Red |
| Modem UART RX / TX | XIAO D6/GPIO43 TX / D7/GPIO44 RX | Green / teal |
| LTE antenna / GNSS antenna | Corresponding modem U.FL sockets, verify board-specific identity first | Antenna leads |
| SIM | Modem holder, match orientation marks, with active voice/data service | — |

**Mandatory polarity gate.** With both supplies removed, verify marked BAT+ continuity to C11+ and the other hole to modem GND. Verify no BAT rail short. With the modem still disconnected, switch on and measure the actual mating leads using red on marked + and black on −. Require a **positive** reading within the Phase 5 target of **3.4–4.2 V**, then switch off and connect. A reversed battery destroyed the previous modem. Leave the VCC header open. Confirm the good cell and BMS can supply the Phase 5 peak-current estimate (~3 A, untested). Confirm both antennas and the SIM are on hand before this stage. The parts list does not establish availability and the diagram does not identify which U.FL socket is LTE versus GNSS. Hold the modem stage until those are resolved.

**Flash and pass.** From `firmware/diagnostics/lte-check`, run `idf.py -B build -DSDKCONFIG=build/sdkconfig -p COM17 build flash monitor`. Verify BAT and VDD remain stable and check NETLIGHT. Require `AT OK on UART1 TX GPIO43 RX GPIO44 at 115200 baud`, `+CPIN: READY` and `+CEREG:` registration status 1 or 5. For Jio data also require `PDP context 1 active (APN jionet)`. No AT? Check modem startup, common ground, VDD, actual header direction and voltage sag. Verify directions before rewiring and disconnect power first. No registration? Check SIM seating/service and LTE antenna.

For interactive checks, from `firmware/diagnostics/modem-at` run `idf.py set-target esp32s3` then `idf.py -p COM17 build flash monitor`. Require `Modem answers AT. Running status queries.` Its A7670C/VTRANS startup guidance is for the older board. For GNSS, use its passthrough with `AT+CGNSSPWR=1` and then `AT+CGNSSINFO` outdoors. Require `OK` on enable and a populated position in `+CGNSSINFO:` for the fix. UART, SIM registration, PDP and GNSS are separate gates.

Sources · [Wiring SVG](forearm-wiring-lte.svg) · [Firmware README](../firmware/README.md) · [Pins Kconfig](../firmware/components/pins/Kconfig) · [Pin header](../firmware/components/pins/include/bindu_pins.h) · [Phase 1](../Phases/Phase%201/context.md) · [Phase 5](../Phases/Phase%205/context.md) · [Phase 7](../Phases/Phase%207/context.md) · [Parts](parts-list.md) · [Diagnostics](../firmware/diagnostics/)
