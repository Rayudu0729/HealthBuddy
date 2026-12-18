# Phase 5 — Standalone LTE operation

Status: A7670C-LASS smoked after a reversed battery connection and is out of service. Replacement KTRON SIM A7672S LTE + GNSS dev board arrived 16 Dec; wiring drawn, not powered or tested. Overview: [current-status](../../docs/current-status.md).

## Done

- A7670C AT-command HTTP transport (UART D6/D7 = GPIO43/44, APN jionet, selected in Kconfig) with the NVS event queue.
- Modem GNSS (A7672S) as optional GPS source, `BINDU_GPS_SOURCE_MODEM`: LTE builds poll AT+CGNSSPWR/CGNSSINFO in the sync task (`tools/sdkconfig.lte-gnss`); Wi-Fi builds use a small `gps` task and the modem only as a GPS receiver (`tools/sdkconfig.wifi-gnss`, 19 Dec, not compiled with ESP-IDF yet). Untested on hardware.
- On-demand location over LTE or Wi-Fi (16 Dec, code only, not compiled here): caregiver Locate now / live tracking; the sync task polls `/api/v1/device/location/poll` (`BINDU_LOCATE_POLL_S`, 30 s) and uploads the stored fix. Untested.
- 11 Dec COM17 bench test: [LTE diagnostic](../../firmware/diagnostics/lte-check/) saw zero RX bytes across 12 AT attempts on TX43/RX44. The rebuilt main LTE image reported `modem not answering on UART1 (TX 43, RX 44)`. Local captures: `lte-check-tx43-rx44.log` and `main-lte-tx43-rx44.log`.

## A7672S wiring (16 Dec, untested)

Diagram: [forearm-wiring-lte.svg](../../docs/forearm-wiring-lte.svg). Pin order was read from a photo; verify it against the silkscreen.

| A7672S board | Connect to |
| --- | --- |
| VCC (right header) | Leave open: it feeds the MIC29302 regulator (needs 5–12 V). |
| 2-hole BAT pad by L1 (front, above C11) | Switched LiPo: + hole (beeps to C11+) ← VBAT_SW, other hole (beeps to GND) ← GND. C11+ = regulator OUT (leg 4) = module VBAT, 3.4–4.2 V (abs. max 4.8 V). Mark the + hole, keyed JST if possible; short thick wire, 2 A peaks. |
| USB pads (back: VBUS, D+, D−, GND) | Optional: PC bench test of the modem over USB (SIMCom A76xx driver). Module still needs VBAT. |
| GND (either header) | common GND |
| VDD | XIAO 3V3: host logic reference for the board's level shifter |
| RX / TX | D6 GPIO43 (ESP TX) / D7 GPIO44 (ESP RX), 115200. If AT gets no reply, swap them. |
| STA, NET, DTR, RI, RST, 1V8, CLK, CS, MOSI, MISO, SCL, SDA | not connected (the board's SCL/SDA are not the XIAO I²C bus) |
| M±, S± | mic and speaker for modem calls, or the analog bridge to the XIAO (S+ → D0 ADC, M+ ← GPIO41 sigma-delta; [diagram](../../docs/forearm-wiring-lte.svg)) |
| U.FL1 / U.FL2 | LTE and GNSS antennas (which is which still to be confirmed; sold separately) |

The firmware never pulses PWRKEY, so the board must power on by itself (NETLIGHT blinking). The battery and BMS must handle about 3 A peaks.

## Open

- Before the failure, the modem answered AT over USB on COM19. The SIM was ready, CSQ was 25,99, and Jio LTE registration remained denied (CEREG: 0,3) after setting jionet and retrying attachment. CEER returned 0 Unknown. Verify the same SIM in an LTE phone.
- The XIAO on COM17 passed D7-to-D6 loopback through both jumper wires at all four baud rates. Both wires had continuity to the modem PCB pads and VTRANS measured 3.29 V. The modem returned zero UART bytes. The modem-side fault was not isolated before the incident.
- Keep the damaged modem and involved LiPo out of service. Verify polarity at the mating plug and use a protected battery input or verified reverse-polarity protection with the replacement.
- Compact candidate: [Sharvi A7672S-LASC](https://sharvielectronics.com/product/a7672s-lasc-simcom-4g-lte-cat-1-module-breakout-board/), ST-A7672S-NN-C-N-H. Sharvi lists this as the calling variant with analog mic and speaker pins and a 3.4–4.2 V input. Confirm incoming and outgoing Jio VoLTE with two-way audio, UART voltage limits, and battery-input protection before ordering. No replacement purchase is recorded.
- Over LTE, AI voice and prompt downloads do not work (Wi-Fi only) in the AT+HTTP build. LTE PPP (16 Dec, compile-only, untested): `tools/sdkconfig.lte-ppp` uses esp_modem CMUX, PPP on DLC1 for esp_http_client (uplink, AI voice), AT on DLC2 for calls/GNSS; see [firmware README](../../firmware/README.md). Next: check CMUX, URC channel and 921600 baud on the bench.
- Modem calls (16 Dec, compile-only): dial, answer, hang up and caller-ID-filtered incoming calls through AT commands; see [firmware README](../../firmware/README.md). Builds pass (0e81aa4). The A7672S has no PCM, so the INMP441/MAX98357A path is an analog bridge (`tools/sdkconfig.lte-bridge`, compile-only). Next: bench calls, then tune bridge levels.
- Keep SOS and local feedback responsive during modem work; distinguish queued, uploaded and delivered.
- Evidence: Wi-Fi off, SOS → LTE → backend → gateway → SMS, with latency and supply stability.

Direct modem SMS is a later optional fallback. Next: [Phase 6](../Phase%206/context.md).
