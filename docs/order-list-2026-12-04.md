# Bindu — proposed prototype order, 4 December 2026

## Latest decision — compact-watch purchases on hold, 6 December

User rejected the bulky split watch/strap-pod concept and wants a single watch case. Some parts are already ordered and cannot be cancelled; individual affected items remain unidentified. Preserve them and do not order duplicates. **Do not buy the large Robu case or the smaller replacement modem/battery based on the previous proposals.** Assistant-designed PCB work was requested to save external design fees but has not been completed. The corrected single-case study is 58 × 54 × 40 mm with assumptions and unresolved fit/RF details, not a verified compact design. See [complete findings and PCB handoff](compact-watch-findings-2026-12-06.md). Prices below remain historical references; no final compact-watch order or minimum delivered cost is established.

Delivery PIN: 400601, Thane, Maharashtra. The remaining-purchase table uses Robu prices checked on 6 December; the older full-build tables retain 4 December planning figures. Neither records amounts paid. Reuse the existing XIAO ESP32-S3 Plus, MPU6050, VL53L1X, DRV2605L, motor, buzzer, SOS/Cancel buttons, headers, soldering equipment, multimeter, and 5 V / 3 A USB-C charger. Do not order another multimeter or its battery.

## Remaining purchases — user update, 6 December 2026

The user reports that only the following items remain pending. The other items in this proposal are no longer on the pending-purchase list; their individual order dates, receipt, quantities and test status have not been confirmed. Do not reorder them from the historical cost tables below.

| Pending product — all from Robu.in | Qty | INR |
| --- | ---: | ---: |
| [KCD1-202-B SHOU HAN power switch, listed 20A / 12V DC](https://robu.in/product/kcd1-202-b-shou-han-spst-10000-times-20a-solder-12v-plugin-rocker-switches-rohs/) | 1 | 39.00 |
| [ABS plastic enclosure, listed 100 × 48 × 70 mm](https://robu.in/product/plastic-lithium-battery-enclosure-box-for-6v/) | 1 | 72.00 |
| [Pro-Range 30 cm × 20 mm fastening strap](https://robu.in/product/pro-range-30cm-lipo-battery-strap-belt-reusable-cable-tie-wrap/) | 2 | 112.00 |
| [MAX30102 heart-rate / SpO2 sensor module (black), I2C 0x57](https://robu.in/product/max30102-heart-rate-and-pulse-oximeter-sensor-module-black/) | 1 | ~214.00 |
| **Pending products subtotal including GST, before shipping** | | **~437.00** |

**Update, 6 December evening:** the user reports that only the MAX30102 and the switch are still pending. Robu blocks automated stock checks, so both are now sourced from Robocraze, which showed them in stock: the [MAX30102 module](https://robocraze.com/products/max30102-pulse-oximeter-heart-rate-sensor-module) at Rs 249, and the [mini SPST rocker switch, 19 × 13 mm, pack of two](https://robocraze.com/products/2-pin-mini-on-off-spst-rocker-switch-19-x-13mm) at Rs 25. That is Rs 274 before shipping.

**Ordered, 6 December 2026:** the user confirmed both Robocraze items are ordered, the MAX30102 module and the mini SPST rocker switch (pack of two). They have not been received or tested. The mini rocker was chosen over the 12 × 4 mm slide switch because the slide switch is rated only 0.5 A, too little for the modem's peaks of more than 2 A. The rocker's current rating is not published by the seller, so check it before relying on it. The Robu items in the table above (KCD1 switch, MAX30102) should not be bought.

MAX30102 added 6 December for vitals (firmware driver in progress). Robu has shown both Rs 169 and Rs 214 for it, so check the live price and stock at checkout. Check that the board's I2C pull-ups go to 3.3 V.

All three listings showed in stock when checked on 6 December. The user selected these alternatives to consolidate the remaining purchase at one website. Robu shipping to 400601 is not confirmed and must be calculated at checkout; do not reuse either earlier supplier's shipping fee. No Robu purchase is confirmed. The switch is a single unit, not the earlier pack of two; straps cost Rs 56 each. The case is an empty battery enclosure: its “6V” designation does not include a battery or change the project's 1S supply. It is bulkier than the earlier case and is only a forearm-demo candidate. Internal fit, complete component stack, insulated mounting, cutouts and strap attachment remain unverified. The full proposal below is retained as historical technical/cost reference, not as a list to order again.

This supersedes the 2 December shopping recommendations in parts-list.md. The user accepted shared digital audio for live caregiver web-app calls and an API-based AI voice assistant. Keep one INMP441 microphone, one MAX98357A amplifier and one 4-ohm speaker for both modes; remove the separate analog modem microphone, receiver and coupling spares. The caregiver must use our web app with internet access; this design does not place ordinary phone-number calls. This is a bulky wrist/forearm demonstration build, not a finished compact watch. Final mechanical fit, battery runtime, charging isolation and call operation are untested. No Raspberry Pi or AI accelerator is needed for the proposed server-based assistant.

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
| [Extra tactile button, caregiver call / AI control](https://www.indianhobbycenter.com/products/12x12x15mm-tactile-push-button-switch) | 1 | 3.00 |
| [INMP441 I2S digital microphone, shared AI / caregiver audio capture](https://www.indianhobbycenter.com/products/inmp441-mems-high-precision-omnidirectional-microphone-module-i2s) | 1 | 249.00 |
| [40 mm 4-ohm 3 W speaker, shared AI / caregiver playback](https://www.indianhobbycenter.com/products/round-bass-speaker-4ohm-3w-full-range-audio-speaker-dia-40mm-stereo-woofer-loudspeaker-for-bluetooth-speaker-and-radio) | 1 | 69.00 |
| Products subtotal | | **1,593.00** |
| Standard surface shipping, store quoted for 400601 | | 75.00 |
| Total | | **1,668.00** |

Protection board is protection, not a CC/CV charger. Reuse the XIAO onboard charger for slow charging. Do not pass modem current through the XIAO 3V3 output. The modem branch and its signal lines need isolation review while charging, not just a switch on VBAT. Respect the board's documented 3.7 V operating minimum under load; a BMS emergency cutoff is not the modem operating cutoff.

The reed switch and magnet are a proposed strap-open sensor. Enclose the glass reed against bending/impact and retain the magnet securely at the opening. Use a GPIO pull-up, filtering/debounce and a deliberate charging/removal mode. Opening the strap can be detected after firmware implementation; slipping a closed band off cannot be reliably identified. This is not confirmed skin-contact sensing.

## Electronic Spices — historical, replaced by Robu above

| Product | Qty | INR |
| --- | ---: | ---: |
| [R13-9 10A / 12 V DC switch, pack of two](https://electronicspices.com/product/r13-9-10a-12v-dc-heavy-duty-hard-plastic-body-spco-toggle-switch-pack-of-2pcs) | 1 pack | 59.00 |
| [Plastic enclosure, listed 118 × 60 × 33 mm](https://electronicspices.com/product/plastic-enclosure-box-118mm-long-for-adapters-and-electronic-projects-pack-of-1-pcs) | 1 | 59.00 |
| Products subtotal | | **118.00** |
| Shipping reference: switch-only cart to Maharashtra | | 99.00 |
| Planning total, if that rate remains after adding the case | | **217.00** |

The case is a cheap candidate for a forearm/wrist mockup. Internal dimensions, mounting bosses, screw/lid contents, strap slots, and the full stack have not been validated. Cutouts are required for buttons, sensor, USB, microphone and speaker. A 118 mm case is substantially larger than a normal watch. Do not buy a small watch shell expecting the development boards to fit. The earlier 97 mm listing had contradictory dimensions and is not selected. Shipping must be recalculated with the case included.

## ThinkRobotics — historical strap, replaced by Robu above

| Product | Qty | INR |
| --- | ---: | ---: |
| [Green 200 × 20 mm fastening straps](https://thinkrobotics.com/products/battery-fastening-velcro-tape-online?variant=39508060078166) | 2 | **59.98** |

Green variant explicitly reported available in live store data; black and blue were unavailable. These are fastening straps, not a finished watch band. Two allow prototype attachment/extension, but actual wrist circumference and slot routing must be checked. Provide a soft insulating pad under the case and keep the hook side away from skin. Shipping to 400601 is **not confirmed**; the store policy tool could not supply a fee, and the two-strap cart redirects to account sign-in before checkout. No sign-in or purchase was performed. Do not call the delivered strap total verified.

## KSP Electronics — shared AI / caregiver audio amplifier

| Product | Qty | INR |
| --- | ---: | ---: |
| [MAX98357A I2S DAC and class-D amplifier](https://kspelectronics.in/product/max98357-i2s-3w-class-d-audio-amplifier-module/) | 1 | 250.00 |
| Standard delivery to Thane 400601, Maharashtra, verified in cart | | 117.00 |
| Total including GST and shipping | | **367.00** |

Live page reported nine in stock. The cart showed Rs 367 with Standard Delivery selected and the Thane postcode applied. No purchase was placed. IHC's Rs 249 MAX98357 is sold out, so it is not the selected source. Use this digital amplifier with the 4-ohm speaker above, not the modem EAR output. Its specified supply range is 2.5–5.5 V; battery operation gives less maximum speaker power than the advertised 5 V rating. INMP441 requires a suitable 3.3 V supply. Final GPIO allocation and power/charging isolation must be checked against existing peripherals before assembly.

## Historical full-build cost summary and unresolved assembly details

| Group | INR |
| --- | ---: |
| Valetron including earlier verified shipping | 1,376.00 |
| IHC including quoted shipping | 1,668.00 |
| Electronic Spices products plus earlier switch-only shipping reference | 217.00 |
| ThinkRobotics straps, before shipping | 59.98 |
| KSP amplifier including verified shipping | 367.00 |
| **Planning subtotal** | **3,687.98** |

Add ThinkRobotics shipping, any change in Electronic Spices shipping, a verified matching battery lead if connectors are retained, and mounting/padding hardware if not available. **Rs 3,687.98 is not a final delivered checkout total.** This uses the previously checked prices and shipping assumptions, not a fresh checkout quote. Sharing audio removes the Rs 12 analog microphone, Rs 189 receiver and Rs 6 coupling spares: Rs 207 saved, plus the entire Punoscho shipment. Five vendors remain. The shared audio set costs Rs 568 in products plus Rs 117 amplifier shipping, or Rs 685 total. The previous Rs 2,942 estimate did not cover this expanded build. SIM data, AI API usage, live-call service/hosting and gateway-phone SMS costs are separate. Reuse the USB-C-to-USB-C cable already used with the existing charger and XIAO; no new power adapter or PD-trigger cable is proposed. If that cable is unavailable, its replacement is not priced here. Skip tape or other supplies only if equivalent suitable insulation/materials are already available.

Battery pack mating connector/polarity remains unverified; the modem documentation specifies JST-XH at VBAT. Do not substitute a JST-PH or JST-SM cable on name alone. Do not modify a live battery connector without appropriate assembly precautions. No purchase or soldering should be treated as approved electrical/mechanical verification.

## Live conversation and AI

- User accepted live caregiver conversations through our web app over internet data, sharing the AI microphone and speaker. The caregiver opens the web app on their phone; the watch uses LTE or Wi-Fi. This is live audio, not recorded voice messages or a normal phone-number call. Keep the existing SOS/Cancel actions distinct.
- A7670C provides the data link; its analog MIC/EAR pins are unused in this design. Retain the previously checked modem rather than silently substituting a different board. This shopping list is a prototype/test BOM, not a guarantee of working live audio on arrival.
- Current firmware caregiver uploads/voice are stubs; removal detection and live web-app calls are not implemented. Do not mark those features working because parts have been identified.
- Current fall detection uses thresholds; the repository has no trained fall model. Small on-device ML experiments can use the existing XIAO/MPU6050, with data collection and validation first. No additional AI accelerator is proposed.
- AI audio path is now priced: INMP441 -> XIAO -> LTE/Wi-Fi -> authenticated HTTPS/WSS backend -> speech recognition, language model and speech synthesis -> XIAO -> MAX98357A -> 4-ohm speaker. ESP32-S3 has suitable I2S support: https://docs.espressif.com/projects/esp-idf/en/v5.5/esp32s3/api-reference/peripherals/i2s.html . A base URL alone does not implement voice; the backend needs audio endpoints/protocols, supported formats and authentication. Keep provider API keys on the server. Start with button-controlled recording/playback; wake word and acoustic echo handling are additional software work. The call button can have a separate long-press AI action while idle; do not repurpose SOS/Cancel.
- Shared caregiver path: INMP441 -> XIAO -> LTE/Wi-Fi -> authenticated live-audio service -> caregiver browser; returning caregiver audio -> XIAO -> MAX98357A -> speaker. AI mode uses the same hardware with the AI backend instead. Pause AI while a caregiver call is active. Real-time streaming, call signaling/session access and caregiver browser software still need implementation; simultaneous speakerphone conversation needs echo control. Taking turns speaking is a simpler initial live mode, but does not demonstrate simultaneous two-way speech. An AI base URL alone does not provide the live-call service. Do not connect the I2S microphone or speaker directly to the modem's analog audio pins.
