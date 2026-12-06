# Bindu — Orders, 4 and 6 December 2026

Overview: [current-status.md](current-status.md). Parts table: [parts-list.md](parts-list.md). Delivery PIN 400601, Thane. Prices are planning figures, not amounts paid.

## Ordered 4 December — not arrived (as of 6 Dec)

The user reports these were ordered; the exact items/quantities below come from the 4 Dec proposal and were not re-verified against receipts.

| Source | Items | INR |
| --- | --- | ---: |
| Valetron | A7670C-LASS eval board with FPC LTE antenna (use battery input, not the 12–42 V barrel) | 1,199 + 177 shipping |
| Indian Hobby Center | Bonka 1S 1000 mAh 25C battery (749); 1S 6A protection board (69); INMP441 mic (249); 40 mm 4 Ω speaker (69); reed switch (29); neodymium magnets ×10 (39); silicone wire, capacitors, perfboard, Kapton, heat-shrink, foam tape, button | 1,668 incl. 75 shipping |
| KSP Electronics | MAX98357A I2S amplifier | 367 incl. shipping (cart quoted; confirm it was placed) |

## Ordered 6 December — Robocraze, not arrived

| Item | INR |
| --- | ---: |
| [MAX30102 pulse-oximeter module](https://robocraze.com/products/max30102-pulse-oximeter-heart-rate-sensor-module) | 249 |
| [Mini SPST rocker switch 19 × 13 mm, pack of 2](https://robocraze.com/products/2-pin-mini-on-off-spst-rocker-switch-19-x-13mm) | 25 |

The seller does not publish the rocker's current rating; check it (modem peaks exceed 2 A). Check the MAX30102 board's I2C pull-ups go to 3.3 V.

## Cautions

- The protection board is not a charger; the XIAO onboard charger is slow. Never power the modem from XIAO 3V3.
- Battery connector/polarity unverified (modem expects JST-XH); do not swap JST types by name.
- Reed switch detects strap opening only, not removal of a closed band.
- Some orders cannot be cancelled; do not order duplicates.
