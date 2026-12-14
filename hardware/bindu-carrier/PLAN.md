# Bindu carrier PCB: design spec and implementation plan

Status: plan only (14 Dec 2026). No KiCad files exist yet. Target: **KiCad 10.0.8** native files, JLCPCB 2-layer fab plus SMD assembly, ordered this week.
Tools: `C:\Users\Rayudu.Rambabu\AppData\Local\Programs\KiCad\10.0\bin\kicad-cli.exe` and `...\KiCad\10.0\bin\python.exe`.

Fixed decisions (user): modules plug into female headers (no chip-down MCU or modem). Board size is flexible for the forearm demo but should stay compact. Modules: XIAO ESP32-S3 **Plus**, KTRON SIM A7672S 4G/2G+GNSS dev board, MAX30102, 1.3" SH1106 I2C OLED, MPU6050 (GY-521), 1000 mAh 1S LiPo, 40 mm 4 Ω speaker.

---

## 1. Key design decisions

| # | Decision | Why |
|---|---|---|
| D1 | The PCB net map follows the firmware Kconfig defaults exactly (section 3). No firmware change is needed for v1. | This is a hard requirement. |
| D2 | XIAO back-pad signals (GPIO38, GPIO11, GPIO12) and XIAO BAT+ reach the carrier through a **6-pin "XIAO-BACK" pad/header (J3)**. The user solders short 30 AWG wires from the Plus back pads to J3. | All 14 edge pins are already used (section 3). The female-header seating gap stops back pads from mating directly. |
| D3 | The modem runs **directly from the switched battery rail VBAT_SW** (3.4–4.2 V, within the A7672S VBAT range), with ≥ 700 µF of bulk capacitance at the modem header. It is never powered from XIAO 3V3. | Per the A7672S HW design: VBAT 3.4–4.2 V; LTE peak ≈ 1 A, GSM bursts ≈ 2 A; ≥ 200 µF if the supply can source 1 A, ≥ 600 µF otherwise, with sag kept < 300 mV. |
| D4 | No 5 V system rail and no load-sharing power path. A TP4056 1 A linear charger charges the cell, and the cell feeds everything through the rocker-controlled load switch. | A power path whose VSYS rises to ~4.7–5 V on USB would exceed the modem's 4.2 V maximum. Keep it simple. |
| D5 | The XIAO is powered from **VBAT_SW through its own BAT+ back pad** (J3 wire). Its onboard LDO makes 3V3, and the carrier uses the XIAO 3V3 pin as the 3.3 V rail for modules. | This is the XIAO's native battery input, with no diode drop. Seeed maps ADC_BAT to GPIO10, which matches the firmware `BINDU_PIN_BATTERY_ADC=10`. |
| D6 | Battery voltage sense: use the Plus **internal ADC_BAT divider on GPIO10** and calibrate `BINDU_BATTERY_DIVIDER_X1000`. A carrier divider (2 × 100 k + 100 nF) is placed **DNP**, with a solder jumper, as a fallback. | Seeed lists D16 and ADC_BAT as the same GPIO10, so a second divider would sit in parallel with the internal one. |
| D7 | The rocker switch only drives the **gate of a P-MOSFET load switch** (2 × AO3401A in parallel). It carries no load current. | The mini rocker has no published current rating; the modem peaks at 2 A. |
| D8 | On-board protection: DW01A + FS8205A (cell protection) and 2 × AO3401A reverse-polarity FETs (with a solder-jumper bypass). The battery connector is keyed. | A reversed battery already destroyed the A7670C. |
| D9 | Modem UART goes through 2 × 2N7002 bidirectional level shifters referenced to the modem header's VIO pin. | The A7672S UART is 1.8 V logic. The dev board may or may not shift it. The shifter passes 1.8, 3.3 and 5 V levels, so it is correct in every case. |
| D10 | Audio is chip-down: MAX98357A amp (firmware-matched) from VBAT_SW, and an ICS-43434 I2S MEMS mic (INMP441-compatible format, L/R = GND = left slot as `audio.c` expects). An INMP441 module header is the DNP fallback. | This matches the user requirement and `audio.c` (Philips I2S, mic in the left slot, amp gets L+R). |
| D11 | Buzzer: passive SMD magnetic buzzer, resonant near **2.7 kHz**, low-side 2N7002 with a flyback diode. | The firmware drives a 2.7 kHz LEDC square wave (`feedback.c`). |
| D12 | The modem dev board is mounted **off-board** on its own standoffs and joined by a 10-pin 2.54 mm header plus a short harness (≤ 10 cm; VBAT/GND doubled, 22 AWG). | KTRON board dimensions and pinout are unknown, so mechanical coupling is not possible this week. |
| D13 | 2-layer, 1.6 mm FR4, 1 oz copper, bottom layer mostly GND pour. | The board is simple and slow. The modem's RF is on its own board, so 4 layers are not justified. |
| D14 | JLCPCB assembles SMD parts only, on the top side. The user hand-solders all THT headers, connectors, the rocker cable and the speaker. | Avoids THT assembly fees and delays. |

## 2. Block diagram

```
 USB-C (CHARGE) ─VBUS─► TP4056 (1 A) ──BAT──┐
                                            │
 LiPo 1000 mAh ─J_BAT(keyed)─► Q_REV (2×AO3401A) ─► VBAT ──┬─► DW01A/FS8205A (in cell − path)
                                                           │
                         Rocker (J_SW, gate only) ─► Q_SW (2×AO3401A, soft-start) ─► VBAT_SW
                                                                                    │
     ┌──────────────────────┬─────────────────────┬─────────────────────────────────┤
     ▼                      ▼                     ▼                                 ▼
 J_MODEM (VBAT×2)      MAX98357A ─► J_SPK     XIAO BAT+ (via J3 wire)        DRV2605L header VDD
 + 2×330 µF + 3×22 µF   (4 Ω 40 mm)           XIAO LDO ─► +3V3 (XIAO 3V3 pin)
     │ UART via 2×2N7002 shifter (VIO ref)        │
     ▼                                            ├─► I2C headers: OLED, MAX30102 (bottom), MPU6050, DRV2605L, VL53L1X
 A7672S dev board (off-board)                     ├─► ICS-43434 mic (I2S)
                                                  ├─► buttons SOS / CANCEL / CALL (10 k pull-ups)
 XIAO ESP32-S3 Plus (female headers 2×1×7)        ├─► reed switch J_REED
                                                  └─► buzzer driver
```

## 3. Net / pin table (must match firmware Kconfig defaults)

Sources: `firmware/components/pins/Kconfig`, `strap/Kconfig` (GPIO4), `sync/Kconfig` (LTE TX 43 / RX 44, UART1, 115200), and the Seeed Plus pin map (D11=GPIO38, D12=39, D13=40, D14=41, D15=42, D16=GPIO10=ADC_BAT, D17=13, D18=12, D19=11).

| XIAO pin | GPIO | Net | Peripheral / notes |
|---|---|---|---|
| D0 | 1 | BUZZER | 2N7002 gate (100 Ω series, 100 k pull-down) → buzzer |
| D1 | 2 | BTN_SOS | SOS button to GND, 10 k external pull-up (bench showed GPIO2 LOW at idle; check after fitting) |
| D2 | 3 | BTN_CANCEL | CANCEL button to GND, 10 k pull-up (GPIO3 is a strapping pin; idle-high is fine) |
| D3 | 4 | STRAP_REED | J_REED (2-pin) reed to GND, 10 k pull-up |
| D4 | 5 | I2C_SDA | All I2C headers. 4.7 k pull-up to 3V3 **DNP** (modules have their own) |
| D5 | 6 | I2C_SCL | Same as SDA |
| D6 | 43 | LTE_TX_MCU | Shifter → MODEM_RXD (J_MODEM pin 6). The ROM prints at boot; harmless |
| D7 | 44 | LTE_RX_MCU | Shifter ← MODEM_TXD (J_MODEM pin 5) |
| D8 | 7 | I2S_BCLK | MAX98357A BCLK + ICS-43434 SCK |
| D9 | 8 | I2S_WS | MAX98357A LRCLK + ICS-43434 WS |
| D10 | 9 | I2S_MIC_SD | ICS-43434 SD (L/R tied to GND) |
| 3V3 | – | +3V3 | XIAO LDO output → modules, pull-ups, mic, shifter low side |
| GND | – | GND | |
| 5V | – | XIAO_5V | Not connected (test pad only). XIAO USB is for data and flashing |
| back D11 | 38 | I2S_AMP_DIN | J3-1 → MAX98357A DIN |
| back D19 | 11 | BTN_CALL | J3-2 → CALL button, 10 k pull-up |
| back D18 | 12 | MPU_INT | J3-3 → J_MPU INT pin (reserved in firmware) |
| back BAT+ | – | VBAT_SW | J3-4 → XIAO battery input |
| back BAT− | – | GND | J3-5 |
| back D16 / ADC_BAT | 10 | (internal) | Firmware battery ADC. Carrier divider BAT_SENSE → J3-6 is DNP, behind JP_ADC |
| back D17 | 13 | MODEM_PWRKEY_CTL | **Not in firmware.** Test pad plus DNP MMBT3904 that pulls PWRKEY low, for future use |
| back D12/D13 | 39/40 | – | GPS defaults (NEO-6M, `BINDU_GPS_ENABLE=n`). Unused; JTAG pads |
| back D14/D15 | 41/42 | – | Spare |

### Pin conflicts and flags

1. **XIAO pin count:** the firmware uses all 11 edge GPIOs (D0–D10). Four more functions (amp DIN 38, CALL 11, MPU INT 12, battery ADC 10) exist only on Plus back pads. They need hand wiring (D2), and a standard non-Plus XIAO cannot run this board.
2. **Doc mismatch:** `firmware/README.md` calls GPIO11 "D11" and GPIO12 "D12". Seeed and the Kconfig help say D19 = GPIO11, D18 = GPIO12, D11 = GPIO38. The GPIO numbers are consistent; only the labels in the README are wrong (not edited here).
3. **ADC_BAT and D16 are both GPIO10**, so the internal divider ratio is unknown. Do not populate the carrier divider together with the XIAO BAT+ wire unless you recalibrate.
4. **Modem PWRKEY has no firmware GPIO.** v1 relies on the dev board's power-on (button or auto-start jumper). GPIO13 is reserved for a later firmware change.
5. **Back-pad geometry is unverified:** whether D11–D19 are bottom SMD pads or castellations, and their pitch. J3 wiring works either way. Check against Seeed's "XIAO Plus Base (with bottom pad lead out)" KiCad project before layout.

## 4. Power budget and power tree

| Load (rail) | Typical | Peak | Notes |
|---|---:|---:|---|
| A7672S (VBAT_SW) | 17 mA idle, ~600 mA LTE TX | 1 A LTE, **2 A GSM burst** | Jio is LTE-only, so ~1 A is realistic. Size for 2 A anyway |
| MAX98357A + 4 Ω (VBAT_SW) | ~150 mA speech | ~0.6 A | Volume 70 % default |
| XIAO ESP32-S3 (BAT→LDO) | 60–100 mA Wi-Fi | ~350 mA TX | |
| OLED 1.3" (3V3) | 15–25 mA | 30 mA | |
| MAX30102, MPU6050, VL53L1X (3V3) | ~10 mA | 50 mA | LED pulses |
| DRV2605L + ERM (VBAT_SW preferred) | 0 | ~100 mA | Feed module VDD from VBAT_SW if it accepts 2.5–5.2 V; this keeps load off the XIAO LDO |
| Buzzer (VBAT_SW) | 0 | ~40 mA | |
| **Worst case** | ~250 mA | **~3.1 A** (GSM burst + audio + Wi-Fi TX) | FS8205A/DW01A overcurrent trips at ≈ 3–3.7 A after a ~10 ms delay, so bursts pass |

Runtime estimate: ~110 mA average → ~8 h on 1000 mAh (not measured).
Series drop at 2 A: Q_REV ~60 mV + Q_SW ~60 mV + FS8205A ~80 mV ≈ 0.2 V. The modem stays ≥ 3.4 V only while the cell is ≥ 3.6 V. This is accepted for the demo (risk R3).
Trace widths: VBAT/VBAT_SW/GND paths ≥ 2 mm (per the SIMCom guide). Signals 0.2 mm.

## 5. BOM (JLCPCB SMD assembly, top side)

**None of these LCSC numbers were live-checked** (no parts-search access this session). "Confident" means a commonly used Basic part number recalled from memory. The implementer must verify every line in the JLC parts search before ordering and swap to an in-stock equivalent where needed.

| Ref | Part | Package | LCSC | Confidence | Qty |
|---|---|---|---|---|---:|
| U1 | TP4056 Li-ion charger, RPROG 1.2 k = 1 A | ESOP-8 | C16581 | Unverified | 1 |
| U2 | DW01A battery protection | SOT-23-6 | C14213 | Confident | 1 |
| Q1 | FS8205A dual N-MOSFET | TSSOP-8 | C32254 | Confident | 1 |
| Q2–Q5 | AO3401A P-MOSFET (2 reverse-polarity + 2 load switch) | SOT-23 | C15127 | Confident | 4 |
| Q6–Q8 | 2N7002 (2 UART shifters + buzzer driver) | SOT-23 | C8545 | Confident | 3 |
| Q9 | MMBT3904 PWRKEY driver (**DNP**) | SOT-23 | C20526 | Confident | 1 |
| U3 | MAX98357AETE+T I2S class-D amp | TQFN-16 3×3 | C910544 | Unverified, Extended | 1 |
| U4 | ICS-43434 I2S MEMS mic, bottom port (needs Ø0.8–1 mm PCB hole) | LGA 3.5×2.65 | unverified (search "ICS-43434") | Unverified, Extended | 1 |
| BZ1 | Passive magnetic buzzer, ~2.7 kHz, 3 V (MLT-8530 class) | 8.5×8.5 SMD | C94599 | Unverified | 1 |
| D1 | 1N4148W flyback diode | SOD-123 | C81598 | Confident | 1 |
| D2, D3 | LED red (CHRG) / green (STDBY) | 0603 | C2286 / C72043 | Confident | 2 |
| J1 | USB-C 16-pin receptacle (charge only, CC 5.1 k ×2) | SMD | C2765186 | Unverified, Extended | 1 |
| SW1–SW3 | Tactile switch SOS / CANCEL / CALL | 5.1×5.1 SMD | C318884 | Unverified | 3 |
| SW4 | Tactile switch, modem PWRKEY | 5.1×5.1 SMD | C318884 | Unverified | 1 |
| C_bulk | 330 µF 6.3 V tantalum/polymer ×2 (on VBAT_SW at J_MODEM) | 7343 (D) | search "330uF 6.3V 7343" | Unverified | 2 |
| C | 22 µF 10 V X5R ×3 (modem), ×2 (amp) | 0805 | C45783 | Confident | 5 |
| C | 10 µF ×3 (TP4056 in/out, mic), 1 µF ×2, 100 nF ×10, 33 pF ×1, 10 pF ×1 | 0603 | C19702 / C15849 / C14663 / C1663 / C1634 | Mostly confident | – |
| R | 10 k ×6, 100 k ×6, 4.7 k ×4 (shifters), 4.7 k ×2 (I2C, **DNP**), 5.1 k ×2, 1.2 k ×1, 1 k ×3, 100 Ω ×2, 1 M ×1 (amp SD_MODE), 0 Ω jumpers | 0603 | C25804 / C25803 / C23162 / C23186 / C22765 / C21190 / C22775 / C22935 / C21189 | Mostly confident | – |
| JP1–JP6 | Solder jumpers (Q_REV bypass, ADC divider, UART shifter bypass ×2, PWRKEY auto-on, INMP441 select) | PCB pads | – | – | – |

**Hand-soldered (not assembled by JLC):**

| Ref | Part |
|---|---|
| J_XIAO | 2 × 1×7 female headers, 2.54 mm, low profile |
| J3 | XIAO-BACK 1×6 2.54 mm pads/header (wires from the Plus back pads) |
| J_BAT | 2-pin JST matching the battery's plug. **Open question Q2**: PH 2.0 or XH 2.5 |
| J_SW | 2-pin for the rocker leads |
| J_SPK | 2-pin for the speaker |
| J_REED | 2-pin for the reed switch |
| J_MODEM | 1×10 2.54 mm male header |
| J_OLED | 1×4 female header (pin order selectable by solder jumpers; SH1106 boards differ) |
| J_MPU | 1×8 female header (GY-521 order) |
| J_MAX | 1×7 female header, **bottom side**, skin-facing |
| J_DRV, J_TOF | 1×5 to 1×7 female headers for DRV2605L and VL53L1X (firmware uses both; pin orders as on the bench boards) |
| J_MIC | INMP441 header, DNP fallback |

Order 5 boards with 2 assembled (JLC economic PCBA). Rough cost: under USD 60 plus about USD 3 per Extended part (estimate, not a quote).

## 6. J_MODEM header (generic, pending measurement)

| Pin | Net | Notes |
|---|---|---|
| 1, 2 | VBAT_SW | To the dev board's **battery / VBAT input** (3.4–4.2 V). Never to a 5–12 V input |
| 3, 4 | GND | |
| 5 | MODEM_TXD | Modem output → shifter → GPIO44 |
| 6 | MODEM_RXD | GPIO43 → shifter → modem input |
| 7 | MODEM_VIO | Dev board's UART logic level (VDD_EXT 1.8 V or its 3.3/5 V shifted side). Shifter high-side reference |
| 8 | MODEM_PWRKEY | SW4 to GND; JP5 ties it to GND for auto-start; Q9 (DNP) from GPIO13 |
| 9 | MODEM_RESET | Test pad only (SIMCom advises against using RESET for power-on) |
| 10 | MODEM_STATUS | Test pad / NETLIGHT, for future use |

**The user must check on the KTRON board when it arrives** (needed before layout freeze; if it is late, ship the generic header above):

1. The power input(s): is there a VBAT / Li-ion pad or connector that feeds the module VBAT directly, or only 5 V / 12 V into an onboard regulator? Photograph both sides.
2. The UART header pin names and logic level: measure TXD idle voltage with a multimeter (1.8, 3.3 or 5 V) and the voltage on any VCCIO/VIO pin.
3. Whether PWRKEY is on a header pin, and whether the board auto-starts on power-up (auto-on jumper?).
4. Board outline and mounting holes (mm), and antenna connector types (LTE main, GNSS).
5. Whether MIC/SPK pins are exposed (for the future modem-voice path; not wired in v1).
6. With the battery rail at 3.7 V, the idle current, to confirm there is no regulator running off VBAT.

## 7. Board outline, stackup and placement

- **Outline:** ~62 × 44 mm rectangle, 2 mm corner radius, 4 × M2 holes (Ø2.2 mm, 3 mm from the edges). Freeze it after the module footprints are placed; keep ≤ 65 × 48 mm.
- **Stackup:** 2-layer 1.6 mm FR4, 1 oz/1 oz, HASL lead-free, green mask, white silk. Bottom layer is solid GND with stitching vias every ~5 mm. Top layer is power plus signals.
- **JLCPCB rules (DRC):** track/space ≥ 0.15 mm (fab minimum 0.127 mm), via 0.3 mm drill / 0.6 mm pad, hole-to-hole ≥ 0.5 mm, copper-to-edge ≥ 0.3 mm, silk text ≥ 0.8 mm height / 0.15 mm width, mask expansion 0.05 mm.
- **Top side:** XIAO at one short edge with USB-C overhanging the board edge by ~1 mm for cable access; J3 directly beside the XIAO's back-pad end. Carrier USB-C (charge) on the opposite short edge. Charger and protection near J_BAT. MAX98357A near J_SPK with a short DIN/BCLK run. Buzzer, mic (port hole away from the speaker), and the three buttons on the long edges (SOS largest and most reachable; CALL on the opposite edge from SOS to avoid mis-presses). OLED header placed so the module lies over the board on 11 mm headers (OLED 1.3" ≈ 35 × 34 mm). MPU6050 rigid on the top side, with orientation marked on the silk (axes matter for the obstacle gesture).
- **Bottom side:** J_MAX30102 sensor header (THT, sensor faces the skin), with a window or flush mounting in the strap. The battery sits under the board on foam tape; keep the bottom free of tall parts other than J_MAX.
- **Modem:** off-board, on the forearm strap next to the carrier, 10-pin harness. Bulk capacitors sit at the J_MODEM pins; recommend also adding 470 µF at the dev board's VBAT if it lacks bulk capacitance.
- **Keep-outs:** no copper under the XIAO's U.FL / antenna end (both layers). Keep the modem antennas ≥ 20 mm from the speaker magnet and the carrier GND edge.

## 8. Implementation tasks (in order)

**Task 0. Gather inputs.**
- Ask the user before downloading files.
- Seeed `XIAO_Plus_Base_with_botton_pad_lead_out_V1.0.zip` and the XIAO Plus schematic PDF. Use them to confirm back-pad positions and pitch, and the ADC_BAT divider and BAT pad wiring.
- The Seeed XIAO KiCad footprint library.
- The KTRON measurements from section 6, if available.
- Record the results in `hardware/bindu-carrier/NOTES.md`.

**Task 1. KiCad 10 project and schematic** in `hardware/bindu-carrier/` (`bindu-carrier.kicad_pro`, `.kicad_sch`, project-local `lib/` for custom symbols and footprints).
- Scripted generation is allowed: a Python script in `hardware/bindu-carrier/scripts/` writes S-expression schematics, embedding symbols from `KiCad\10.0\share\kicad\symbols`.
- Output must be native KiCad 10 format. If the generator emits an older format, run `kicad-cli sch upgrade` (check `kicad-cli sch --help` for availability) and commit the upgraded file.
- Hierarchical sheets: power, MCU and headers, modem interface, audio, UI (buttons, buzzer, reed).
- Every part carries a `LCSC` field and a `DNP` attribute where marked above.
- Net names exactly as in section 3.
- Gate: `kicad-cli sch erc --exit-code-violations --severity-error bindu-carrier.kicad_sch` returns 0 with no errors. Warnings are reviewed and listed in NOTES.md.

**Task 2. Layout and routing** (`bindu-carrier.kicad_pcb`).
- Set up the JLCPCB rules from section 7 as board design rules (or a `.kicad_dru`).
- Place parts per section 7.
- Routing options: the `pcbnew` Python module if it is present in KiCad 10's Python (check `python.exe -c "import pcbnew"` first), or Freerouting via a Specctra DSN round trip (ask the user before downloading Freerouting). Hand-route power: ≥ 2 mm VBAT/VBAT_SW/GND to J_MODEM and the amp.
- Pour GND on both layers.
- Gate: `kicad-cli pcb drc --exit-code-violations --severity-error --schematic-parity bindu-carrier.kicad_pcb` returns 0, with no unconnected items and schematic parity clean.

**Task 3. Fab outputs** into `hardware/bindu-carrier/fab/`, using kicad-cli:
- Gerbers: `pcb export gerbers` (Protel extensions, edge cuts included) plus `pcb export drill` (Excellon, PTH/NPTH split, mm). Zip them as `bindu-carrier-gerbers.zip`.
- JLC BOM: `sch export bom` with fields Comment, Designator, Footprint, LCSC; DNP and hand-solder parts excluded; reformat to a JLC CSV.
- JLC CPL: `pcb export pos --format csv --units mm --side front`; rename columns to Designator, Mid X, Mid Y, Layer, Rotation; apply per-footprint rotation offsets (a known JLC issue: check SOT-23, ESOP-8, TQFN, USB-C in JLC's preview).
- Schematic PDF: `sch export pdf`.
- 3D render: `pcb render --side top` and `--side bottom` to PNG; `pcb export step` is optional.
- Gate: all files exist; the Gerber zip opens in JLC's viewer (user step); BOM lines all have LCSC numbers.

**Task 4. Order** (user): upload the Gerbers, BOM and CPL to JLCPCB. Check the part placement preview, especially rotations and the U4 mic port hole. Pay.

## 9. Risks

| ID | Risk | Mitigation |
|---|---|---|
| R1 | KTRON dev board has only a 5–12 V input (onboard regulator), so VBAT_SW cannot feed it | Measure first (section 6). Fallback: tap the module VBAT pad after its regulator, or add an external 5 V 2 A boost module (not on this board) |
| R2 | Back-pad hand wiring is fragile | Glue/Kapton strain relief; continuity-check J3 before power-up. Pogo pins are a v2 option |
| R3 | ~0.2 V series drop at 2 A means the modem browns out at low battery | Firmware treats < 3.6 V as low battery for LTE; bulk capacitors; option for a lower-Rds Extended PFET |
| R4 | TP4056 sees the system load while charging, so termination is unreliable when on | Charge with the rocker off for a full charge (documented) |
| R5 | When the XIAO USB is plugged in, the XIAO's own charger also drives VBAT_SW | Flash with the rocker ON (battery present); never flash with no battery and the rocker on |
| R6 | Unverified LCSC numbers or stock delay the order | Verify all lines in Task 1; pick in-stock equivalents |
| R7 | KiCad 10 scripting API changed (SWIG `pcbnew` may be deprecated or removed) | Check at Task 2 start. Fall back to S-expression generation plus Freerouting |
| R8 | JLC rotation and polarity errors (LEDs, tantalum, TQFN) | Review the JLC 3D preview part by part |
| R9 | MAX30102 module I2C pull-ups go to 1.8 V on some boards | Check per the order notes; cut the pull-up or keep the carrier 4.7 k DNP |
| R10 | Mic picks up speaker and buzzer (no AEC) | Place the mic on the far edge; firmware ducking only |

## 10. Open questions (only the user can answer)

1. KTRON board: answers to the six measurements in section 6, and its arrival date. Freeze layout without them (generic header), or wait?
2. Battery plug type and polarity (JST-PH 2.0 vs XH 2.5) on the Bonka 1000 mAh cell. Is the cell already protected?
3. Do you want DRV2605L and VL53L1X headers on the carrier? The firmware uses both, but they were not in your module list.
4. Do you accept hand-wiring of four Plus back pads (GPIO38, 11, 12, BAT+) to J3? The alternative is a firmware remap, which is impossible because all edge pins are used.
5. Chip-down ICS-43434 mic (Extended part, needs a port hole), or plug in your existing INMP441 module?
6. Should the call (modem voice) audio use the modem's analog MIC/SPK later? If so, reserve pins now.
7. Board count (5 PCBs, 2 or 5 assembled?), colour, and the shipping speed you can pay for this week.
