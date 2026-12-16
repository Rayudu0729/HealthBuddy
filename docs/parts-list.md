# Bindu — Parts status

Updated 16 December 2026. Overview: [current-status.md](current-status.md). Order details: [order-list-2026-12-04.md](order-list-2026-12-04.md).

| Part | Status |
| --- | --- |
| XIAO ESP32-S3 Plus, MPU6050, VL53L1X, DRV2605L, coin motor, active buzzer, breadboard, jumpers, headers, 6 mm buttons | Received 1 Nov, soldered. XIAO, MPU6050, DRV2605L, buzzer and buttons tested on the bench; VL53L1X ranges but is inaccurate |
| A7670C LTE board, battery, BMS, INMP441, MAX98357A, speaker, reed switch + magnets, misc. | Ordered 4 Dec, reported received by 12 Dec |
| MAX30102 (Rs 249), mini rocker switch (Rs 25) | Ordered 6 Dec from Robocraze, reported received by 12 Dec |
| A7670C and LiPo involved in reverse-polarity incident | Out of service. Replacement modem pending |
| 1.3" SH1106 I2C OLED, white, ×2 (clock display) | To order later ([order list](order-list-2026-12-04.md)) |
| SIM A7672S LTE + GNSS dev board (KTRON, ₹1,530), replacement modem with calling + GPS | Received 16 Dec, not tested (no boost: LiPo feeds the 2-hole BAT pad by L1 = module VBAT; needs LTE/GNSS antennas; [order list](order-list-2026-12-04.md)) |
| LTE antenna, u.FL/IPEX (skip if it came with the KTRON board); micro-SIM (or nano + adapter) with voice + data | Bought (user, 17 Dec), not tested |
| LTE call-audio bridge passives ([README](../firmware/README.md), "Modem calls"): 100kΩ ×2, 1kΩ ×2, 4.7kΩ ×1, 47kΩ ×1, 1 µF ×3 (ceramic 105 or 16 V electrolytic), 10 nF ×1 (103); buy 2–3 spares each, ~₹50. Optional perfboard | Bought (user, 17 Dec). Only needed for LTE calls through the watch mic/speaker. The battery divider on GPIO10 needs its own 100kΩ ×2 |
| OpenRouter key | Needed from user |
| Android httpSMS gateway phone + SIM | Needed from user |
| NEO-6M GPS | Optional |

Existing equipment: multimeter, 5 V / 3 A USB-C charger and cable.

Not buying: the large Robu case, strap-pod parts and a replacement battery. Compact-watch parts are a later phase ([findings](compact-watch-findings-2026-12-06.md)).

Build milestones: [build-tracker.md](build-tracker.md).
