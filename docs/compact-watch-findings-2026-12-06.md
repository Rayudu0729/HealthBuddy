# Bindu — compact watch findings and PCB handoff

Updated 6 December 2026, Asia/Calcutta. Delivery PIN: 400601, Thane, Maharashtra.

This records research and concept studies, not a fabrication-ready design or a new purchase order. It supersedes earlier instructions to buy the large enclosure. No new bench evidence, PCB fabrication, purchase, schematic, routing, or Gerber package was produced during this research.

## User intent and ordered parts

- User wants a small, watch-like device with everything inside one case; the strap-mounted modem/battery concept was rejected as too bulky.
- Keep cost low and reuse as many existing/ordered parts as possible. Some orders cannot be cancelled. The user has not identified which individual recent items are non-cancellable; do not infer receipt or test status, request cancellations, or order duplicates.
- User asked whether the assistant can design the PCB to save the design fee. This is the outstanding design objective, not completed work. The immediate subsequent instruction was to update context and push it.
- Existing initial hardware includes XIAO ESP32-S3 Plus, MPU6050, VL53L1X, Adafruit DRV2605L, coin motor, buzzer, buttons, breadboard, headers and jumpers. Retain the Plus controller; camera is excluded. User owns a multimeter, soldering equipment and a working 5 V / 3 A USB-C charger/cable.
- Recent proposed parts (no longer pending according to the earlier user report) include Valetron A7670C-LASS eval board, Bonka 1S 1000 mAh battery, protection board, INMP441, MAX98357A and 40 mm speaker. Exact order/receipt/test status still needs reconciliation.

## Enclosure checks

| Candidate | Dimensions / findings | Decision |
| --- | --- | --- |
| Robu empty battery enclosure | Listed 100 × 48 × 70 mm, Rs 72; “6V” is a box designation, not an included supply | Hold purchase: bulky forearm-demo box, not a watch; internal fit unknown |
| Electronic Spices enclosure | Listed 118 × 60 × 33 mm, Rs 59 | Historical forearm mockup only; unsuitable for normal watch appearance |
| Probots PEM03 | External 103 × 75 × 30 mm; listed usable 85 × 69 × 28 mm; Rs 70 | Sample-fit candidate only, still bulky; no complete-build fit validation |
| Probots PEM103 | Body 97 × 47 × 39 mm; listed usable 95 × 46 × 35 mm; flange drawing extends to 124 mm | Not a compact watch; only 4 mm total usable width beyond the 42 mm modem |
| Probots PEM02 / PEM01 | Usable 60 × 55 × 24 / 69 × 41 × 23 mm | Respectively too short / too narrow for the Valetron modem |

Supplier links: [Robu box](https://robu.in/product/plastic-lithium-battery-enclosure-box-for-6v/), [PEM03](https://probots.co.in/circuitx-plastic-enclosure-medium-pem03.html), [PEM103](https://probots.co.in/surface-mount-plastic-enclosure-medium-pem103.html), [Probots selection guide](https://probots.co.in/technical_data/plastic_enclosures/ProbotsEnclosuresSelectionGuide.pdf).

No off-the-shelf low-budget small watch case was verified to hold the complete build. Do not purchase a small shell based on a concept image.

## Split concept — not the selected direction

A rendered concept showed a 50 × 45 × 22 mm target watch head and a separate 75 × 50 × 23 mm target modem/battery pod on the outer strap. It reused most modules and suggested a 20 mm speaker, optional OLED, short soldered wiring and compact power controls. These were target sizes only; no fit, antenna performance or comfort validation. Estimated additional spending was roughly Rs 1,000–1,500 including shipping allowances, not a quote. User rejected the bulk and requested a single case instead.

## Smaller-part research — candidates, not an order

Prices checked 6 December; stock and checkout totals can change.

| Candidate | Published information | Cost / uncertainty |
| --- | --- | --- |
| [Sharvi A7670C-LNNV breakout](https://sharvielectronics.com/product/a7670c-lnnv-simcom-4g-lte-cat-1-module-breakout-board/) | 33 × 31.7 × 11.4 mm; 3.4–4.2 V; seller specifies >2 A peak; LTE bands B1/B3/B5/B8/B34/B38/B39/B40/B41; no ordinary cellular voice-call support | Rs 775.16 before tax, approximately Rs 914.69 with assumed 18% GST; add-to-basket shown, stock count unconfirmed. Included package lists board only: do not assume antenna included. UART voltage compatibility still needs verification |
| [Lion Battery 350 mAh 25C 1S LiPo](https://lionbattery.in/shop/drones-batteries/lipo-battery/lipo-drone-battery/lipo-1s-3-7v-350mah-25c-rechargeable-lithium-polymer-battery-for-drone-rc-robotics-diy-electronics/) | Approx. 35 × 20 × 6 mm, 3.7 V nominal, 4.2 V max; seller lists 25C and 20 in stock | Rs 305.08 before tax, approximately Rs 359.99 with assumed 18% GST. Connector/polarity/protection configuration unconfirmed; C-rating is a seller claim, not measured system performance |
| [KitsGuru 20 mm speaker](https://kitsguru.com/collections/electronics-components/products/small-horn-speaker-diy-0-5w-8r-20mm) | 20 mm diameter, 8 ohm, 0.5 W; in stock | Rs 39; depth not published/verified. Reuse MAX98357A only with suitable output limit for this speaker |
| 0.96-inch I2C OLED | Full board roughly 28 × 28 mm planning allowance, not only the active screen | Rs 189 budget allowance; exact supplier board dimensions, header height and stock need confirmation |

The 350 mAh battery stores 35% of the nominal energy of a 1000 mAh pack at the same voltage. Roughly one-third runtime at comparable load is an estimate, not measured runtime; LTE voice may drain it quickly. Generic 500 mAh cells rated 1C–2C were not accepted merely because they fit: 0.5–1 A ratings do not establish suitability for >2 A modem peaks. Long LiHV drone packs were not selected; a 4.35 V full charge is not a direct substitute for a 4.2 V-limited design.

Earlier smaller-parts budget: Rs 1,903–2,203 before shipping (including case/materials and optional OLED allowances), approximately Rs 2,200–2,700 with shipping allowance. This was not a verified delivered quote and did not establish compact fit. Do not use it as a final compact-watch order or subtract hypothetical refunds from ordered hardware.

## Single-case layout study and correction

Earlier 55 × 50 × 25–30 mm target was too optimistic when all breakout boards were included. A conservative study used a **58 × 54 × 40 mm external body**, excluding lugs and button protrusions, with nominal 2 mm walls and a 54 × 50 mm rectangular cavity. This is not a proven minimum, final CAD, or fit guarantee.

An interactive visual showed four selectable layers. Its JavaScript parsed, all four layer handlers rendered in a mock DOM, and the 15 rectangular/circular bounding envelopes were checked for cavity containment and within-layer non-overlap. This only checks the stated geometry. It does not validate actual boards, rounded corners, fasteners, connectors, RF clearance, wiring bend radius, or tolerances.

| Layer, measured upward from skin-side outer base | Components and footprint allowances |
| --- | --- |
| Base: z 0–2 mm | Insulating case base |
| Battery/vibration: z 2–9 mm | Battery ~35 × 20 × 6; DRV2605L 25.8 × 17.8 × 4.6 (check owned revision); motor diameter 10; power-control space 15 × 20 mm, circuit not finalized |
| Gap: z 9–10 mm | 1 mm provisional separation |
| Modem/mic: z 10–21.4 mm | Sharvi modem 33 × 31.7 × 11.4; INMP441 14 × 14 mm allowance; 49 × 10 mm wire/connector routing reservation |
| Gap: z 21.4–22.4 mm | 1 mm provisional separation |
| Controller: z 22.4–28.4 mm | XIAO Plus 21 × 17.8 published footprint; amplifier 19 × 18, MPU6050 21 × 15, BMS 25 × 17 mm provisional allowances; 6 mm height assumes short leads, no tall plug-in headers |
| Gap: z 28.4–29.4 mm | 1 mm provisional separation |
| Face: z 29.4–35.4 mm | OLED 28 × 28 × 6 allowance; speaker diameter 20 with unverified depth assumed ≤6; VL53L1X full board 25 × 12 allowance; insulated reed 14 × 3 allowance |
| Headroom/lid: z 35.4–40 mm | 2.6 mm headroom and 2 mm lid |

Sources: [XIAO dimensions](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/), [DRV2605L dimensions](https://www.adafruit.com/product/2305), [comparison amplifier board](https://shillehtek.com/blogs/shillehtek-product-manuals/max98357-i2s-class-d-audio-amplifier-module-pre-soldered-manual). The comparison amplifier is not proof of the supplied KSP board's dimensions. VL53L1X chip dimensions are not the full breakout dimensions.

Unresolved: LTE and XIAO Wi-Fi antenna geometry/clearance (not successfully allocated), exact INMP441/MPU/BMS/amplifier/sensor dimensions, display headers, speaker depth/acoustic cavity, battery leads/protection, side-button mechanisms, USB access, mounting, thermal/skin insulation and complete power circuit. Separate buzzer omitted in this study; speaker alarm would require firmware work. Reed remains in case with magnet at strap closure; it detects opening, not reliable skin contact or removal of a closed band.

**Ordering verdict: hold replacement modem, battery and final enclosure purchases.** The study demonstrates why the build remains thick; it does not demonstrate that everything fits a small watch.

## Custom PCB options and cost distinction

A carrier/connection PCB replaces wiring but cannot shrink the 64.2 × 42 × 10 mm Valetron evaluation board. A genuinely compact integrated PCB replaces several breakout boards with their circuits and a small cellular module. It needs schematic/layout work, power and RF review, assembly and hardware bring-up. Preserve the ordered boards as development/test hardware rather than desoldering their chips to chase savings. Salvaging the modem module requires specialist rework and is not the budget assumption.

Prior planning estimates, not vendor quotes or a promised minimum:

| Route | Extra-spending allowance | Limits |
| --- | --- | --- |
| Carrier PCB reusing boards | Rs 1,500–3,000 | Assumes unpaid design/self-assembly; does not meet compact-watch size by itself |
| Integrated PCB initial build attempt | Rs 8,000–20,000 excluding paid design | Includes rough fabrication/parts/assembly/revision allowances; no final BOM or vendor quote; working result not guaranteed |
| Professionally designed prototype | Roughly Rs 35,000–70,000+ | Scope-dependent allowance including paid design; not a market minimum or complete product-development quote |

[INDiPCB](https://indipcb.com/faq) advertises three qualifying two-layer bare boards for Rs 699 before GST/delivery, limited to its published offer specifications. That excludes components/assembly and does not price a dense 4-layer watch PCB. Its assembly charges include setup/stencil, components and soldering. [LionCircuits](https://www.lioncircuits.com/quote?layers=2) requires design files/specifications for a fabrication quote. [Hexcode Plus](https://hexcodeplus.com/pricing.html) publishes indicative 2–4 layer design fees from Rs 25,000; this is one firm's pricing, not a universal floor.

Assistant can help prepare schematic, PCB layout and manufacturing files, saving an external design fee, but no such files exist yet. Do not claim a minimum extra cost for a working compact watch until architecture, dimensions, reuse allocation, BOM, fabrication/assembly requirements, tax and shipping are established. Physical assembly/testing and any respin still cost money. Keeping XIAO can reduce integration work; reuse of other complete breakout boards inside the final case depends on dimensions. Reuse of the large modem/battery in the bench prototype is different from reuse inside the compact watch.

## Electrical and functionality constraints to retain

- Shared digital audio: INMP441 → XIAO → LTE/Wi-Fi → backend, with return audio through MAX98357A and one speaker. Caregiver uses the web app; LNNV's lack of cellular calling does not itself rule out internet audio, but streaming/data integration remains unimplemented.
- API base URL is not a complete AI/live-call service. Backend audio endpoints, authentication, STT/LLM/TTS, live signaling/session handling and caregiver client remain work. Provider secrets stay server-side; pause AI during caregiver calls. Simultaneous speakerphone audio needs echo control.
- Existing fall detection uses thresholds, not a trained/validated model. Removal sensing and live AI/caregiver voice are not demonstrated. Purchases and diagrams are not evidence of operation.
- Use the proper 1S battery input for the Valetron board, never its 12–42 V barrel input for a raw 1S cell; never power the modem from XIAO 3V3. [Valetron specifications](https://docs.valetron.com/wiki/products/a7670x-eval/specifications) list 3.7–4.2 V battery input and >400 mAh recommendation. The separate 350 mAh candidate was for the Sharvi board, not a validated replacement on Valetron.
- Existing XIAO charger is slow (approximately 100 mA class); a 1S BMS is protection, not a charger. Charger/load sharing, modem isolation, UART backfeed, peak-current supply and safe low-voltage behavior require a complete schematic. No finalized switch/MOSFET circuit is approved by these concepts.
- Battery mating connector and polarity must be checked; do not interchange JST-XH, PH or SM based only on name. INMP441 needs a suitable regulated supply. Final UART levels and complete GPIO allocation remain open.
- No runtime, waterproofing, medical accuracy, RF compliance or production-readiness claims are established. SIM/data/API/hosting costs are separate.

## Next work after this context push

1. Reconcile the non-cancellable orders and measure actual board/battery envelopes, headers and connectors.
2. Select a clear case-size target and reuse architecture; maintain existing purchased parts for functional prototyping.
3. Prepare and review a complete schematic, power design, GPIO allocation and mechanical/RF placement before routing/fabrication.
4. Quote fabrication, assembly, additional components, enclosure, shipping and a revision allowance from the actual design.
5. Verify assembled power, charging, thermal behavior, RF, sensing, AI/live calls and runtime before claiming a compact working watch.
