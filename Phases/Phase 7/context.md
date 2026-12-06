# Phase 7 — Compact wearable integration

Planned: 13 November 2026 (Asia/Calcutta). Status: pending; no completion evidence recorded.

Turn the validated bench prototype into a battery-powered wrist device. Work is planned; final dimensions, PCB, battery design and runtime remain unvalidated.

## Requirements and work

### Purchase/context update — 6 December 2026

Only switch, case and straps remain pending per the user. Consolidate them at Robu.in: one KCD1-202-B 20A/12V DC switch, one empty ABS enclosure listed 100 × 48 × 70 mm, and two Pro-Range 30 cm × 20 mm fastening straps. Products total Rs 223 including GST; shipping to 400601 is unconfirmed. See [current order links and quantities](../../docs/order-list-2026-12-04.md#remaining-purchases--user-update-6-december-2026). These replace the previous Electronic Spices case/switch and ThinkRobotics straps. No Robu order is confirmed; other parts' receipt is not established by their removal from the pending list.

This is a forearm demonstration enclosure, with internal fit, full stack, cutouts and attachment unvalidated. Keep one shared INMP441 / MAX98357A / 4-ohm speaker path for API AI and live caregiver web-app calls over LTE/Wi-Fi. Firmware/backend live audio and echo handling remain implementation work. Reuse the existing charger and multimeter. No change to the completion evidence required below.

- [ ] Measure idle, sensing, vibration and LTE transmit consumption.
- [ ] Select protected LiPo dimensions/capacity and peak-current capability.
- [ ] Design charging, protection, power-path and regulators together.
- [ ] Finalise sensor orientation, modem, antenna clearance and GPIO allocation.
- [ ] Reserve accessible SOS and cancel/test controls; review the final-phase movement-check button mapping.
- [ ] Produce an electrical/mechanical layout and compact PCB design.
- [ ] Fabricate, assemble and test the PCB.
- [ ] Build an insulated case and adjustable strap.
- [ ] Measure dimensions, runtime, heat, charging behaviour and radio reception.
- [ ] Recheck local alerts and end-to-end LTE delivery after enclosure integration.

## Completion evidence

Demonstrate a self-contained battery-powered wrist prototype with measured fit/runtime and successful SOS delivery over LTE. Record enclosure effects on distance sensing and radio reception. Review the effect of the planned CSI receive mode on power before claiming runtime for that mode.

No waterproofing, clinical accuracy or production-readiness claim is established.

## Next phase

[Phase 8: final Wi-Fi CSI experiment](../Phase%208/context.md).
