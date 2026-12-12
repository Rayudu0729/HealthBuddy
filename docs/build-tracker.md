# Bindu — Build plan and pending work

Last reviewed: 13 November 2026. Latest physical evidence is 13 November: the standalone diagnostic builds/flashes and ranges, but measured accuracy and intermittent I2C faults remain unresolved. See the Phase 1 resume handoff; the proposed short-jumper replacement is not yet confirmed. Overview: [current status](current-status.md).

Execution tracker for Bindu, our standalone 4G safety and accessibility watch. `[x]` = confirmed complete; `[ ]` = pending. Ordering a part does not mean it has arrived or passed testing.

## 1. Current position

- [x] Project name: Bindu — Standalone Safety and Accessibility Wearable.
- [x] Initial controller and motion sensor ordered; all eight items in the latest shopping list ordered (user-confirmed).
- [x] Firmware scaffold in the repository.
- [x] Frontend, backend, deployment and SMS approach selected.
- [x] Submission HTML and PDF prepared.
- [x] All ten initial-list parts received and soldered (user report, 1 November 2026), superseding the 27 October exceptions.
- [ ] Verify invoice quantities, exact variants and physical condition of all parts.
- [x] Build, flash and boot Bindu firmware on the XIAO ESP32-S3 Plus (27 October 2026; user-provided serial log).
- [ ] Demonstrate real sensor readings and local alerts.
- [ ] Implement backend, dashboard and caregiver notifications.
- [ ] Complete standalone LTE operation and compact watch integration.

VL53L1X acknowledgement, ID 0xEACC and ranging are demonstrated in a separate local diagnostic; distance accuracy checks fail and intermittent I2C read errors remain. Main firmware sensor/connectivity stubs still need integration. Final dimensions and battery runtime are unmeasured. Evidence and next step: [Phase 1 context](../Phases/Phase%201/context.md).

## 2. Ordered hardware

All items are user-confirmed ordered; quantities are as requested, so confirm against invoices. All ten reported received and soldered as of 1 November 2026. Prices and delivery dates not recorded. The XIAO passed initial build/flash/boot and PSRAM checks; other peripheral tests are pending; VL53L1X accuracy validation is incomplete.

| Item | Requested quantity | Ordered | Received | Tested | Purpose |
| --- | --- | --- | --- | --- | --- |
| XIAO ESP32-S3 Plus — HUBTRONICS | 1 | [x] | [x] | [x] | Main controller; initial boot and memory checks passed |
| MPU6050 — Quartz Components | 1 | [x] | [x] | [ ] | Motion and gesture experiments |
| VL53L1X — Robokits | 1 | [x] | [x] | [ ] | ID and ranging demonstrated; accuracy validation incomplete |
| Adafruit DRV2605L driver — DigiKey India | 1 | [x] | [x] | [ ] | Vibration motor control |
| Coin vibration motor — Robocraze | 1 | [x] | [x] | [ ] | Tactile alerts |
| Active buzzer module — Robocraze | 1 | [x] | [x] | [ ] | Audible alerts |
| 830-point breadboard — Robocraze | 1 | [x] | [x] | [ ] | Bench wiring |
| M-M / M-F / F-F jumper set — Robocraze | 1 set | [x] | [x] | [ ] | Prototype connections |
| 40-pin male header strips — Robocraze | 2 strips | [x] | [x] | [ ] | Board connections |
| 6 × 6 mm pushbuttons, 5 mm height — ThinkRobotics | 1 pack of 2 | [x] | [x] | [ ] | SOS and cancel/test controls |

Existing equipment: mobile charger labelled 5 V / 3 A and a cable. USB data verified by flashing on local COM17. Solder quality/continuity not independently checked. Multimeter and wrist mounting materials still need checking.

These breakouts support bench testing and a temporary wrist mockup. Final watch size needs a separate PCB, battery, antenna and enclosure fit review. See [parts-list.md](parts-list.md) for the order/receipt record; don't order duplicates.

## 3. Build sequence

The [phase roadmap](../Phases/README.md) records requirements and completion evidence for Phases 0–7. Phases 0–1 retain their evidence; later phases are planned.

First local demo: physical SOS button, real motion/distance readings, vibration and sound. Next, connect events to the caregiver dashboard and SMS route. The standalone milestone is event delivery over the watch's LTE with watch Wi-Fi disabled.

### Step 1 — Receive, inspect and prepare

- [ ] Record received boards, exact variants, quantities and damage.
- [x] USB data cable demonstrated; soldering reported complete.
- [ ] Confirm multimeter access and continuity/supply checks.
- [x] ESP-IDF v5.5.6 activated locally; XIAO detected on COM17.
- [x] Boot verified with 16 MB flash and 8 MB octal PSRAM; SPI SRAM memory test passed.
- [ ] Finalise GPIO allocation and make a pin/wiring diagram before connecting peripherals.
- [ ] Check every module's supply voltage and I2C/UART logic levels.

Evidence: on 27 October 2026, user-provided build/serial output showed ESP-IDF v5.5.6, firmware revision `9c8b2c4`, 16 MB flash, 8 MB PSRAM, `SPI SRAM memory test OK`, `BinduOS started` and `Bindu ready`. This verifies initial boot only, not sensor operation, long-term stability or alert delivery. `Returned from app_main()` is expected after the background tasks are created.

### Step 2 — Test each component separately

- [ ] Read stable MPU6050 acceleration and gyroscope samples.
- [x] Read VL53L1X distance and validity/status values in the separate diagnostic.
- [ ] Resolve VL53L1X under-reading at known distances and intermittent I2C errors; validate accuracy and sustained operation.
- [ ] Operate the coin motor through DRV2605L with a suitable supply and configuration.
- [ ] Test buzzer control and both buttons.
- [ ] Record wiring and component test results.

Evidence: logged real readings and repeatable output/button tests. Never drive the motor directly from a GPIO or assume a module accepts 5 V logic.

### Step 3 — Implement local watch behaviour

- [ ] Physical SOS with debounce and clear feedback.
- [ ] Cancel/test control with distinct feedback patterns.
- [ ] Obstacle scanning with distance-based vibration and optional sound.
- [ ] Distinct activation/deactivation feedback and a deliberate exit action.
- [ ] Test the intended interaction: forearm raised, sensor facing forward, then wrist bend.
- [ ] Log false activations during ordinary movement and tune the gesture.
- [ ] Evaluate motion-based fall detection with controlled recordings and a cancel window.

A watch-mounted MPU6050 senses watch movement; bending the hand while the watch stays still may need an additional wrist sensor (an experiment, not a confirmed capability). A single forward-facing distance sensor has coverage and material/lighting limits. Obstacle assistance supplements existing mobility aids.

Evidence: a recorded local demo plus a written list of missed detections, false triggers and sensor limitations. Use supervised obstacle tests and controlled fall simulations; don't ask people to fall.

### Step 4 — Backend and caregiver dashboard

- [ ] Agree on event IDs, timestamps, payloads and device identities.
- [ ] Node.js + TypeScript + Express API and PostgreSQL persistence.
- [ ] Device authentication, caregiver sign-in and device ownership checks.
- [ ] React + TypeScript + Vite dashboard with SSE updates.
- [ ] Show SOS, experimental fall events, connectivity, last update and alert history.
- [ ] Caregiver acknowledgement; distinguish stale/unknown from current state.
- [ ] Durable SMS outbox, deduplication and bounded retries.
- [ ] Start with mock telemetry and a fake SMS adapter; label mock data clearly.

Evidence: authenticated event ingestion, persistent alert history, live dashboard updates and acknowledgement using test data.

### Step 5 — Connect httpSMS and deploy

```text
Watch (Wi-Fi initially; LTE for standalone milestone)
  -> HTTPS backend on existing Kubernetes VM
  -> httpSMS API
  -> dedicated Android gateway phone with internet and SMS-capable SIM
  -> caregiver SMS
```

- [ ] Arrange and configure the Android gateway phone and SIM.
- [ ] Configure httpSMS credentials on the server only.
- [ ] Record current service quota and carrier SMS allowance before real tests.
- [ ] Separate API acceptance, handset send/delivery and caregiver acknowledgement.
- [ ] Confirm Kubernetes access, ingress/TLS, persistent storage and backups.
- [ ] Containerise frontend, API and SMS worker and deploy.
- [ ] Test backend, gateway-phone and network outages without duplicate alert storms.

The gateway phone stays with the team; the wearer needs no nearby phone. Remote delivery depends on internet, backend and gateway; local obstacle vibration must continue without them. Direct modem SMS is a later fallback.

Evidence: one button event produces a stored alert, dashboard update and caregiver SMS, with measured latency and failure behaviour.

### Step 6 — Standalone 4G

- [ ] Select and order a documented LTE dev board after checking bands, UART levels and power.
- [ ] Match LTE antenna, RF connector/cable and activated data SIM.
- [ ] Regulated supply sized for documented transmit-current peaks.
- [ ] Cellular AT-command integration, HTTPS and reconnect behaviour.
- [ ] Queue/retry events across connectivity loss with deduplication.
- [ ] Demonstrate SOS-to-caregiver delivery with watch Wi-Fi disabled.

The A7670C-LASS arrived with its FPC antenna and is out of service after a reversed battery connection; see [Phase 5](../Phases/Phase%205/context.md) for bench results and replacement requirements. Don't power the modem from the XIAO's 3.3 V pin or assume all modem boards accept the same supply voltage. The dev board is for integration testing; final wrist packaging is a later gate.

### Step 7 — Watch-removal detection

- [ ] Evaluate insulated contact-pad experiments and/or strap-open sensing; select the final sensor on evidence.
- [ ] Confirm removal only after a delay; test loose straps and brief contact loss.
- [ ] Caregiver-approved charging/removal handling.
- [ ] Worn-again update; show worn/removed/unknown states.
- [ ] Test notification behaviour during network loss and reconnection.

Missing heart-rate readings alone must not be read as confirmed removal. The reed switch and magnets for the strap-open test have arrived.

### Step 8 — Compact wearable

- [ ] Measure idle, sensing, vibration and LTE transmit power.
- [ ] Select protected LiPo capacity, dimensions and peak-current capability.
- [ ] Design charging, protection, power-path and regulators together.
- [ ] Select final modem, antennas and sensor orientation before PCB layout.
- [ ] Mechanical layout with battery space, antenna clearance and accessible buttons.
- [ ] Design, fabricate, assemble and test the compact PCB.
- [ ] 3D-printed case and adjustable strap; insulate all wrist-facing conductors.
- [ ] Test fit, heat, charging, radio reception and actual runtime.

Evidence: a self-contained battery-powered wrist prototype, measured dimensions/runtime and successful LTE alert delivery. Don't claim waterproofing, medical accuracy or production readiness without validation.

## 4. Still pending to source, confirm or arrange

| Pending item | Decision depends on |
| --- | --- |
| LTE modem dev board, antenna, RF cable, watch data SIM | Board docs, network bands, power and UART compatibility |
| Android phone with httpSMS app, internet and SMS-capable SIM | Gateway availability and account setup |
| Multimeter and soldering equipment | Check existing team/lab equipment first |
| Temporary wrist strap, mount and insulated contact materials | Prototype dimensions and removal experiments |
| Additional wrist-bend sensor, if required | IMU gesture test results |
| Final removal/strap sensor | Contact reliability experiments |
| Protected LiPo, charger, power-path, regulators, connectors | Measured current and final mechanical layout |
| Compact PCB, assembly, case, final strap | Electrical and mechanical design review |

Don't buy the final battery or generic charger/boost modules as a complete power solution before this review.

## 5. Later extensions

- [ ] GNSS/location sharing after confirming modem GNSS capability.
- [ ] Wrist vitals after optical placement and signal-quality tests.
- [ ] Telugu/Hindi voice after microphone, audio and interaction design decisions.
- [ ] Display, if useful within space and power budget.

Outside the first core demo; no confirmed hardware orders here.

## 6. Cost and demonstration rules

- Open-source application software and the existing Kubernetes VM.
- httpSMS within the free allowance; verify current limits at setup.
- Track hardware, fabrication, SIM/data, carrier SMS and infrastructure costs separately.
- No credentials in Git, browser code or public documents.
- Label simulated events and mock readings in the dashboard and presentation.
- Capture a short demo, wiring diagram, test evidence and known limitations for submission.
- Update this file as parts arrive and milestones are demonstrated.

## 7. Immediate next action

Calibration-settings diagnostic flashed locally: `offset=0 mm, xtalk=0`. The latest 6.7–7.5 cm excerpt has no confirmed target distance. Collect five readings at each of 10, 20 and 50 cm with unchanged code and a reproducible setup; capture any `I2C_DIAG` failure details; add no arbitrary corrections. Continue at [Phase 1 context](../Phases/Phase%201/context.md); [Phase 0](../Phases/Phase%200/context.md) preserves the setup/boot milestone.
