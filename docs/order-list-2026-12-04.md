# Bindu — Orders, 4 and 6 December 2026

Overview: [current-status.md](current-status.md). Parts table: [parts-list.md](parts-list.md). Delivery PIN 400601, Thane. Prices are planning figures, not amounts paid.

All orders below were reported received by 12 December 2026.

## Ordered 4 December — received

The item details and quantities below come from the 4 Dec proposal. Receipt verification is pending.

| Source | Items | INR |
| --- | --- | ---: |
| Valetron | A7670C-LASS eval board with FPC LTE antenna (use battery input, not the 12–42 V barrel) | 1,199 + 177 shipping |
| Indian Hobby Center | Bonka 1S 1000 mAh 25C battery (749); 1S 6A protection board (69); INMP441 mic (249); 40 mm 4 Ω speaker (69); reed switch (29); neodymium magnets ×10 (39); silicone wire, capacitors, perfboard, Kapton, heat-shrink, foam tape, button | 1,668 incl. 75 shipping |
| KSP Electronics | MAX98357A I2S amplifier | 367 incl. shipping (cart quote) |

## Ordered 6 December — Robocraze, received

| Item | INR |
| --- | ---: |
| [MAX30102 pulse-oximeter module](https://robocraze.com/products/max30102-pulse-oximeter-heart-rate-sensor-module) | 249 |
| [Mini SPST rocker switch 19 × 13 mm, pack of 2](https://robocraze.com/products/2-pin-mini-on-off-spst-rocker-switch-19-x-13mm) | 25 |

The seller does not publish the rocker's current rating; check it (modem peaks exceed 2 A). Check the MAX30102 board's I2C pull-ups go to 3.3 V.

## To order later — not ordered yet

| Item | Qty | INR (approx.) | Where |
| --- | --- | ---: | --- |
| 1.3" OLED, **SH1106, I2C, 4-pin, white** (clock display; shares I2C GPIO5/6, address 0x3C) | 1 + 1 spare | 250–330 each | [Quartz Components](https://quartzcomponents.com/products/oled-display-1-3-inch-i2c-interface-4-pin-white-sh1106), [Probots](https://probots.co.in/1-3-inch-128x64-oled-blue-display-sh1106-i2c.html) (blue), or a local electronics market (e.g. Lamington Road) |
| **Ordered 12 Dec, not arrived:** Replacement LTE modem: **SIM A7672S 4G + 2G LTE + GNSS dev board** (KTRON). Voice calls (mic/speaker pins) and GNSS on one board; replaces the damaged A7670C and the optional NEO-6M | 1 | 1,530 incl. GST | [KTRON](https://www.ktron.in/product/sim-a7672s-4g-lte-2g-gnss-development-board/) |

Check the board says SH1106 with exactly 4 pins (not the 7-pin SPI version), and check the VCC/GND order before wiring. Prices are from search listings, not checked live. Haptic braille parts, if approved: [haptic-braille-proposal.md](haptic-braille-proposal.md).

Before paying for the A7672S: test the Jio SIM in a 4G phone; get the seller to confirm in writing Jio VoLTE calls with two-way audio and the UART logic level (XIAO is 3.3 V); confirm an LTE + GNSS antenna is included. Power it from a protected battery input (reverse-polarity protection), never XIAO 3V3, and allow 2 A peaks. GNSS via the modem needs a firmware change (current GPS code reads a NEO-6M); not tested.

## Cautions

- The protection board is not a charger; the XIAO onboard charger is slow. Never power the modem from XIAO 3V3.
- Battery connector/polarity unverified (modem expects JST-XH); do not swap JST types by name.
- Reed switch detects strap opening only, not removal of a closed band.
- Some orders cannot be cancelled; do not order duplicates.
