# Bindu — Current project status

## Latest code update — 6 December 2026 (evening)

- **Direction:** for the deadline (about a week away), build a forearm demo from the parts already ordered. The compact watch PCB comes in a later phase. None of the 4 December parts have arrived yet. The MAX30102 and a mini rocker switch were ordered from Robocraze (see [parts list](parts-list.md)).
- **Firmware:** all compile-only. The Wi-Fi, LTE and wake-word builds pass; the app is about 780 KB of a 4 MB slot.
  - **Alerts:** uplink to the backend over Wi-Fi, plus an untested A7670C LTE transport. The event queue is persisted in NVS.
  - **Mode:** ALERT mode now exits after an SOS.
  - **Sensors and safety:** strap-open reed sensor, MAX30102 vitals, obstacle warning (gesture plus VL53L1X), stand-up guard and battery percentage.
  - **Voice:** I2S audio, a hold-to-talk AI assistant and double-tap caregiver calls over WebSocket. Also cached Telugu/Hindi/English prompts and an optional ESP-SR wake word (built-in word standing in for "Hey Bindu").
  - **Configuration:** pins are allocated in Kconfig, listed in [firmware/README.md](../firmware/README.md).
- **Backend and dashboard:** backend tests 39/39 and app tests 10/10 pass.
  - **New events:** strap, vitals, battery and stand-up.
  - **OpenRouter assistant:** voice SOS ("Bachao"), vitals included in its context, and a language set per device.
  - **Calls:** a live-call relay and a dashboard call panel.
  - **Deploy:** Docker and Cloudflare tunnel files in [backend/deploy](../backend/deploy/README.md).
- **Not verified:**
  - Nothing has run on hardware. Thresholds, mic gain and volume are guesses.
  - Back-pad GPIO numbers are not confirmed.
  - No real OpenRouter or httpSMS calls have been made.
  - The Docker image has not been built.
  - Voice and calls do not work over LTE.
  - There is no acoustic echo cancellation, only ducking.
- **Next:**
  - Bench-test the Wi-Fi uplink with the local backend.
  - Arrange the OpenRouter key, the httpSMS gateway phone and SIM, and the tunnel.
  - Test each part as it arrives.

## Latest context update — 6 December 2026

- **Latest direction supersedes the purchase bullets below:** user rejected the strap-mounted modem/battery concept as too bulky and wants a single small watch case. Some recent orders cannot be cancelled; preserve them and avoid duplicate purchases. Exact affected items are not identified. The user asked for assistant-designed PCB work to save the design fee; no schematic, PCB layout or manufacturing files have been created.
- **Order hold:** do not buy the previously selected Robu box or smaller replacement modem/battery based on the concepts. The earlier 25–30 mm single-case thickness estimate was too optimistic. A 58 × 54 × 40 mm four-layer footprint study has no within-layer envelope overlaps under its assumptions, but complete fit and RF/connector clearances are not established.
- **Cost/reuse handoff:** carrier PCB allowance Rs 1,500–3,000 does not shrink existing boards; integrated-PCB initial attempt allowance Rs 8,000–20,000 excludes paid design. Neither is a supplier quote or guaranteed minimum for a working compact watch. See [complete compact-watch findings, dimensions, sources and pending decisions](compact-watch-findings-2026-12-06.md). No new bench evidence or compact-watch purchase is recorded.

- **Earlier remaining-purchase proposal, now on hold for mechanical review:** user reported only switch, case and straps pending. Robu alternatives were one KCD1-202-B switch (Rs 39), one empty ABS enclosure listed 100 × 48 × 70 mm (Rs 72), and two Pro-Range 30 cm × 20 mm straps (Rs 56 each): Rs 223 including GST, plus unconfirmed shipping to 400601. [Historical order table](order-list-2026-12-04.md#remaining-purchases--user-update-6-december-2026). No Robu order is confirmed; other parts' individual receipt/test status is unconfirmed.
- **Voice architecture accepted:** share one INMP441 microphone, MAX98357A amplifier and 4-ohm speaker between the API-based AI assistant and live caregiver web-app calls. A7670C supplies internet data; caregiver uses our web app, not an ordinary phone-number call. Separate modem analog microphone/receiver/coupling spares were removed. AI computation runs on the backend; voice endpoints and a live-call service still require implementation.
- **Mechanical/power limits:** Robu case is a bulkier forearm-demo candidate, not a validated watch enclosure. Check internal fit, mounting, strap attachment, antenna clearance, GPIO allocation, battery mating lead and charging isolation before assembly. Reuse existing XIAO, multimeter and 5V/3A USB-C charger.
- **Implementation status:** this is a purchase/context update, not new bench evidence. Latest bench findings remain the 2 December entry below; LTE delivery, removal detection and live/AI voice are not demonstrated. Simultaneous speakerphone conversation requires echo control.

## Latest bench update — 2 December 2026 (evening)

- **Fall + SOS works on the bench** ([demo10 log](../data/samples/fallsos-2026-12-02-demo10-full-demo.txt)):
  - all I²C modules are found at boot;
  - SOS hold → alert;
  - a fall is cancelled with CANCEL;
  - a fall left alone is sent after the 10 s countdown.
- **Firmware changes:** an I²C boot-probe retry, and the buzzer driven with a 2.7 kHz tone with a longer boot beep.
- **Open:**
  - Sending is a log stub; there's no backend or SMS link yet.
  - The SOS line reads LOW at boot (possible stuck button).
  - The mode stays ALERT after an SOS.
  - Fall thresholds are untuned.
  - Buzzer and motor are not yet confirmed by ear and hand.
- **Next:** firmware → backend over Wi-Fi, then Phase 4 deployment and SMS.

## Earlier update — 2 December 2026

- **Wiring reference:** [bench-wiring-full.svg](bench-wiring-full.svg) has a pin-to-pin schematic, a breadboard layout and a pre-power checklist.
- **Pin-check firmware** (`firmware/diagnostics/pin-check`): beeps D0, logs D1/D2 presses, checks SDA/SCL for a powered module's pull-up and scans I²C.
- **Bench result:** the buzzer (D0) and the SOS (D1) and CANCEL (D2) buttons work. I²C is still not connected. SDA reached the MPU once (pincheck5) and was lost again when the jumpers were moved. No I²C device has been detected since the 22 November rewiring.
- **Next:** confirm MPU power (LED), run a timed column sweep to place the SDA/SCL jumpers, chain the VL53L1X and DRV2605L, then reflash and capture the Fall + SOS demo. Details are in Phase 2.

## Earlier update — 23 November 2026

- **Bench wiring:** finished, including the DRV2605L, motor, buzzer and buttons ([diagram](bench-wiring.svg)).
- **Console:** the demo build now logs over USB (USB-Serial-JTAG primary console); earlier captures were empty because logs went to UART0.
- **demo3.log:** boots cleanly to `Bindu ready`, but the MPU-6050 (0x68) and DRV2605L (0x5A) are not found on I²C. The MPU is powered (LED on), so the suspect is the D4/D5 → SDA/SCL wiring. There was no beep; the buzzer middle lead is probably VCC and is left open. Details are in Phase 2.
- **Next:** fix SDA/SCL, connect the buzzer VCC to 3V3, refit the button, then capture demo4.

## Previous update — 22 November 2026

Level 1 prototype deadline: 25 November 2026, 11:59 PM IST.

- **Fall + SOS firmware (Phase 2):** written and building with no warnings (`idf.py -B build-demo build`). Buzzer D0, SOS D1 (1.5 s hold), CANCEL D2, I²C D4/D5 at 100 kHz. 10 s fall cancel window. First flash gave only a bootloader fragment in the capture; hardware behaviour not yet demonstrated. Sending is a log stub.
- **Backend + dashboard (Phase 3):** `backend/` (Express/PostgreSQL/SSE/outbox) and `app/` (React/Vite) implemented; 11 API tests and 3 dashboard tests pass. Not deployed; firmware does not upload events yet.
- **VL53L1X (Phase 1):** about 32 % short (scale error). Two-point correction flashed (20 cm check read 21.5 cm); three-point fit committed but not flashed. On hold.
- **Bench access:** board on the personal PC as COM17; flash and capture there (`D:\Bindu\fallsos-flash`, `D:\Bindu\tof-flash`) and redirect the port over RDP.

- **Bench wiring:** DRV2605L soldered and placed; it, the motor, buzzer and buttons are not wired yet. The plan is in Phase 2 (rails, daisy-chained I²C, D0/D1/D2).

Next: finish the wiring and check it from a photo, then re-capture the Fall + SOS demo log, then connect firmware to the backend over Wi-Fi, then Phase 4 deployment and httpSMS.

## Earlier update — 14 November 2026

Final handoff: active diagnostic now uses SHORT mode (1), 50 ms timing budget,
100 ms period, 50 kHz I2C on D4/D5, with TOF_QUALITY logging. Latest 20 cm
short-mode test: 451 valid samples, mean 17.994 cm, range 17.6–18.4 cm, no
I2C/invalid errors. No manual correction applied. Accuracy remains unresolved;
user lacks the calibrated 17% gray target specified by ST for offset calibration.
Keep the sensor for now; consider borrowing a target and testing other modules
separately. Read the 14 November Phase 1 handoff for full evidence and setup
limitations. The five-minute result below was in long mode. All monitors closed.

On the D:\Bindu computer, COM17, the standalone ranging diagnostic now uses
SDA D4/GPIO5, SCL D5/GPIO6 and 50 kHz I2C. Fresh builds/flashes verified their
written hashes. Earlier tests today still encountered intermittent communication
failures; cause of subsequent recovery is not isolated. MPU6050 substitution
acknowledged at 0x68. VL53L1X subsequently acknowledged 0x29 and ID 0xEACC.

Latest stationary test at the user-confirmed 20 cm target captured 3,196 valid
readings across 314.14 seconds: mean 19.664 cm, range 17.4–20.8 cm, zero invalid
measurements and zero I2C error messages. Official monitor startup reset the MCU;
monitor is closed. This passes this five-minute communication check, not proof
that all intermittent faults are eliminated. No calibration correction applied.

Other same-day captures: 10 cm mean 8.852 cm (328 samples); repeat assumed still
10 cm mean 8.988 cm (366); 20 cm mean 19.729 cm (300), later repeat 19.116 cm
(350); improved-setup 50 cm mean 45.670 cm (400), range 44.1–46.7 cm. These runs
had no I2C/invalid messages but demonstrate remaining accuracy/repeatability
questions. Raw logs and summaries are in data/samples/vl53l1x-2026-11-14-*.
Next investigate measurement setup and ST-documented calibration; do not apply
a guessed constant correction or mark Phase 1 complete. The older handoff and
environment details below are historical where superseded by this update.

Reviewed: 13 November 2026 (Asia/Calcutta). Latest physical test evidence: 13 November 2026. Ranging is demonstrated; accuracy and intermittent I2C faults remain unresolved. No deployment or later hardware purchase is confirmed.

## Source of truth

This status summary and the phase contexts describe actual progress. The product roadmap describes intended behaviour; it is not proof of implementation. Hardware evidence includes earlier user-supplied logs and direct COM3 build/flash/monitor checks on 13 November. The board was directly connected to this computer for the latest session; recheck access when moving computers.

| Area | Evidence / current status |
| --- | --- |
| Controller | XIAO ESP32-S3 Plus; 16 MB flash, 8 MB octal PSRAM; memory test and Bindu boot passed |
| Local tools | ESP-IDF v5.5.6 at C:\esp\v5.5.6\esp-idf; tools under C:\Espressif\tools; direct board access on COM3 this session |
| Initial parts | All ten items reported received and soldered on 1 November; invoice quantities and joint quality not independently checked |
| Distance sensor | VL53L1X: I2C acknowledgement at 0x29, ID 0xEACC and ranging demonstrated |
| Distance accuracy | Not passed: latest confirmed 10 cm target averaged 7.966 cm (157 samples); 20 cm averaged 17.067 cm (21 samples); prior 50 cm averaged 40.12 cm |
| Calibration settings | Reported offset=0 mm, xtalk=0 after ULD initialisation; no correction applied by our diagnostic |
| I2C reliability | ESP_ERR_INVALID_STATE captured on ID/data-ready reads; latest 20 cm run stopped after 21 valid readings; root cause unresolved |
| Sensor code location | Tracked standalone firmware/diagnostics/tof-check with ST ULD v3.5.5/licence and USB console; not integrated into Bindu main firmware |
| Other peripherals | MPU6050 streamed on 22 Nov; DRV2605L, buzzer and buttons wired into the Fall + SOS build; operation not demonstrated |
| SOS / falls / wrist gesture / removal | Fall + SOS firmware builds (22 Nov), not yet shown on hardware; gesture and removal planned |
| Backend / dashboard | Implemented locally with passing tests (22 Nov); not deployed |
| LTE / battery / custom PCB / case | Selection, sourcing, integration and measurements pending; no later-stage purchases confirmed |
| Camera | Explicitly excluded; retain the ordered Plus controller |
| Wi-Fi CSI room-motion experiment | Selected final phase only; additional stationary node, automatic vibration and button check planned; no hardware purchase or sensing result confirmed |

## Current scope

Core targets: physical SOS, experimental fall detection with cancellation, gesture-activated local obstacle feedback, removal/restoration notifications, standalone LTE event upload, caregiver dashboard and SMS. A wrist-mounted IMU may not detect hand bending if the watch stays stationary; validate that interaction before promising it.

Extensions: GNSS/location, optical vitals, Telugu/Hindi voice and ML trends. They do not take priority over reliable core functions. No clinical accuracy, fall prevention, guaranteed clear-path detection, final watch size or battery runtime is established.

The [complete phase roadmap](../Phases/README.md) ends with [Phase 8: Wi-Fi CSI](../Phases/Phase%208/context.md), after core wearable integration. It adds automatic watch vibration for monitored room movement and a non-SOS button check for recent movement. No-recent-event and unavailable responses must be distinct; motion is not proof that another person entered or that a path is safe. Current execution remains Phase 1.

## Selected architecture and cost constraint

Firmware: C / ESP-IDF / FreeRTOS, I2C, UART and planned cellular AT integration. Frontend: React / TypeScript / Vite. Backend: Node.js / TypeScript / Express, PostgreSQL and SSE. Deploy on the existing Kubernetes VM; cluster access, TLS, persistence and backups remain to be configured.

Remote alert route: watch Wi-Fi/LTE data -> authenticated backend -> httpSMS -> dedicated Android gateway with internet and active SMS-capable SIM -> caregiver. This gateway can remain with the team. Direct modem SMS is a later optional fallback, not the initial implementation. Local obstacle feedback is intended to work without network access, but is not integrated yet.

Use open-source software and available infrastructure. Recheck httpSMS free allowance and carrier terms at setup; no current pricing/stock/quotas were revalidated in this documentation review. Hardware, fabrication, infrastructure and SIM/data/SMS can still cost money. Keep credentials server-side and out of Git.

## Immediate next action

See the 22 November update at the top. The text below is the 14 November handoff.

User is leaving and continuing in another session. Read [Phase 1 resume handoff](../Phases/Phase%201/context.md) first. SDA/SCL use jumper wires. The latest pending instruction is to disconnect USB, replace/reseat SDA/SCL with a short pair, preserve the pin mapping, and reconnect with a fixed white card at 20 cm. The user has not confirmed doing this.

Capture startup and readings with the official ESP-IDF monitor; check the current computer/COM port first. Resolve intermittent communication before calibration. Do not add guessed offsets or scaling. Once stable, validate multiple known distances and only then integrate obstacle feedback.

## Navigation

- [Phase index](../Phases/README.md)
- [Phase 0 setup evidence](../Phases/Phase%200/context.md)
- [Phase 1 diagnostic details](../Phases/Phase%201/context.md)
- [Build tracker](build-tracker.md)
- [Parts and receipt status](parts-list.md)
- [Submission narrative](project-submission.html)
