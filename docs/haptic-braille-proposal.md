# Haptic braille + screen — proposal (not decided)

Status: idea only, 7 Dec 2026. No parts ordered, no code written. Decide before the build freeze.

## Idea

Blind users "read" short text by touch: six vibration motors on the forearm act as one braille cell. An optional small screen mirrors the text and dots for low-vision users and judges.

## How it works

Layout on the forearm sleeve, 2 columns x 3 rows, about 3.5 cm apart (the forearm cannot separate buzzes much closer):

```
 1  4
 2  5
 3  6
```

Each letter buzzes its braille dots, e.g. `A` = 1, `B` = 1+2, `C` = 1+4, `H` = 1+2+5.

```
Text -> ESP32 braille encoder -> dot pattern -> I2C -> PCA9685 -> ULN2003 -> 6 motors
```

Modes (timings adjustable, untested):
- **Sequential** (beginners): the letter's dots buzz one by one, ~150 ms each, then a pause.
- **Chord** (practised): all of the letter's dots together, ~300 ms, gap ~400 ms.
- Word gap: longer pause or a short all-six buzz.

Controls: button = read next message, CANCEL = repeat, long press = stop.

What it reads: "SOS SENT", time, battery %, short AI replies, caregiver messages.

Limits: about 1-2 letters per second, so messages must be short ("BAT 80"). Users need practice. Vibration spreads through the strap, so mounting matters.

## Parts and cost (approximate, prices not checked live)

| Part | Qty | Approx. |
| --- | --- | --- |
| 10 mm coin vibration motor, 3 V ERM | 6 + 2 spare | ₹240-400 |
| PCA9685 16-ch PWM board (I2C 0x40) | 1 | ₹250-350 |
| ULN2003 driver board | 1 | ₹60-100 |
| Wire, heat-shrink, Velcro/elastic strip | - | ₹100-150 |
| Shipping | - | ₹0-100 |
| **Total** | | **≈ ₹700-1,000** |

Cheaper option (≈ ₹450): drop the PCA9685 and drive the ULN2003 from 6 GPIOs. Not recommended: no free GPIOs without giving up GPS or LTE.

Power: ~70 mA per motor, ~420 mA with all six on briefly. Check the LiPo and regulator headroom.

## Screen options

The motors are the display for blind users; a screen is optional.

| Option | Pins | Cost | Notes |
| --- | --- | --- | --- |
| 0.96" SSD1306 OLED, I2C (recommended) | none (shared I2C) | ₹150-250 | High contrast, big text plus live 6-dot mirror |
| 1.3" SH1106 OLED, I2C | none | ₹250-350 | Larger text, better for low vision |
| 1.28" round GC9A01 colour TFT, SPI | 4-5 new | ₹400-600 | Watch look; no free pins today |
| No screen | - | ₹0 | Cheapest; dashboard shows text for the demo |

## Firmware plan (if approved)

- New `braille` component: Grade 1 English encoder, PCA9685 driver on the shared I2C bus, sequential/chord modes, Kconfig enable (default off) and timings.
- Optional `display` component for the OLED.
- Hooks: alerts (SOS/FALL sent), power (battery), voice (AI reply text), caregiver message from the backend.
- I2C address check: PCA9685 0x40 and SSD1306 0x3C do not clash with MPU6050 0x68, MAX30102 0x57 or VL53L1X 0x29.

## Decisions pending

1. Build haptic braille: yes / no.
2. Screen: SSD1306 / SH1106 / GC9A01 / none.
3. Default reading mode: sequential or chord.
4. Grade 1 English only, or Hindi (Bharati braille) too.
