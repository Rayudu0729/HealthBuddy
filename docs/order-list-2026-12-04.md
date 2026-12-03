# Bindu — proposed prototype order, 4 December 2026

Delivery PIN: 400601, Thane, Maharashtra. Nothing in this document records a purchase. Reuse the existing XIAO ESP32-S3 Plus, MPU6050, VL53L1X, DRV2605L, motor, buzzer, SOS/Cancel buttons, headers, soldering equipment, multimeter, and 5 V / 3 A USB-C charger. Do not order another multimeter or its battery.

This supersedes the 2 December shopping recommendations in parts-list.md. The user has now requested a case, strap-opening detection, a live caregiver conversation and an API-based AI voice assistant. This is a bulky wrist/forearm demonstration build, not a finished compact watch. Final mechanical fit, battery runtime, charging isolation and call operation are untested. Retain normal-phone-call audio provisionally: the question about accepting caregiver web-app calls is still unanswered. No Raspberry Pi or AI accelerator is needed for the proposed server-based assistant.

## Valetron

| Product | Qty | INR |
| --- | ---: | ---: |
| [A7670C-LASS evaluation board, with FPC LTE antenna](https://www.valetron.com/store/a7670c-4g-lte-cat1-module-development-board/?wmc-currency=INR) | 1 | 1,199.00 |
| Shipping to Thane 400601, Maharashtra, verified in cart earlier in this session | | 177.00 |
| Total | | **1,376.00** |

Board is listed in stock. Use the battery input, not the 12–42 V barrel input. Antenna is included; no SMA adapter or separate RF cable is required for that antenna. Headers are not soldered by default; existing headers can be reused. The documented board is 64.2 × 42 × 10 mm. Manufacturer pinout exposes MIC_P/MIC_N and EAR_P/EAR_N: [pinout](https://www.valetron.com/wp-content/uploads/2023/05/a7670-eval-pinout-724x1024.jpg), [power/UART documentation](https://docs.valetron.com/wiki/products/a7670x-eval/getting-started).

## Indian Hobby Center

The catalog reported the following products available when checked. Prices include GST.

| Product | Qty | INR |
| --- | ---: | ---: |
| [Bonka 1S 3.7 V 1000 mAh 25C battery](https://www.indianhobbycenter.com/products/bonka-3-7v-1000mah-25c-1s-u2-series-lipo-battery) | 1 | 749.00 |
| [1S 3.7 V 6A battery protection board](https://www.indianhobbycenter.com/products/bms-1s-6a-3-7v-4mos-18650-lithium-battery-protection-board) | 1 | 69.00 |
| [22 AWG red silicone wire](https://www.indianhobbycenter.com/products/22-awg-silicone-wire-red-ultra-high-quality-super-flexible-1-meter) | 1 m | 49.00 |
| [22 AWG black silicone wire](https://www.indianhobbycenter.com/products/22-awg-silicone-wire-black-ultra-high-quality-super-flexible-1-meter) | 1 m | 49.00 |
| [470 uF capacitor, spare for power testing](https://www.indianhobbycenter.com/products/470uf-50v-electrolytic-capacitor-1) | 1 | 9.00 |
| [3.5 × 5 cm FR4 perfboard](https://www.indianhobbycenter.com/products/35x50-mm-single-sided-universal-pcb-prototype-veroboard-green-board) | 2 | 58.00 |
| [12 mm Kapton tape](https://www.indianhobbycenter.com/products/kapton-tape-12mm) | 1 | 169.00 |
| [3 mm heat-shrink sleeve](https://www.indianhobbycenter.com/products/3mm-heat-shrink-sleeve-red-1-meter) | 1 m | 9.00 |
| [Double-sided foam tape](https://www.indianhobbycenter.com/products/mario-dual-side-foam-tape-super-strong-1-pc) | 1 | 22.00 |
| [14 mm normally-open reed switch](https://www.indianhobbycenter.com/products/reed-switch-module-1) | 1 | 29.00 |
| [4 × 1.5 mm neodymium magnets, pack of ten](https://www.indianhobbycenter.com/products/4x1-5-mm-neodymium-disc-strong-magnet-pack-of-10) | 1 pack | 39.00 |
| [10k ohm 1/4 W resistor listing, for pull-up/prototyping](https://www.indianhobbycenter.com/products/10k-ohm-carbon-film-resistors-0-25-watt-tolerance-5) | 1 listing | 6.00 |
| [100 nF ceramic capacitors, pack of ten](https://www.indianhobbycenter.com/products/104pf-50v-ceramic-disc-capacitor) | 1 pack | 15.00 |
| [Electret microphone with leads, candidate call-audio part](https://www.indianhobbycenter.com/products/9-7mm-2-pin-condenser-mic) | 1 | 12.00 |
| [Extra tactile button, dedicated caregiver call control](https://www.indianhobbycenter.com/products/12x12x15mm-tactile-push-button-switch) | 1 | 3.00 |
| [47 uF / 25 V capacitors, audio coupling spares](https://www.indianhobbycenter.com/products/47uf-25v-electrolytic-capacitor) | 2 | 6.00 |
| [INMP441 I2S digital microphone, AI audio capture](https://www.indianhobbycenter.com/products/inmp441-mems-high-precision-omnidirectional-microphone-module-i2s) | 1 | 249.00 |
| [40 mm 4-ohm 3 W speaker, AI playback](https://www.indianhobbycenter.com/products/round-bass-speaker-4ohm-3w-full-range-audio-speaker-dia-40mm-stereo-woofer-loudspeaker-for-bluetooth-speaker-and-radio) | 1 | 69.00 |
| Products subtotal | | **1,611.00** |
| Standard surface shipping, store quoted for 400601 | | 75.00 |
| Total | | **1,686.00** |

Protection board is protection, not a CC/CV charger. Reuse the XIAO onboard charger for slow charging. Do not pass modem current through the XIAO 3V3 output. The modem branch and its signal lines need isolation review while charging, not just a switch on VBAT. Respect the board's documented 3.7 V operating minimum under load; a BMS emergency cutoff is not the modem operating cutoff.

The reed switch and magnet are a proposed strap-open sensor. Enclose the glass reed against bending/impact and retain the magnet securely at the opening. Use a GPIO pull-up, filtering/debounce and a deliberate charging/removal mode. Opening the strap can be detected after firmware implementation; slipping a closed band off cannot be reliably identified. This is not confirmed skin-contact sensing.

## Electronic Spices

| Product | Qty | INR |
| --- | ---: | ---: |
| [R13-9 10A / 12 V DC switch, pack of two](https://electronicspices.com/product/r13-9-10a-12v-dc-heavy-duty-hard-plastic-body-spco-toggle-switch-pack-of-2pcs) | 1 pack | 59.00 |
| [Plastic enclosure, listed 118 × 60 × 33 mm](https://electronicspices.com/product/plastic-enclosure-box-118mm-long-for-adapters-and-electronic-projects-pack-of-1-pcs) | 1 | 59.00 |
| Products subtotal | | **118.00** |
| Shipping reference: switch-only cart to Maharashtra | | 99.00 |
| Planning total, if that rate remains after adding the case | | **217.00** |

The case is a cheap candidate for a forearm/wrist mockup. Internal dimensions, mounting bosses, screw/lid contents, strap slots, and the full stack have not been validated. Cutouts are required for buttons, sensor, USB, microphone and receiver. A 118 mm case is substantially larger than a normal watch. Do not buy a small watch shell expecting the development boards to fit. The earlier 97 mm listing had contradictory dimensions and is not selected. Shipping must be recalculated with the case included.

## ThinkRobotics — strap

| Product | Qty | INR |
| --- | ---: | ---: |
| [Green 200 × 20 mm fastening straps](https://thinkrobotics.com/products/battery-fastening-velcro-tape-online?variant=39508060078166) | 2 | **59.98** |

Green variant explicitly reported available in live store data; black and blue were unavailable. These are fastening straps, not a finished watch band. Two allow prototype attachment/extension, but actual wrist circumference and slot routing must be checked. Provide a soft insulating pad under the case and keep the hook side away from skin. Shipping to 400601 is **not confirmed**; the store policy tool could not supply a fee, and the two-strap cart redirects to account sign-in before checkout. No sign-in or purchase was performed. Do not call the delivered strap total verified.

## Punoscho — candidate voice receiver

| Product | Qty | INR |
| --- | ---: | ---: |
| [40 mm, 32 ohm, 112 mW headphone receiver](https://punoscho.in/product/40mm-32ohm-112mw-headphone-speaker-driver-dynamic-audio-speaker/) | 1 | **189.00** |

Seller reports stock. Shipping is **not confirmed**. This is an earphone receiver candidate, not a loud speakerphone. Verify the exact Valetron board revision, analog output load, microphone bias and coupling network before ordering/final wiring. Do not connect an arbitrary 4-ohm speaker to EAR_P/EAR_N, or tie either differential output to ground. The 47 uF parts above are inexpensive test spares, not a verified Valetron audio schematic.

## KSP Electronics — AI audio amplifier

| Product | Qty | INR |
| --- | ---: | ---: |
| [MAX98357A I2S DAC and class-D amplifier](https://kspelectronics.in/product/max98357-i2s-3w-class-d-audio-amplifier-module/) | 1 | 250.00 |
| Standard delivery to Thane 400601, Maharashtra, verified in cart | | 117.00 |
| Total including GST and shipping | | **367.00** |

Live page reported nine in stock. The cart showed Rs 367 with Standard Delivery selected and the Thane postcode applied. No purchase was placed. IHC's Rs 249 MAX98357 is sold out, so it is not the selected source. Use this digital amplifier with the 4-ohm speaker above, not the modem EAR output. Its specified supply range is 2.5–5.5 V; battery operation gives less maximum speaker power than the advertised 5 V rating. INMP441 requires a suitable 3.3 V supply. Final GPIO allocation and power/charging isolation must be checked against existing peripherals before assembly.

## Cost summary and unresolved purchasing details

| Group | INR |
| --- | ---: |
| Valetron including earlier verified shipping | 1,376.00 |
| IHC including quoted shipping | 1,686.00 |
| Electronic Spices products plus earlier switch-only shipping reference | 217.00 |
| ThinkRobotics straps, before shipping | 59.98 |
| Punoscho receiver, before shipping | 189.00 |
| KSP amplifier including verified shipping | 367.00 |
| **Planning subtotal** | **3,894.98** |

Add ThinkRobotics and Punoscho shipping, any change in Electronic Spices shipping, a verified matching battery lead if connectors are retained, and mounting/padding hardware if not available. **Rs 3,894.98 is not a final delivered checkout total.** Reserving Rs 200 for the two unknown courier fees gives about Rs 4,095, before unpriced mounting/connector parts; that reserve is an estimate, not a quote. The three AI audio parts add Rs 568 in products plus Rs 117 additional shipping, or Rs 685 total. The previous Rs 2,942 estimate did not cover this expanded build. SIM/data/voice, AI API usage, hosting and gateway-phone SMS costs are separate. Reuse the USB-C-to-USB-C cable already used with the existing charger and XIAO; no new power adapter or PD-trigger cable is proposed. If that cable is unavailable, its replacement is not priced here. Skip tape or other supplies only if equivalent suitable insulation/materials are already available.

Battery pack mating connector/polarity remains unverified; the modem documentation specifies JST-XH at VBAT. Do not substitute a JST-PH or JST-SM cable on name alone. Do not modify a live battery connector without appropriate assembly precautions. No purchase or soldering should be treated as approved electrical/mechanical verification.

## Live conversation and AI

- User confirmed live caregiver conversation, not recorded voice messages. Proposed behavior: a separate Call button starts a normal cellular voice call; both people can speak. True walkie-talkie push-to-talk is a different protocol and is not implemented.
- The selected modem is advertised for calls and has MIC/EAR pins. The exact shipped revision/firmware, VoLTE support on the chosen SIM, audio circuit, receive volume and call controls still need confirmation/test. This shopping list is a prototype/test BOM, not a guarantee of working voice calls on arrival. Keep the existing SOS/Cancel actions distinct.
- Current firmware caregiver uploads/voice are stubs; removal detection and cellular calls are not implemented. Do not mark those features working because parts have been identified.
- Current fall detection uses thresholds; the repository has no trained fall model. Small on-device ML experiments can use the existing XIAO/MPU6050, with data collection and validation first. No additional AI accelerator is proposed.
- AI audio path is now priced: INMP441 -> XIAO -> LTE/Wi-Fi -> authenticated HTTPS/WSS backend -> speech recognition, language model and speech synthesis -> XIAO -> MAX98357A -> 4-ohm speaker. ESP32-S3 has suitable I2S support: https://docs.espressif.com/projects/esp-idf/en/v5.5/esp32s3/api-reference/peripherals/i2s.html . A base URL alone does not implement voice; the backend needs audio endpoints/protocols, supported formats and authentication. Keep provider API keys on the server. Start with button-controlled recording/playback; wake word and acoustic echo handling are additional software work. The call button can have a separate long-press AI action while idle; do not repurpose SOS/Cancel.
- The modem's analog microphone/receiver and the ESP32's digital AI microphone/speaker are separate paths in this proposal. They cannot simply be wired together. If the user accepts live caregiver calls through our web app over data, the digital audio path could serve both features; removing the analog mic, receiver and coupling spares saves Rs 207 plus Punoscho shipping. That is a conditional design saving, not an accepted requirement change. Real-time streaming and caregiver browser software would still need implementation; simultaneous speakerphone conversation needs echo control.
