# Bindu watch PCB (chip-down): design spec and implementation plan

Status: plan only (14 Dec 2026). No KiCad, CAD or firmware changes exist yet.
Target: an all-in-one wrist watch. A 1.5" OLED sits on top, a compact 4-layer PCB is under it, a LiPo is under the PCB, and the case is 3D-printed with a 20/22 mm strap.
Accepted by the user: a 2–3 week timeline and RF risk.

Tools:
- KiCad 10.0.8: `C:\Users\Rayudu.Rambabu\AppData\Local\Programs\KiCad\10.0\bin\kicad-cli.exe` and `...\bin\python.exe`. `import pcbnew` works in this Python (checked: it reports 10.0.8). `kipy` (IPC API) is not installed.
- Fab: JLCPCB 4-layer, with SMT assembly on both sides.
- Case: OpenSCAD is not installed on this PC (checked). Task 4 needs the user's OK to install it.

Reused from `hardware/bindu-carrier/PLAN.md`:
- firmware pin analysis
- modem power reasoning (VBAT 3.4–4.2 V; a 5 V power path must never reach the modem)
- I2S format (Philips; mic on the left slot; amp gets L+R through SD_MODE 1 MΩ)
- 2.7 kHz buzzer
- DW01A/FS8205A cell protection
- JLC DRC and CPL notes

Facts verified this session from the A7672S Hardware Design V1.00 (KTRON link; text extracted, figures not readable) are marked **[DS]**. Everything else from memory is marked *unverified*.

---

## 1. Key design decisions

| # | Decision | Why |
|---|---|---|
| W1 | **MCU: ESP32-S3-WROOM-1-N16R8** (16 MB QIO flash, 8 MB octal PSRAM, PCB antenna), 18 × 25.5 × 3.1 mm. | The firmware needs both. `sdkconfig.defaults` sets `CONFIG_ESPTOOLPY_FLASHSIZE_16MB=y`, `CONFIG_SPIRAM=y` and `CONFIG_SPIRAM_MODE_OCT=y`. `partitions.csv` uses about 15.1 MB (2 × 4 MB OTA + 3 MB model + 4 MB storage). PSRAM holds the AI recording (32 kB/s × 15 s), the reply WAV (≤ 1 MB) and the ESP-SR wake word. The MINI-1 tops out at 8 MB flash with 2 MB quad PSRAM, so it fails both. The -1U (u.FL) would need a third external antenna. The N16R8 matches the XIAO S3 Plus memory exactly, so **no sdkconfig memory change** is needed. |
| W2 | **Modem: bare SIMCom A7672S, 24 × 24 × 2.4 mm LCC+LGA [DS].** The GNSS-capable variant is required. The firmware already supports `BINDU_GPS_SOURCE_MODEM` (AT+CGNSSPWR). | The datasheet lists GNSS as an "Option" for both -MANS (130 pads) and -FANS (124 pads) **[DS]**. Buy the GNSS variant, and draw the footprint for the exact variant bought (open question Q3). |
| W3 | **The A7672S is LTE Cat-1 only** (B1/3/5/8/34/38/39/40/41, no GSM) **[DS]**. Peak VBAT current is **1 A** [DS], not the 2 A GSM burst. The design is sized for **1.5 A** anyway. | The "2 A burst" in the brief is the 2G figure from the A7670C carrier. LTE TX lasts for whole 1 ms subframes, not 577 µs bursts, so capacitors alone cannot ride through it. The supply must deliver the current (W4). |
| W4 | **The modem gets its own buck-boost, TPS63802, fixed at 3.8 V**, enabled by an MCU GPIO. Bulk ≥ 200 µF at the modem pins, plus 33 pF/10 pF/100 nF/1 µF and a TVS **[DS]**. **No supercap.** | SIMCom recommends a supply with an MCU-controlled enable, and ≥ 200 µF bulk when the source can deliver 1 A continuously [DS]. A 400 mAh cell (IR ≈ 150–250 mΩ) sags 0.2–0.3 V at a 1.3 A step. Fed straight from the cell, the modem would drop below 3.4 V from about 3.65 V cell voltage. The buck-boost holds 3.8 V down to a cell voltage near 2.5 V, so the whole capacity is usable. The datasheet requires VBAT < 100 mV for ≥ 1 s before a restart [DS]; the regulator's EN provides that. |
| W5 | **3V3 rail: a second TPS63802 (3.3 V).** Its EN comes from a **soft power latch** (power button OR PWR_HOLD GPIO OR VBUS). | It covers ESP32 Wi-Fi peaks (~0.5 A) with an efficient full-range supply and about 11 µA Iq. Using the same part twice keeps the BOM short. The latch gives a real "off" state of about 10 µA total. |
| W6 | **Charger: MCP73831 (SOT-23-5) at 200 mA (0.5 C)**, with a load-sharing power path (Schottky from VBUS, AO3401A from the battery) feeding **VSYS**. Every regulator, the amp and the haptic driver run from VSYS. **The modem never sees VBUS** (W4 regulates it to 3.8 V). | Simple, and the part assembles at JLC. The system load does not confuse charge termination. Carrier rule D4 holds: no rail above 4.2 V reaches the modem. |
| W7 | **Cell protection on board: DW01A + FS8205A** (as on the carrier), plus a keyed JST-SH 1.0 mm battery connector. The reverse-polarity FETs from the carrier are dropped. | The pouch cell has its own PCM, but the A7670C was lost to a reversed battery, so keep a second protection layer. A keyed connector replaces the reverse-polarity FETs, saving space and about 60 mV. |
| W8 | **4-layer, 1.0 mm FR4 (JLC 4-layer impedance-controlled stackup, 7628 prepreg on L1–L2)**. The CPWG is computed against L2. JLC04161H-7628 (1.6 mm) is the fallback with the same L1–L2 prepreg. | Four layers are needed for a solid GND reference under the 50 Ω feeds, LGA fan-out of the 130-pad modem and the WROOM, and dense two-sided placement on about 1800 mm². Two layers cannot hold a 50 Ω CPWG of sane width or a solid RF ground. 1.0 mm saves 0.6 mm of watch thickness versus 1.6 mm. **Check in the JLC impedance calculator** that the 1.0 mm stackup uses the same 0.2104 mm 7628 L1–L2 prepreg. If it does not, re-compute the CPWG or use 1.6 mm. |
| W9 | Antennas: **LTE and GNSS both on u.FL to adhesive FPC antennas** on the case inner walls. Each feed has a 50 Ω CPWG ≤ 20 mm [DS], a pi-match (0 Ω / DNP / DNP), and a ≤ 0.2 pF TVS [DS]. Wi-Fi/BLE uses the WROOM PCB antenna at the board end, which sits outside the OLED. | FPC antennas can be swapped and tuned without a respin. A chip antenna on a 40 × 45 mm ground plane cannot reach B5/B8 (850/900 MHz) and would need VNA tuning, which the user does not have. GNSS is passive: the active-antenna bias path (VDD_AUX through an inductor) is placed **DNP** [DS: disconnect the bias for passive antennas]. |
| W10 | **The MAX30102 sits on a small sensor pod PCB** (12 × 10 mm, 0.6 mm thick) on the case back, linked to the main board by a **6-pin 0.5 mm FFC** with a ZIF connector at each end. | The stack "PCB, then battery under it" puts 4–5 mm of battery between the PCB bottom and the skin. A PPG sensor must sit against the window (≤ 1 mm). This is the only way to keep both user decisions. Alternative B (OLED, battery, PCB, skin) puts the sensor directly on the PCB bottom: see Q1. |
| W11 | IMU: **MPU-6050 chip-down** (QFN-24 4 × 4). The fallback is the MPU-6500 (WHO_AM_I 0x70, which the firmware already accepts). | No firmware change. The MPU-6050 is NRND but stocked at LCSC. The MPU-6500 needs one register write: ACCEL_CONFIG2 0x1D, accel DLPF. |
| W12 | Haptics: **DRV2605L + 8 mm coin ERM** (0827). | `drv2605.c` hard-codes ERM library 1 and N_ERM_LRA = 0. An LRA (0832) is crisper but needs a firmware change: library 6, the LRA bit and auto-calibration. Optional, see Q6. |
| W13 | Buzzer: **kept**, as a small SMD magnetic transducer resonant near 2.7 kHz, driven by a low-side 2N7002. The footprint can be left DNP. | The SOS alarm should not depend on the I2S/amp path. `feedback.c` uses 2.7 kHz LEDC. If the chosen part resonates at 4 kHz, change `BUZZER_TONE_HZ`. |
| W14 | Strap sensor: **omnipolar low-power Hall switch** (DRV5032-class, active-low) on GPIO4, with a magnet in the strap keeper. Reed pads are a DNP alternative. | Glass reeds crack in a wrist case. The output polarity matches `strap.c` (LOW = closed). Whether to keep the strap sensor at all is Q7. |
| W15 | Display: **bare 1.5" 128 × 128 SSD1327 panel, 25-pin FPC, 4-wire SPI** (BS1/BS2 strapped). VCC 15 V comes from a **TPS61040 boost** with an EN GPIO; VCI = 3V3. | Reference: DM-OLED15-635 datasheet. Panel pins: 1 VSS, 2 VCC, 3 VCOMH, 4 GPIO, 5 VCI, 6 VDD, 7 BS1, 8 BS2, 9 VSS, 10 IREF, 11 CS#, 12 RES#, 13 D/C#, 14 WR#, 15 RD#, 16–23 D0–D7, 24 VCC, 25 VSS. Voled = 14.25–15.5 V, active area 26.86 × 26.86 mm. The reference boost is TPS61040 + 6.8 µH + diode, with FB 2.3 M / 205 k (about 15.1 V). SPI moves an 8 kB 4-bpp frame in about 3 ms at 20 MHz; I2C at 400 kHz takes about 200 ms. **The FPC pitch and pin order must be checked on the panel bought** (0.7 mm solder tail and 0.5 mm ZIF both exist). |
| W16 | Mic: I2S MEMS **ICS-43434** (KiCad has the footprint), MSM261S4030H0 as alternate, **bottom port through a 0.8 mm PCB hole**, sealed by a gasket to a bezel hole. | Same I2S format as the INMP441 (`audio.c` reads the left slot, L/R = GND). |
| W17 | Speaker: **1511 (15 × 11 × 3 mm) 8 Ω 0.7–1 W** box speaker in the strip beside the battery, firing through a side-wall grille. MAX98357A gain is **6 dB** (GAIN to VDD), and **SD_MODE is driven by a GPIO through 1 MΩ** so the amp shuts down when idle. | The amp idles at about 2.4 mA, roughly 58 mAh/day, so it must be switched off. 1 MΩ from 3.3 V against the internal 100 kΩ gives about 0.3 V, which is the (L+R)/2 mode the firmware expects. |
| W18 | USB-C (16-pin, USB 2.0) goes **directly to the ESP32-S3 native USB** (GPIO19/20). It handles flashing and console (`CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG=y`, unchanged) and charging. CC pins get 5.1 k each; USBLC6-2SC6 provides ESD protection. | No USB-UART bridge is needed. The modem USB lines go to **test pads only** (VBUS/DP/DM/USB_BOOT), for modem firmware updates [DS: reserve them]. |
| W19 | Modem UART uses a **TXS0104E** (1.8 V ↔ 3.3 V) for TXD, RXD, DTR and RI. **OE = VDD_EXT**, so the translator is high-Z while the modem is off. PWRKEY is driven by a 2N7002 from a GPIO. STATUS, NETLIGHT, RESET and DBG_TXD go to test pads. | The modem UART is 1.8 V [DS]. DTR is needed for sleep: AT+CSCLK=1 with DTR high gives about 2 mA instead of 17 mA idle [DS]. RI wakes the ESP on an incoming call or SMS [DS]. Turning off takes PWRKEY low for ≥ 2.5 s [DS], so a 100–500 ms "on" pulse can never turn the modem off, and STATUS is not needed. |
| W20 | GNSS uses SIMCom "solution 1" [DS]: 1V8_GNSS from VDD_EXT (trace ≥ 0.3 mm, short), GNSS_PWRCTL from MK_IN_3 (pin 20) through 10 k, GNSS_TXD/RXD to UART3_RXD/TXD (pins 49/50) through 1 k series resistors, GNSS_VBKP from 3V3 through 1 k + 1 µF. | All inside the modem, with no ESP pins. VBKP kept on 3V3 gives hot start after modem power cycles. |
| W21 | Board: **40 × 45 mm, 1.0 mm thick, R3 corners, components on both sides.** | Justified in section 6: the modem (576 mm²), the WROOM (459 mm²) and the SIM holder (about 175 mm²) take 67 % of one side. That only fits with two-sided placement and the 9 mm "chin" that keeps the WROOM antenna clear of the OLED. |

---

## 2. Block diagram

```
USB-C ──VBUS──┬─► USBLC6 ─► ESP32-S3 USB D+/D- (GPIO19/20)          (flash, console)
              ├─► MCP73831 (200 mA) ─► BAT+ ─┐
              ├─► SS Schottky ────────────────┤
              └─► (diode-OR) ─► EN latch      │
                                              │
LiPo 1S 400 mAh ─JST-SH─► DW01A/FS8205A ─► VBAT ─► AO3401A (load share) ─► VSYS (3.0–4.9 V)
          │                                                     │
          └─ 1M/1M ─► GPIO10 (VBAT_ADC)                         │
   ┌──────────────────┬────────────────────┬────────────────────┼────────────────────┬──────────────┐
   ▼                  ▼                    ▼                    ▼                    ▼              ▼
TPS63802 #1        TPS63802 #2          TPS61040            MAX98357A           DRV2605L      Buzzer drv
3V3 (EN = latch)   3V8 (EN = GPIO41)    15 V (EN = GPIO18)  (SD = GPIO21)       ─► ERM 0827   (GPIO1)
   │                  │                    │                  ─► 1511 speaker
   │                  ▼                    ▼
   │              A7672S ── RF_ANT ─CPWG─pi─u.FL─► LTE FPC antenna
   │               │  └── GNSS_ANT ─CPWG─pi─u.FL─► GNSS FPC antenna
   │               │  └── USIM1 ─► nano-SIM holder (ESD, 22 Ω, 220 nF)
   │               │  └── VDD_EXT 1.8 V ─► 1V8_GNSS, TXS0104E A-side/OE
   │               └── UART/DTR/RI ⇄ TXS0104E ⇄ GPIO43/44/47/48 ; PWRKEY ◄ 2N7002 ◄ GPIO42
   ▼
ESP32-S3-WROOM-1-N16R8 ── I2C ─► SSD1306 0.96" OLED module (J6, 0x3C, §13)
   ├── I2C (5/6, 4.7 k) ─► MPU-6050, DRV2605L, VL53L1X, ─FFC─► MAX30102 pod (1V8 LDO on main)
   ├── I2S (7/8/9/38) ─► ICS-43434 mic, MAX98357A
   ├── buttons SOS 2, CALL 11, CANCEL 13, PWR 40 (via 2N7002) ; PWR_HOLD 39
   └── Hall strap 4 ; IMU INT 12
```

---

## 3. GPIO / net table (ESP32-S3-WROOM-1-N16R8)

Pins that are not usable on the N16R8:
- GPIO26–32: flash and PSRAM, not broken out.
- GPIO33–37: octal PSRAM. GPIO35/36/37 appear on module pads but **must stay NC**.
- GPIO19/20: USB.

Strapping pins **left alone**:
- GPIO0: BOOT. It gets a test pad plus a 10 k pull-up, and is not a user button.
- GPIO3: JTAG select.
- GPIO45: VDD_SPI select. It must be low at boot; keep it NC.
- GPIO46: boot mode / ROM log. Keep it NC.

Of the remaining 25 usable GPIOs, 16 are assigned, 1 is a test pad and 8 are spare (GPIO14–18 freed by §13). **15 of the existing firmware defaults are kept unchanged.**

| GPIO | Net | Function / circuit | Firmware symbol | Change? |
|---:|---|---|---|---|
| 1 | BUZZER | 100 Ω to 2N7002 gate (100 k pull-down), buzzer to VSYS, 1N4148W flyback | `BINDU_PIN_BUZZER` | keep 1 |
| 2 | BTN_SOS | Side tact switch to GND, 10 k to 3V3, 100 nF + 1 k RC | `BINDU_PIN_SOS` | keep 2 |
| 4 | STRAP_HALL | Hall switch output (active low), internal pull-up. Reed pads DNP | `BINDU_STRAP_GPIO` | keep 4 |
| 5 | I2C_SDA | 4.7 k to 3V3 (fitted). MPU 0x68, DRV 0x5A, ToF 0x29, MAX30102 0x57, **OLED module 0x3C via J6.4** (§13) | `BINDU_PIN_I2C_SDA` | keep 5 |
| 6 | I2C_SCL | same; OLED module via J6.3 | `BINDU_PIN_I2C_SCL` | keep 6 |
| 7 | I2S_BCLK | Mic SCK and amp BCLK | `BINDU_PIN_I2S_BCLK` | keep 7 |
| 8 | I2S_WS | Mic WS and amp LRCLK | `BINDU_PIN_I2S_WS` | keep 8 |
| 9 | I2S_MIC_SD | ICS-43434 SD (L/R = GND) | `BINDU_PIN_I2S_MIC_DIN` | keep 9 |
| 10 | VBAT_ADC | 1 M / 1 M from VBAT, 100 nF to GND (ADC1_CH9) | `BINDU_PIN_BATTERY_ADC`, divider 2000 | keep 10 / 2000 |
| 11 | BTN_CALL | Side tact switch to GND, 10 k pull-up (hold-to-talk, double-tap call, press to accept) | `BINDU_PIN_CALL_BUTTON` | keep 11 |
| 12 | IMU_INT | MPU-6050 INT (motion wake) | `BINDU_PIN_MPU_INT` | keep 12 |
| 13 | BTN_CANCEL | Side tact switch to GND, 10 k pull-up | `BINDU_PIN_CANCEL` | **3 → 13** (moved off the strapping pin) |
| 14–18 | – | **Spare, unconnected** (§13: were OLED SPI SCLK/MOSI/DC/RES + boost EN; the display moved to the I2C bus) | remove `BINDU_PIN_OLED_*` | **freed** |
| 21 | AMP_SD | 1 M to MAX98357A SD_MODE (low = shutdown, about 0.3 V = (L+R)/2) | new `BINDU_PIN_AMP_SD` | **new** |
| 38 | I2S_AMP_DIN | MAX98357A DIN | `BINDU_PIN_I2S_AMP_DOUT` | keep 38 |
| 39 | PWR_HOLD | Through a Schottky into the 3V3 regulator EN. Firmware drives it high first thing at boot | new `BINDU_PIN_PWR_HOLD` | **new** |
| 40 | PWR_BTN_N | 2N7002 inverter on the power-button node (pressed = LOW), internal pull-up | new `BINDU_PIN_PWR_BTN` | **new** |
| 41 | MODEM_EN | TPS63802 #2 EN (100 k pull-down). Modem VBAT on/off | new `BINDU_LTE_EN_GPIO` | **new** |
| 42 | MODEM_PWRKEY | 2N7002 gate (100 k pull-down); drain to PWRKEY. High = key pressed | new `BINDU_LTE_PWRKEY_GPIO` | **new** |
| 43 | LTE_TX | TXS0104E B1, A1 to modem RXD (pin 10). The ROM log at reset is harmless and translator-gated | `BINDU_LTE_TX_GPIO` | keep 43 |
| 44 | LTE_RX | TXS0104E B2, from modem TXD (pin 9) | `BINDU_LTE_RX_GPIO` | keep 44 |
| 47 | MODEM_DTR | TXS0104E B3, A3 to DTR (pin 3): sleep control | new `BINDU_LTE_DTR_GPIO` | **new** |
| 48 | MODEM_RI | TXS0104E B4, from RI (pin 4): wake on call/SMS | new `BINDU_LTE_RI_GPIO` | **new** |
| 0 | BOOT | 10 k pull-up, test pad (short to GND while plugging USB = download mode) | – | – |
| 3, 45, 46 | – | NC (strapping) | – | – |
| 19 / 20 | USB_DN / USB_DP | USB-C via USBLC6, 90 Ω differential | – | – |
| EN | ESP_EN | 10 k pull-up + 1 µF (RC reset), test pad | – | – |
| spare | – | GPIO14–18 (§13). GPIO3 can be used after Kconfig review if needed; GPIO39–42 lose external JTAG (USB-JTAG remains) | – | – |

Tied off, with no GPIO:
- DRV2605L: EN to 3V3, IN/TRIG to GND.
- VL53L1X: XSHUT to 3V3 through 10 k; GPIO1 goes to a test pad.
- MAX30102: INT goes to a test pad on the pod (the firmware polls the FIFO).
- OLED: 0.96" SSD1306 I2C module on J6 (§13): J6.1 3V3, J6.2 GND, J6.3 I2C_SCL, J6.4 I2C_SDA; 10 µF (C34) + 100 nF (C35) at J6.
- Charger STAT drives the red LED only.

Modem pins used **[DS pin numbers, -MANS table]**:

| Pin | Name | Net |
|---|---|---|
| 55, 56, 57 | VBAT | VBAT_MODEM (3.8 V) |
| 1 | PWRKEY | 50 k internal pull-up to VBAT; driven by a 2N7002. **No capacitor > 10 pF** |
| 16 | RESET | Test pad only |
| 15 | VDD_EXT | 1.8 V, 50 mA: TXS VCCA/OE, 1V8_GNSS |
| 9 / 10 / 3 / 4 | TXD / RXD / DTR / RI | Through the TXS0104E |
| 30–34 | USIM1_VDD, DATA, CLK, RST, DET | SIM holder |
| 60 | RF_ANT | LTE feed |
| 90 | GNSS_ANT | GNSS feed |
| 93 | BT_ANT | NC |
| 97 / 98 / 95 / 96 / 116 | 1V8_GNSS / GNSS_PWRCTL / GNSS_TXD / GNSS_RXD / GNSS_VBKP | GNSS solution 1 (W20) |
| 49 / 50 | UART3_RXD / UART3_TXD | GNSS link |
| 20 | MK_IN_3 | GNSS_PWRCTL via 10 k |
| 24 / 27 / 28 / 6 | VBUS / USB_DP / USB_DM / USB_BOOT | Test pads |
| 22 / 23 | DEBUG_RXD / DEBUG_TXD | Test pads |
| 52 / 66 | NETLIGHT / STATUS | Test pads |
| 40–43 | EAR_P/N, MIC_P/N | NC. Pads are reserved: Q8 |
| all GND pads | GND | GND |
| 99 | VDD_AUX (3.0 V) | Only feeds the DNP GNSS bias inductor |

---

## 4. Power tree, budget and battery life

```
VBUS 5 V ─┬─ MCP73831 (RPROG 5.1 k ≈ 200 mA) ─► BAT+ (pack, via DW01A/FS8205A on BAT−)
          └─ B5819W ─► VSYS ◄─ AO3401A (gate = VBUS, 100 k to GND) ◄─ BAT+
VSYS ─► TPS63802 #1 → 3V3 (2 A)   : ESP32 (0.5 A pk), I2C sensors, mic, TXS B, OLED VCI, VLED of MAX30102
     │                  └─ XC6206 1.8 V → MAX30102 VDD (pod)
     ├► TPS63802 #2 → 3V8 (EN GPIO41): A7672S VBAT (1 A pk) ; 2×100 µF polymer + 22 µF + 1 µF/100 n/33 p/10 p + TVS
     ├► TPS61040 → 15 V (EN GPIO18): OLED VCC (≈ 10–25 mA from 15 V when lit)
     ├► MAX98357A (SD GPIO21) ; DRV2605L ; buzzer
VBAT ─ 1 M/1 M ─► GPIO10
EN(3V3) = Schottky-OR { power button (VSYS), PWR_HOLD (GPIO39), VBUS (via 100 k) } with 1 M to GND
```

**Power-on:** hold PWR for about 1 s. The ESP boots, sets PWR_HOLD high, then the button can be released.
**Power-off:** hold PWR for 3 s (firmware). The firmware sends AT+CPOF, waits for VDD_EXT/URC, drops MODEM_EN, then drops PWR_HOLD.
**Plugging in USB** always powers the 3V3 rail, so flashing works even after a soft-off.
**Off current:** about 10 µA (2 × TPS63802 shutdown, DW01A about 3 µA, divider about 2 µA, charger leakage).

Check these regulator details in the datasheets (*unverified*):
- TPS63802 output current at VIN = 3.0 V, VOUT = 3.8 V (≥ 1.5 A expected).
- TPS63802 maximum output capacitance at start-up (the modem needs ≥ 200 µF).
- TPS63802 EN abs-max.
- Whether TPS63802 has active output discharge (SIMCom wants VBAT to fall within 50 ms [DS]). If it does not, add a 2N7002 + 100 Ω bleeder driven by an inverted MODEM_EN.

### Peak current (cell side, worst realistic overlap = live call over LTE)

| Load | Rail current | Cell current at 3.4 V, η ≈ 90 % |
|---|---:|---:|
| A7672S LTE TX 23 dBm (B3/B5/B8 ≈ 0.6–0.65 A typical [DS], 1 A peak [DS]) | 1.0 A at 3.8 V | 1.24 A |
| ESP32-S3 Wi-Fi/CPU | 0.35 A at 3.3 V | 0.38 A |
| MAX98357A at speech level, 8 Ω | 0.2 A at VSYS | 0.2 A |
| DRV2605L + ERM | 0.08 A | 0.08 A |
| OLED (15 V boost) + sensors | 0.06 A | 0.06 A |
| **Total peak** | | **≈ 2.0 A** (5 C for 400 mAh) |

Cell requirements:
- A **high-rate pouch**: ≥ 3 C continuous / 5 C pulse, IR ≤ 120 mΩ, PCM over-current ≥ 3 A.
- Generic 1 C cells (most "402535" listings) will sag and trip.
- Battery capacitance: 2 × 22 µF + 100 µF at the TPS63802 inputs.
- FS8205A + DW01A trip at about 3 A after about 10 ms (carrier analysis), so the 2 A peaks pass.
- Firmware rule: refuse LTE TX below 3.45 V (cell, from the ADC). Use AT+CPMVT on the modem side as well.
- Size note: 402535 cells are usually **300–350 mAh**. For about 400 mAh use **502535** (5 mm thick, +1 mm watch thickness) or 452535. Q2.

### Average current and battery life (estimates, not measured)

| Mode | ESP32 | Modem | IMU | OLED | Sensors/other | **Total** | **Life (400 mAh × 0.85)** |
|---|---:|---:|---:|---:|---:|---:|---:|
| A. LTE, light sleep + 100 Hz IMU poll, modem sleep via DTR, heartbeat 300 s, display 5 % on | 8 mA | 2 + 2 (heartbeats) mA | 3.9 mA | 1 mA | 0.8 mA | **≈ 18 mA** | **≈ 19 h** |
| B. Same, heartbeat 60 s (current default) | 8 | 2 + 9 | 3.9 | 1 | 0.8 | ≈ 25 mA | ≈ 14 h |
| C. Current firmware default (no light sleep, `BINDU_LIGHT_SLEEP_ENABLE=n`), LTE idle 17 mA | 35 | 17 + 9 | 3.9 | 1 | 0.8 | ≈ 67 mA | **≈ 5 h** |
| D. Wi-Fi uplink, modem off, light sleep | 22 | 0 | 3.9 | 1 | 0.8 | ≈ 28 mA | ≈ 12 h |
| Live call over LTE | | | | | | ≈ 1.1 A avg | ≈ 18 min |

Conclusion: a full day needs light sleep, DTR-based modem sleep and a ≥ 300 s heartbeat. These are firmware tasks; the hardware supports all three. Model C is what the current firmware would do.

Trace widths:
- VSYS to the TPS63802s and 3V8 to the modem pins: ≥ 1.0 mm on L1 plus a pour on L3 (the datasheet asks for ≥ 2 mm VBAT routing [DS]; meet it with the L3 pour).
- 1V8_GNSS: ≥ 0.3 mm [DS].
- Signals: 0.127 mm.

---

## 5. Stackup and RF design rules

**Stackup:** JLC 4-layer, 1.0 mm (confirm the code in the JLC calculator; fallback JLC04161H-7628, 1.6 mm). 1 oz outer, 0.5 oz inner, ENIG (flat pads for the LGA and WROOM), black or green mask.

| Layer | Use |
|---|---|
| L1 (top) | Modem, WROOM, OLED connector, RF CPWG, fan-out |
| Prepreg 7628 ≈ 0.21 mm, εr ≈ 4.4 | – |
| L2 | **Solid GND, no splits** (allowed exception: the WROOM antenna keep-out) |
| Core | – |
| L3 | VSYS / 3V8 / 3V3 pours + slow signals |
| Prepreg 7628 | – |
| L4 (bottom) | Power ICs, audio, IMU, SIM, buttons + GND pour |

**50 Ω CPWG (L1 over L2):** start at **W ≈ 0.33 mm, gap ≈ 0.20 mm** to the coplanar ground (JLC calculator: coplanar single-ended, H = 0.2104, εr 4.4, T = 35 µm). Use the JLC calculator value as authoritative and write it into the netclass `RF50`.

RF rules:
1. RF_ANT and GNSS_ANT traces are ≤ 20 mm from module pad to u.FL [DS], with no layer changes, no vias, and only 45° or curved bends.
2. Each feed: module pad → series 0 Ω (0402) → shunt DNP (0402) → TVS ≤ 0.2 pF (0201/0402, e.g. PESD0402 class [DS]) → series DNP or 0 Ω → u.FL. This gives a pi network: series R1 = 0 Ω, shunts C1/C2 DNP [DS figure 37]. Pads sit inline on the trace; cut the L2 GND under the 0402 pads only if the calculator says the pad width deviates more than 20 % (usually not needed at 0.33 mm).
3. Via fence: GND vias (0.3/0.5) every **1.5 mm** on both sides of each CPWG, ≤ 0.5 mm from the gap edge. Stitch L1/L4 GND pours to L2 every 3 mm across the board, and at 1 mm pitch along the board edge near the modem.
4. GNSS bias: footprint for a 47 nH inductor from VDD_AUX (pin 99), plus a 100 pF series DC-block [DS]. **The inductor is DNP**, because the antenna is passive.
5. Keep-outs:
   - **WROOM antenna**: per the Espressif guideline, no copper on any layer under the antenna area, and ≥ 15 mm clear in front if possible. Place it at the board "chin" edge; the module antenna is flush with or overhangs the edge by 0–1 mm.
   - **LTE and GNSS u.FL**: no copper on L1 within 0.5 mm of the center pin except the trace.
   - The OLED panel (metal cathode) must not cover the WROOM antenna.
6. Separation: the SIM holder sits ≥ 10 mm from RF_ANT/u.FL [DS: away from the main antenna]. SIM lines are short; USIM_CLK is guarded with GND; there is a 22 Ω series on DATA/CLK/RST, 220 nF on USIM_VDD at the holder, and single-line ESD ≤ 33 pF [DS].
7. Coexistence: LTE B40 (2300–2400 MHz) and B41 sit next to 2.4 GHz Wi-Fi/BLE. Put the LTE FPC antenna on the wall **opposite** the WROOM chin. Firmware already disables BT in LTE builds.
8. Board-level ground: the modem GND pads go to L2 with ≥ 2 vias per GND pad group, and the thermal centre pads get a via array (tented).
9. LGA fan-out: try first with standard JLC 4-layer free-tier rules (0.3/0.45 mm vias, 0.127/0.127 mm tracks). If the modem's inner ring needs it, drop to 0.25/0.4 mm vias and 0.1/0.1 mm tracks (check JLC pricing; avoid via-in-pad unless JLC's POFV option is accepted).

**JLC DRC set** (`bindu-watch.kicad_dru` plus board setup):

| Rule | Value |
|---|---|
| Track / space | 0.127 / 0.127 mm (0.1 / 0.1 allowed only in the modem fan-out area, as a rule area) |
| Via | 0.3 mm drill / 0.45 mm pad (min 0.25 / 0.4) |
| Annular ring | ≥ 0.13 mm |
| Hole-to-hole | ≥ 0.5 mm |
| Copper-to-edge | ≥ 0.3 mm |
| Silk text | ≥ 0.8 mm high / 0.15 mm line |
| Mask expansion | 0.05 mm; min web 0.1 mm (ENIG) |
| Netclasses | `RF50` (calculator width, gap 0.20), `PWR` (≥ 0.6 mm), `USB` (90 Ω differential, computed by the calculator for L1/L2), `Default` |

---

## 6. Board outline and whole-watch stack

**Board:** 40.0 (3–9 o'clock) × 45.0 (12–6 o'clock) mm, R3 corners, 1.0 mm thick.
- Two NPTH Ø1.7 mm fixing holes on the 12/6 centre line, for M1.6 or self-tappers into case bosses.
- Two 0.8 mm acoustic holes (mic and spare).
- A 9 mm "chin" strip at the 6 o'clock end holds the WROOM antenna, which is not under the OLED.

Why not smaller: A7672S 24 × 24 + WROOM 18 × 25.5 side by side need 43 mm of width with 1 mm keep-outs. Stacked end to end they need 50 mm. The chosen arrangement is the modem at 12 o'clock, the WROOM rotated with its antenna at the 6 o'clock chin, and both on top. 40 × 45 is the minimum that fits:
- both modules on L1
- the OLED connector
- side buttons
- USB-C
- the nano-SIM holder (bottom side)
- the u.FLs

Any shrink below 40 × 45 needs the WROOM-1U plus a third antenna, or a 6-layer board.

### Placement

| Side | Parts |
|---|---|
| **Top (L1, under the OLED except the chin)** | A7672S (12 o'clock half), its 3V8 bulk caps and TVS beside the VBAT pins, LTE u.FL + pi pads (3 o'clock edge), GNSS u.FL + pi pads (12 o'clock edge). WROOM-1 (6 o'clock half, antenna in the chin, keep-out on all layers). OLED FPC pads/connector at the 6 o'clock edge of the panel. VL53L1X in the chin looking up through a bezel window (Q5). Charge LED in the chin. TXS0104E between modem and WROOM. |
| **Bottom (L4)** | Under the battery footprint (25 × 35 or 25 × 35 + margin): only parts ≤ 0.8 mm (0402/0603 passives, QFN/SOT), covered by 0.1 mm Kapton. Outside the battery, in the strip beside it: nano-SIM holder at the 9 o'clock edge (slot through the case wall), USB-C mid-mount at the 9 o'clock edge, MCP73831 + DW01A/FS8205A + JST-SH next to the battery lead, both TPS63802 + inductors, TPS61040 + inductor, MAX98357A + speaker pads, ICS-43434 (port hole), DRV2605L + ERM pads, MPU-6050 (near the board centroid, axes on silk), Hall sensor near the 6 o'clock lug, sensor-pod FFC ZIF, buzzer. |
| **Edges** | 3 o'clock: SOS (centre, larger cap with a raised guard ring), CALL (below SOS), PWR (above SOS, recessed). 9 o'clock: CANCEL (top), USB-C (centre), nano-SIM (bottom). Side-actuated SMD tact switches flush with the board edge. |

### Whole-watch stack (thickness estimate)

| Layer (bottom = skin) | mm |
|---|---:|
| Case back floor (PETG/PLA 1.2; sensor window area 0.6 mm clear acrylic insert) | 1.2 |
| Battery 402535 (4.0) + 0.3 foam tape (502535: +1.0) | 4.3 |
| Kapton on PCB bottom (bottom parts outside the battery are ≤ 1.5 mm SIM/USB, in the strip) | 0.1 |
| PCB | 1.0 |
| Tallest top part under the OLED (WROOM 3.1; A7672S 2.4) | 3.1 |
| Air/foam gap | 0.3 |
| OLED panel (verify; typical 1.4–2.0) | 1.6 |
| Bezel lip / 0.8 mm acrylic lens | 1.0 |
| **Total** | **≈ 12.6 mm** (13.6 with a 502535) |

Outer footprint: 40 + 2 × 2.0 wall = **44 × 49 mm** body, plus lugs, so about 44 × 60 mm with 20 mm lugs. The speaker (1511, 3 mm) and the sensor pod (12 × 10 × 1.7 mm with the MAX30102) sit in the 15 × 45 mm strip beside the battery, in the same 4.3 mm layer. The pod rests on the floor with the sensor in the window.

---

## 7. BOM (JLCPCB assembly unless marked HAND)

Every LCSC number must be verified in the JLC parts search before ordering. "Confident" means a commonly used number recalled from memory. "Unverified" means search by MPN and pick an in-stock equivalent.

| Ref | Part | Package | LCSC | Confidence | Qty |
|---|---|---|---|---|---:|
| U1 | ESP32-S3-WROOM-1-N16R8 | module 18 × 25.5 | C2913202 | Fairly confident | 1 |
| U2 | SIMCom A7672S (GNSS variant, -MANS or as bought) | LCC+LGA 24 × 24 | search "A7672S"; else JLC global sourcing or consign | **Unverified, sourcing risk** | 1 |
| U3, U4 | TPS63802DLAR buck-boost (3V3, 3V8) | VSON-10 3 × 2 | search | Unverified | 2 |
| L1, L2 | 0.47 µH, Isat ≥ 4 A, 2520/3015 (per TPS63802 datasheet) | SMD | search | Unverified | 2 |
| U5 | MCP73831T-2ACI/OT charger | SOT-23-5 | C424093 | Fairly confident | 1 |
| U6 | DW01A | SOT-23-6 | C14213 | Confident | 1 |
| Q1 | FS8205A | TSSOP-8 | C32254 | Confident | 1 |
| Q2 | AO3401A (load share) | SOT-23 | C15127 | Confident | 1 |
| D1 | B5819W Schottky (VBUS to VSYS) | SOD-123 | C8598 | Fairly confident | 1 |
| D2, D3 | BAT54C dual Schottky (EN OR) | SOT-23 | search | Unverified | 2 |
| U8 | XC6206P182MR 1.8 V LDO (MAX30102) | SOT-23 | search | Unverified | 1 |
| U9 | MAX98357AETE+T | TQFN-16 3 × 3 | C910544 | Unverified (carrier) | 1 |
| U10 | ICS-43434 (alt MSM261S4030H0) I2S mic | LGA 3.5 × 2.65 | search | Unverified | 1 |
| U11 | DRV2605LDGSR | VSSOP-10 | search | Unverified | 1 |
| U12 | MPU-6050 (alt MPU-6500) | QFN-24 4 × 4 | C24112 | Fairly confident | 1 |
| U13 | VL53L1CXV0FY/1 | LGA-12 4.9 × 2.5 | search | Unverified | 1 |
| U14 | TXS0104EPWR (or RGYR) | TSSOP-14 | search | Unverified | 1 |
| U15 | DRV5032 class Hall switch, active-low, low power | SOT-23 / X2SON | search | Unverified | 1 |
| U16 | USBLC6-2SC6 | SOT-23-6 | C7519 | Confident | 1 |
| U17 | MAX30102EFD+T (on the **sensor pod**, separate PCB or breakaway tab) | OESIP-14 | search | Unverified | 1 |
| Q3–Q6 | 2N7002 (buzzer, PWRKEY, PWR_BTN inverter, spare) | SOT-23 | C8545 | Confident | 4 |
| J1 | USB-C 16P mid-mount/low-profile (TYPE-C-31-M-12 class) | SMD | C165948 or mid-mount equivalent | Fairly confident (check height) | 1 |
| J2 | Nano-SIM push-pull 6P holder (KiCad has GCT SIM8060 / CUI NSIM-2-C footprints) | SMD | search "nano SIM" | Unverified | 1 |
| J3, J4 | u.FL / IPEX-1 receptacle | SMD | search "U.FL-R-SMT" / "IPEX" | Unverified | 2 |
| J5 | Battery JST-SH 2P 1.0 mm right-angle | SMD | search "SM02B-SRSS-TB" | Unverified | 1 |
| J6 | OLED module cable: JST-SH 4P 1.0 mm right-angle SM04B-SRSS-TB(LF)(SN) (§13); C34 10 µF 0603 + C35 100 nF 0402 on 3V3 | SMD | C160404 | Unverified (check JLC parts search) | 1 |
| J7, J8 | 6P 0.5 mm FPC ZIF (main + pod) | SMD | search | Unverified | 2 |
| SW1–SW4 | Side-push SMD tact (SOS, CALL, PWR, CANCEL) | ~3.5 × 2.9 | search | Unverified | 4 |
| BZ1 | Magnetic buzzer ~2.7 kHz, ≤ 5 × 5 mm (DNP option) | SMD | search | Unverified | 1 |
| D4 | TVS on 3V8 (WS4.5DPHXM / ESD56301D05 [DS list]) | DFN1610 | search | Unverified | 1 |
| D5, D6 | RF TVS ≤ 0.2 pF | 0402 | search | Unverified | 2 |
| D7–D9 | SIM ESD (single-line ≤ 33 pF) | 0201/0402 | search | Unverified | 3 |
| D10 | 1N4148W | SOD-123 | C81598 | Confident | 1 |
| LED1, LED2 | Red CHG / green (debug) | 0603 | C2286 / C72043 | Confident | 2 |
| C (bulk) | 100 µF 6.3 V polymer tantalum, ≤ 1.2 mm height (3528-12) on 3V8 | 3528 | search | Unverified | 2 |
| C | 22 µF 6.3 V X5R 0603 (TPS in/out, modem) | 0603 | search | Unverified | ~8 |
| C | 10 µF 0603 / 4.7 µF 25 V 0805 (15 V out) / 1 µF 0402 / 100 nF 0402 / 33 pF / 10 pF / 220 nF | – | C19702 / search / C52923 / C1525 / search | Mostly confident | ~45 |
| R | 0402: 10 k C25744, 100 k C25741, 1 M C26083, 5.1 k C25905, 4.7 k C25900, 0 Ω C17168, 22 Ω, 1 k, 2.2 M/200 k (FB), IREF (panel datasheet) | 0402 | as listed | Mostly confident | ~50 |
| HAND | LiPo 1S high-rate (402535 / 502535) with JST-SH lead | – | – | – | 1 |
| HAND | 1511 8 Ω 0.7–1 W speaker; 0827 coin ERM; 0.96" 128 × 64 SSD1306 I2C OLED module (≈ 27 × 27.5 mm, 4 holes, 4-pin 2.54 mm header V1/V2/SCL/SDA) + 4-wire JST-SH 1.0 mm pigtail (≈ 60 mm) soldered to its header; LTE FPC antenna (698–2700 MHz, ≤ 40 × 10 mm, IPEX-1, 50–80 mm 1.13 cable); GNSS FPC antenna (1575 MHz passive, ≤ 25 × 10 mm, IPEX-1); 6P 0.5 mm FFC (≈ 30 mm, contacts per connector orientation); nano-SIM; magnet 3 × 1 mm N52; acrylic windows | – | – | – | – |

**Sourcing notes:**
- If LCSC does not stock the A7672S, JLC can still assemble everything else. The modem is then placed by the user with a hot-air/hot-plate reflow, because the LGA inner pads cannot be soldered with an iron. That is a real risk: see R2.
- Order 5 PCBs with 2 assembled.
- Cost: not quoted. Expect 4-layer + two-sided assembly + Extended parts to land well above the carrier (the earlier allowance was Rs 8,000–20,000 for a first integrated attempt).

---

## 8. Case design notes (parametric, 3D-printed)

**Tool:** OpenSCAD script `hardware/bindu-watch/case/bindu_case.scad`, exported with `openscad -o *.stl -D part="..."`.
- OpenSCAD is not installed. Ask the user before installing it (winget `OpenSCAD.OpenSCAD`).
- Alternative: CadQuery via pip, also an install that needs approval.

**Parameters** (top of file):
- `pcb=[40,45,1.0]`, `wall=2.0`, `floor=1.2`, `bat=[25,35,4.0]`, `oled_panel=[34,36,1.6]` (measure), `oled_aa=[26.86,26.86]`, `chin=9`, `lug_w=20|22`, `springbar_d=1.8`, `lug_len=8`
- `btn_pos` list (side, z, y)
- `usb=[9.2,3.4]`, `sim=[13,1.6]`
- `spk_grille` (n × Ø1.0 mm holes, side wall)
- `mic_hole=1.0`, `tof_win=[5,3]`
- `sensor_win=[8,6]` with a 0.6 mm clear-insert pocket
- `pod=[12,10,1.7]`
- `tol=0.2` (printer clearance)
- `magnet_pocket=[3.2,1.2]` (strap keeper)

**Parts:**
1. **Top frame:** walls, bezel lip over the OLED edges, lens recess, and chin window for the ToF and mic.
2. **Back cover:** floor, sensor window plus pod pocket with an opaque divider rib between the LED and PD sides (cuts optical crosstalk), battery cradle, speaker cradle, and screw bosses (2 × M1.6 or self-tappers).
3. **Button caps:** printed in TPU or PLA, with a flange so they cannot fall out. The SOS cap is larger, with a guard ring.
4. **Strap lugs:** integral to the top frame at 12 and 6 o'clock, Ø1.8 spring-bar holes, 20 or 22 mm inner width (`lug_w`), 1 mm curvature drop toward the wrist.

**Rules:**
- No metal paint near the antennas.
- The LTE FPC antenna goes on the 3 o'clock inner wall (vertical, ≥ 3 mm from the PCB GND edge). The GNSS FPC goes on the 12 o'clock inner wall.
- Cable channels for the u.FL leads.
- Printed USB-C opening: ≥ 0.3 mm clearance around the plug overmold (12.4 × 6.5 typical).
- Gasket recess around the mic hole.

**Outputs:** `case_top.stl`, `case_back.stl`, `buttons.stl`, and a `preview.png` (`openscad --render -o preview.png`). A quick sanity print (PLA) is part of bring-up.

---

## 9. Implementation tasks (in order, each with a gate)

**Task 0. Inputs** (ask before any download).
- A7672S footprint, from datasheet figures 6/8, for the variant bought. Transcribe it by hand into `lib/A7672S.kicad_mod`, or import an EasyEDA/LCSC footprint if the part exists there (the `easyeda2kicad` tool needs user approval to install).
- Datasheets: TPS63802, MCP73831, TXS0104E, DRV2605L, MAX30102, the OLED panel actually bought (pitch, pin order, IREF value, outline).
- KiCad built-in footprints already present (checked): `RF_Module:ESP32-S3-WROOM-1`, `Sensor_Distance:ST_VL53L1x`, `Sensor_Motion:InvenSense_QFN-24_4x4mm_P0.5mm`, `Sensor_Audio:InvenSense_ICS-43434-6_3.5x2.65mm`, `Connector_Card:nanoSIM_*`.
- Record everything in `hardware/bindu-watch/NOTES.md`.

**Task 1. Schematic** (`hardware/bindu-watch/bindu-watch.kicad_pro/.kicad_sch`, KiCad 10 native).
- Scripted generation is allowed: `scripts/gen_sch.py` writes S-expressions and embeds symbols from `KiCad\10.0\share\kicad\symbols` plus `lib/bindu-watch.kicad_sym` (A7672S, MAX30102, TPS63802 if missing).
- Hierarchical sheets: `power` (charger, protection, power path, 2 × TPS63802, latch, ADC), `mcu` (WROOM, USB, EN/BOOT), `modem` (A7672S, SIM, TXS, PWRKEY, GNSS), `rf` (CPWG, pi pads, u.FL, TVS), `display` (FPC, TPS61040, caps per panel datasheet), `audio` (mic, amp, buzzer), `sensors` (IMU, ToF, Hall, DRV2605L, pod connector), `ui` (buttons, LEDs), plus a separate `pod.kicad_sch` (or a sheet in the same project) for the MAX30102 board.
- Net names exactly as in section 3. Every part has an `LCSC` field and `DNP` where noted. Test points for every [DS]-recommended signal.
- Gate:
  ```
  kicad-cli sch erc --exit-code-violations --severity-error bindu-watch.kicad_sch
  ```
  returns 0. Warnings are reviewed in NOTES.md. A GPIO cross-check script compares the schematic nets with the section 3 table.

**Task 2. Layout and routing** (`bindu-watch.kicad_pcb`).
- Board setup: the 4-layer stackup from section 5, netclasses, `bindu-watch.kicad_dru`, outline per section 6, rule areas (WROOM antenna keep-out on all layers, RF keep-outs, battery-zone height limit as a courtyard rule).
- Place per section 6 with `pcbnew` Python (works in KiCad 10.0.8).
- Hand-route RF, USB, power and the modem fan-out first. Remaining signals: autorouter (Freerouting via DSN; ask before downloading) or scripted/hand routing.
- GND pours on L1/L4 stitched to L2.
- Gate:
  ```
  kicad-cli pcb drc --exit-code-violations --severity-error --schematic-parity bindu-watch.kicad_pcb
  ```
  returns 0, with no unconnected items. The RF trace widths equal the calculator value.

**Task 3. Fab outputs** into `hardware/bindu-watch/fab/`:
- `kicad-cli pcb export gerbers` (all 4 copper layers, mask, paste, silk, Edge.Cuts) plus `pcb export drill` (Excellon, PTH/NPTH split, mm), zipped as `bindu-watch-gerbers.zip`.
- `kicad-cli sch export bom` → JLC BOM CSV (Comment, Designator, Footprint, LCSC). DNP and HAND parts are excluded.
- `kicad-cli pcb export pos --format csv --units mm --side both` → JLC CPL (Designator, Mid X, Mid Y, Layer, Rotation), with rotation offsets for SOT-23, QFN, TSSOP, USB-C and the modules.
- `kicad-cli sch export pdf`; `kicad-cli pcb export step` (watch-stack check against the case); `kicad-cli pcb render --side top/bottom` PNGs.
- The pod board goes in the same order as a breakaway tab (check whether JLC charges for it as a separate design) or as a second design.
- Gate: all files exist, every BOM line has an LCSC number, and the user checks the JLC 3D preview (rotations, polarity, modem orientation).

**Task 4. Case CAD to STL.**
- `case/bindu_case.scad` per section 8, with parameters taken from the STEP and measured parts.
- Gate: `openscad` exports the three STLs without CGAL errors. The STEP of the PCB overlays the case with no collisions (check in KiCad's 3D viewer or FreeCAD). Print-fit test.

**Task 5. Firmware Kconfig remap** (keep the forearm/XIAO build working).

1. Add `choice BINDU_BOARD` to `components/pins/Kconfig`: `BINDU_BOARD_XIAO_CARRIER` (default) / `BINDU_BOARD_WATCH_V1`. Make the defaults conditional, e.g. `default 13 if BINDU_BOARD_WATCH_V1` / `default 3`.
2. `pins/Kconfig`:
   - `BINDU_PIN_CANCEL` 3 → **13** (watch).
   - New: `BINDU_PIN_AMP_SD` 21 (§13: no OLED pins; the display shares the I2C bus), `BINDU_PIN_PWR_HOLD` 39, `BINDU_PIN_PWR_BTN` 40.
   - Make `BINDU_PIN_GPS_RX/TX` `depends on BINDU_GPS_SOURCE_NEO6M` (today they depend only on `BINDU_GPS_ENABLE`, so the LTE-GNSS build would list GPIO40/39 and clash with PWR_BTN/PWR_HOLD in `pins_check`).
   - Menu title: drop "(XIAO ESP32-S3 Plus)".
3. `sync/Kconfig` (LTE): new `BINDU_LTE_EN_GPIO` 41, `BINDU_LTE_PWRKEY_GPIO` 42, `BINDU_LTE_DTR_GPIO` 47, `BINDU_LTE_RI_GPIO` 48 (−1 = not wired, for the carrier). TX 43 / RX 44 and UART1 / 115200 are **unchanged**.
4. Unchanged defaults:
   - SDA 5, SCL 6, BUZZER 1, SOS 2, BCLK 7, WS 8, MIC 9, AMP 38, CALL 11, MPU_INT 12, BATTERY_ADC 10.
   - `BINDU_BATTERY_DIVIDER_X1000` 2000.
   - `BINDU_STRAP_GPIO` 4.
   - `sdkconfig.defaults` flash/PSRAM (N16R8 = 16 MB + octal 8 MB, same as now). Update only the comment.
5. New overlay `tools/sdkconfig.watch`: `CONFIG_BINDU_BOARD_WATCH_V1=y`, `CONFIG_BINDU_UPLINK_LTE=y`, `CONFIG_BINDU_GPS_ENABLE=y`, `CONFIG_BINDU_GPS_SOURCE_MODEM=y`, `CONFIG_BT_ENABLED=n`, `CONFIG_BINDU_HEARTBEAT_S=300`, `CONFIG_BINDU_LIGHT_SLEEP_ENABLE=y`.
6. Code follow-ups (not Kconfig-only, flagged so nobody assumes a remap is enough):
   - `pins.c`: add the new pins to the clash table.
   - `transport_lte.c`: MODEM_EN, then a 30 ms wait, then a 100–500 ms PWRKEY pulse, then wait for the UART "RDY" (≤ 8 s [DS]); AT+CSCLK=1 with DTR; RI wake; AT+CPOF and 2.5 s before cutting MODEM_EN.
   - New `display` component: SSD1327 4-bit grayscale over SPI, VCC_EN sequencing (VCI first, then 15 V, then display on).
   - New `power_latch`: set PWR_HOLD first in `app_main`, long-press off.
   - `audio.c`: drive AMP_SD around playback.
   - Light sleep: add PWR_BTN and RI as wake sources.
   - Feedback: buzzer tone to match the part.
   - If the MPU-6500 or an LRA is chosen: the register changes from W11/W12.
- Gate: `idf.py -B build-watch -DSDKCONFIG=build-watch/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.watch" build` succeeds. The existing XIAO builds (`build`, `build-lte`, `build-ltegnss`) still build. `pins_check` logs "pin allocation ok".

**Schedule (2–3 weeks, tight):**
- Days 1–5: Tasks 0–2.
- Day 6: Task 3 and order (JLC 4-layer two-sided PCBA plus shipping to India is about 8–12 days).
- Days 6–10 in parallel: Tasks 4–5, and bench-test the display/power-latch firmware on the XIAO + carrier.
- Days 14–18: bring-up (power rails, then ESP, then sensors, then modem, then RF).

---

## 10. Risks

| ID | Risk | Mitigation |
|---|---|---|
| R1 | LTE performance on a 44 × 49 mm body: low bands (B5/B8) are weak with a small ground and the wrist detunes the antenna | FPC antenna on the wall away from the body, pi-match pads, test on Jio B3/B40 first; accept as prototype risk |
| R2 | A7672S sourcing/assembly: not stocked at LCSC → consign or hand-reflow an LGA | Ask early (Q3); if hand-reflow, use a stencil + hot plate; the X-ray is not available, so test continuity via test pads |
| R3 | Footprint transcription error for the 130-pad LGA (datasheet figures are images) | Two-person check against figures 6/8; print 1:1 and lay the module on it |
| R4 | Cell too weak for 1–2 A peaks: sag, PCM trip, heating | High-rate cell spec (section 4), buck-boost, firmware TX guard at 3.45 V |
| R5 | Battery life far below a day with the current firmware (≈ 5 h, model C) | Firmware tasks in Task 5 (light sleep, DTR sleep, 300 s heartbeat) |
| R6 | OLED panel pinout/pitch differs from DM-OLED15-635 | Buy the panel first; freeze J6 only after measuring |
| R7 | Sensor pod FFC fragility and PPG quality (crosstalk, motion) | Opaque divider, clear window ≤ 0.6 mm, foam pressure; alternative stack B (Q1) |
| R8 | Wi-Fi/LTE B40 coexistence, Wi-Fi under the bezel | Opposite-side antennas, chin keep-out, BT off in LTE builds |
| R9 | Thermal: modem TX in a sealed plastic case near the skin | Short calls; firmware duty limits; GND copper spreading |
| R10 | Unverified LCSC numbers / stock | Verify every line in Task 1 |
| R11 | JLC rotation/polarity errors on two-sided assembly | Part-by-part JLC 3D preview |
| R12 | Regulatory/SAR: a body-worn LTE transmitter, uncertified | Prototype only; no claims |

---

## 11. Open questions for the user

1. **Stack order.** Keep "OLED, PCB, battery" with the MAX30102 on an FFC sensor pod (default, W10)? Or switch to "OLED, battery, PCB" so the sensor sits directly on the PCB bottom (simpler, better PPG, the OLED FPC wraps around the battery)?
2. **Battery.** Is 402535 (about 300–350 mAh, 4 mm) acceptable, or should it be 502535 (about 400 mAh, +1 mm)? Can you buy a high-rate (≥ 3 C) cell? A JST-SH lead, or solder pads?
3. **Modem part.** Which exact A7672S variant (with GNSS: -MANS/-FANS/other marking), and where from? Read the marking on the KTRON board's module when it arrives. Will JLC source it, or will you send it / hand-reflow it?
4. **SIM.** Nano-SIM (default)? eSIM/MFF2 needs an M2M operator profile (Jio/Airtel retail SIMs are not MFF2), so it is noted only as a footprint option.
5. **ToF direction.** How was the VL53L1X oriented on the forearm demo (looking along the forearm, or out of the back of the wrist)? The default is face-up through the chin window. An edge-looking ToF needs a small right-angle daughter board.
6. **Haptics.** ERM (firmware unchanged) or LRA (crisper, firmware change)?
7. **Strap sensor.** Still wanted in a watch? If yes, a magnet in the strap keeper and a Hall sensor (default). Otherwise drop it and use MAX30102 skin detection (firmware change).
8. **Voice calls.** Should calls stay on the data path (current firmware, WebSocket), or use the modem's own VoLTE with analog MIC/EAR? The pads are reserved, but VoLTE would add a second mic/speaker path.
9. **Lug width.** 20 or 22 mm, and the strap type (silicone with spring bars)?
10. **Installs.** May the implementer install OpenSCAD (and optionally `easyeda2kicad` and Freerouting) when Tasks 0, 2 and 4 need them?

## 12. User decisions (14 Dec 2026) — these override earlier sections

1. **Stack: OLED → battery → PCB.** The MAX30102 goes on the bottom (skin side) of the main PCB, and the separate sensor board is dropped. The OLED connects through a flex cable or FPC extension that passes the battery. Update §6 placement, the thickness estimate and the §8 case to match.
2. **Battery: 502535, about 400 mAh, high-rate (3C or better).**
3. **A7672S: the user hand-solders it.** Mark it DNP in the JLC BOM/CPL. The footprint must allow hand reflow (hot air or hotplate), with paste-layer notes. It must be a variant with GNSS.
4. **Tools:** installing OpenSCAD (winget), Freerouting and easyeda2kicad (pip) is approved.
5. **Boss defaults** (the user can change these):
   - ERM motor, so no firmware change is needed.
   - ToF sensor faces out of the top edge of the case.
   - Keep the strap reed input.
   - Calls go over data as now. The modem's voice pins are routed to test pads only.
   - 22 mm strap lugs.

## 13. Display change (14 Dec 2026: user bought a 0.96" I2C OLED; display moved to the shared I2C bus)

- **14 Dec: the user bought a 0.96" 128 × 64 OLED module (SSD1306 class, I2C, address 0x3C; module PCB ≈ 27 × 27.5 mm, 4 mounting holes, 4-pin 2.54 mm header labelled V1, V2, SCL, SDA).** It replaces the bare 1.5" SSD1327 panel (25-pin FPC, TPS61040 15 V boost, IREF/BS straps) and the short-lived 1.3" SH1106 SPI plan. This overrides W15, the TPS61040 rows of §2/§4 and the old J6/U7 BOM lines.
- Stack stays OLED module → battery → PCB, module header at the 6 o'clock edge. A short 4-wire cable goes to **J6, JST-SH SM04B-SRSS-TB (LCSC C160404, verify)** on the PCB top in the 6 o'clock chin, plug opening facing the battery. JST-SH rather than solder pads: JLC places it, it is keyed, and the module stays removable for bench work and for the V1/V2 check below. Silkscreen: "1=3V3 2=GND / 3=SCL 4=SDA" beside J6 and "3V3" at pin 1.
- **Before connecting, check the module's power pins with a multimeter.** "V1/V2" does not say which is VCC: vendors ship both VCC-GND-SCL-SDA and GND-VCC-SCL-SDA. Find GND by continuity to the module's ground plane / mounting-hole ring (or the SSD1306 VSS / large cap negative), then wire the cable so the module's VCC lands on J6.1 (3V3) and its GND on J6.2. A reversed supply can kill the module.
- Nets: J6.1 3V3, J6.2 GND, J6.3 **I2C_SCL**, J6.4 **I2C_SDA**, the same nets as the MPU-6050 (0x68), MAX30102 (0x57), DRV2605L (0x5A) and VL53L1X (0x29); no address clash. The existing 4.7 k pull-ups (sensors sheet) stay. Most modules also carry 4.7–10 k pull-ups to their VCC: in parallel that is ≥ 2.4 k, about 1.4 mA sink at 3.3 V, within the 3 mA I2C limit. Bus capacitance: 5 devices × ≤ 10 pF + about 60 mm of board trace (≈ 10 pF) + module and 60 mm cable (≈ 20 pF) ≈ 80 pF, well under 400 pF, so 400 kHz is fine. Decoupling at J6: C34 10 µF 0603 + C35 100 nF 0402.
- GPIO14–18 (old OLED SPI + boost EN) are now spare and unconnected. Removed: U7, L3, D11, R28–R33, C36–C40 (references retired so others do not shift).
- Firmware (not changed here): SSD1306 128 × 64 over the existing I2C bus at 0x3C; drop the `BINDU_PIN_OLED_*` symbols. With the header at 6 o'clock, set segment/COM remap (0xA0/0xC0 vs 0xA1/0xC8) to suit. Module and connector positions for the case are in `out/mech.json` (`display_module`, feature `J6`).
