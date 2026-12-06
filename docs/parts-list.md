# Bindu — Hardware order status

## Latest orders — 6 December 2026 (evening)

Direction is now a forearm demo built from the parts already ordered. The compact watch moves to a later phase.

| Part | Source | Qty | INR | Ordered | Received | Tested |
| --- | --- | ---: | ---: | --- | --- | --- |
| [MAX30102 heart-rate / SpO2 module](https://robocraze.com/products/max30102-pulse-oximeter-heart-rate-sensor-module) | Robocraze | 1 | 249 | [x] | [ ] | [ ] |
| [Mini SPST rocker switch 19 × 13 mm, pack of 2](https://robocraze.com/products/2-pin-mini-on-off-spst-rocker-switch-19-x-13mm) | Robocraze | 1 pack | 25 | [x] | [ ] | [ ] |

As of 6 December the 4 December parts (A7670C, battery, BMS, audio, reed switch) had not arrived; the user said "nothing came". Still to arrange: an Android gateway phone with an active SIM for SMS, and a NEO-6M GPS if location is wanted. Firmware for the MAX30102, strap sensor, audio and LTE is written but untested.

## Latest compact-watch direction — 6 December 2026

**Hold the earlier enclosure purchase and do not order duplicate/replacement modem or battery yet.** User wants a single compact watch, rejected the strap-pod concept, and reports some orders cannot be cancelled. Preserve those parts for reuse; exact affected items are not identified. No compact layout has passed mechanical/RF validation, and no custom PCB has been designed. The user requested assistant-designed PCB work to save the external design fee. See [full findings and pending PCB work](compact-watch-findings-2026-12-06.md) for smaller-part candidates, corrected thickness, reuse limits and cost-estimate assumptions. The table below is the earlier proposal, not a current instruction to buy the box.

## Remaining purchases — 6 December 2026

Earlier user report: only switch, case and straps remained pending, with Robu selected for all three. Proposed items were one [KCD1-202-B DC power switch](https://robu.in/product/kcd1-202-b-shou-han-spst-10000-times-20a-solder-12v-plugin-rocker-switches-rohs/) (Rs 39), one [100 × 48 × 70 mm empty ABS enclosure](https://robu.in/product/plastic-lithium-battery-enclosure-box-for-6v/) (Rs 72), and two [Pro-Range 30 cm × 20 mm straps](https://robu.in/product/pro-range-30cm-lipo-battery-strap-belt-reusable-cable-tie-wrap/) (Rs 56 each). Products total Rs 223 including GST; shipping to 400601 unconfirmed. All showed in stock on 6 December. No Robu purchase is confirmed. See [the earlier remaining-purchase table](order-list-2026-12-04.md#remaining-purchases--user-update-6-december-2026). Other parts' receipt/test status remains unconfirmed; historical proposals must not trigger duplicate orders.

## Historical purchase proposal — 4 December 2026

See [the grouped prototype order list](order-list-2026-12-04.md) for the battery-input A7670C, battery/protection, case, straps, strap-opening sensor, shared audio for caregiver web-app calls and API-based AI (one INMP441, MAX98357A and 4-ohm speaker). Separate analog modem audio parts are removed, saving Rs 207 plus Punoscho shipping. The current planning subtotal is Rs 3,687.98 with some shipping and assembly items still unpriced; it is not a delivered checkout quote. The user already has a multimeter and 5 V / 3 A USB-C charger. No new order is confirmed. This proposal supersedes the 2 December shopping recommendations below; final case fit, battery mating lead, audio compatibility and some shipping costs remain unverified. The expanded proposal exceeds Rs 3,000; do not present the previous Rs 2,942 estimate as a complete wearable/voice budget.

Reviewed 13 November 2026; receipt evidence is from 1 November. This list supersedes the earlier shopping alternatives and spare quantities. All ten items below are confirmed ordered by the user; all ten initial-list items are now reported received and soldered as of 1 November. XIAO initial boot and memory checks passed; VL53L1X ranging is demonstrated but accuracy and intermittent I2C errors remain unresolved; other peripheral tests are pending. Quantities are those requested, pending invoice checks.

| Part | Requested quantity | Ordered | Received | Tested |
| --- | --- | --- | --- | --- |
| [XIAO ESP32-S3 Plus — HUBTRONICS](https://hubtronics.in/seeed-studio/seeed-studio-xiao-esp32-s3-plus) | 1 | [x] | [x] | [x] |
| [MPU6050 — Quartz](https://quartzcomponents.com/products/mpu6050-gyroscope-accelerometer-sensor) | 1 | [x] | [x] | [ ] |
| [VL53L1X — Robokits](https://robokits.co.in/sensors/lidar-laser-rangefinders/vl53l1x-laser-time-of-flight-tof-4-meters-ranging-sensor-module-i2c-interface) | 1 | [x] | [x] | [ ] |
| [Adafruit DRV2605L — DigiKey India](https://www.digikey.in/en/products/detail/adafruit-industries-llc/2305/5356831) | 1 | [x] | [x] | [ ] |
| [Coin vibration motor — Robocraze](https://robocraze.com/products/coin-type-micro-vibration-motor) | 1 | [x] | [x] | [ ] |
| [Active buzzer module — Robocraze](https://robocraze.com/products/pcb-mounted-active-buzzer-module) | 1 | [x] | [x] | [ ] |
| [830-point breadboard — Robocraze](https://robocraze.com/products/mb102-830-points-solderless-breadboard) | 1 | [x] | [x] | [ ] |
| [120-piece jumper set — Robocraze](https://robocraze.com/products/jumper-wire-set-m2m-m2f-f2f-40-pcs-each) | 1 set | [x] | [x] | [ ] |
| [40-pin male header strip — Robocraze](https://robocraze.com/products/40x1-pin-2-54mm-pitch-male-berg-strip) | 2 strips | [x] | [x] | [ ] |
| [6 × 6 mm pushbuttons — ThinkRobotics](https://thinkrobotics.com/products/6mm-tactile-push-button-pack-of-20) | 1 pack of 2, 5 mm height | [x] | [x] | [ ] |

Prices paid, invoice quantities and exact delivery dates still need recording. Complete initial-list receipt was reported on 1 November 2026; this is not necessarily the delivery date. These links identify the ordered products; current stock and pricing are not guaranteed.

## Historical order list — 2 December 2026 (superseded)

Planned purchases for the remaining phases, grouped by urgency. Not yet ordered; stock and prices not checked.

### A. Order today — needed for this week's demo

| Part | Spec / note | Qty | Ordered |
| --- | --- | --- | --- |
| LiPo battery | 3.7 V, 400–600 mAh, JST-PH 2.0 (XIAO charges it) | 2 | [ ] |
| Slide switch | Small SPDT, battery on/off | 2 | [ ] |
| Tactile buttons | 6 mm and 12 mm | 1 pack each | [ ] |
| Velcro wrist strap | 20–25 mm | 2 | [ ] |
| F-F jumpers + solid-core wire | Spares | 1 set | [ ] |
| Small perfboard + heat-shrink | Solder the bench circuit down | 2 | [ ] |
| Double-sided foam tape + Kapton tape | Wrist mount and insulation | 1 each | [ ] |
| Multimeter | Skip if available | 1 | [ ] |
| SIM for httpSMS gateway phone | Cheap SMS plan; own Android phone runs httpSMS | 1 | [ ] |

### B. Order now (shipping lead time) — LTE, Phase 5

| Part | Spec / note | Qty | Ordered |
| --- | --- | --- | --- |
| SIM7600G-H 4G module board | Indian bands B40/B41 (Jio/Airtel), 5 V input, antenna included | 1 | [ ] |
| LTE antenna + u.FL cable | Only if not included with the board | 1 | [ ] |
| Data SIM | Jio or Airtel 4G with active data | 1 | [ ] |
| 5 V / 2 A USB supply | Existing 5 V / 3 A charger is fine if the cable carries data | – | – |

### C. Order now — sensors for later phases

| Part | Purpose | Qty | Ordered |
| --- | --- | --- | --- |
| MAX30102 (I²C 0x57) | Removal detection (skin contact); heart rate later | 1 | [ ] |
| Flex sensor 2.2" | Wrist-bend gesture if the IMU cannot detect it | 1 | [ ] |
| Spare MPU-6050 + coin motor | Backups (motor leads are fragile) | 1 each | [ ] |
| Second ESP32-S3 DevKit | Wi-Fi CSI room-motion node (Phase 8) | 1 | [ ] |

### D. Later — not this week

- Custom PCB and enclosure (JLCPCB or similar, about 1–2 weeks delivery) once the design is final.
- Final battery size after measuring current draw.
- GNSS and voice parts (extensions).

The above recommendations are historical. Use the 4 December proposal and its explicit unresolved checks instead of ordering the old SIM7600G-H/battery alternatives.

## Pending hardware and equipment



- LTE modem development board, matching antenna/RF cable, activated data SIM and suitable regulated power supply.
- Dedicated Android phone running httpSMS, internet and SMS-capable SIM for caregiver delivery.
- Multimeter, soldering access, temporary wrist strap/mount and insulated contact materials, if not already available.
- Additional wrist-bend sensor if IMU experiments cannot reliably detect the intended gesture.
- Removal/contact or strap sensor after testing candidate methods.
- Protected LiPo, charging/power-path circuit, regulators and connectors after measuring consumption and reviewing fit.
- Final compact PCB, assembly, enclosure and strap after electrical and mechanical review.
- Final-phase Wi-Fi CSI experiment: one additional stationary CSI-capable ESP32, compatible Wi-Fi router and suitable power/data cables. Check existing equipment and exact compatibility first; these are planned needs, not confirmed orders.

Existing equipment: mobile charger labelled 5 V / 3 A and a cable. Confirm USB data capability. Verify each board's voltage requirements before connecting it; do not power a modem or vibration motor directly from a GPIO.

## Scope and build sequence

See [build-tracker.md](build-tracker.md) for component tests, local alerts, backend/dashboard, httpSMS, LTE, removal detection and final watch milestones.

The breakout boards are for bench testing and a temporary wrist mockup. Final size and runtime require measurements and a compact PCB/power/antenna layout. GNSS, vitals, voice and a display are later extensions, not confirmed orders. No final battery or generic charger/boost combination has been approved as the watch power design.
