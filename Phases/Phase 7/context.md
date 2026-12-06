# Phase 7 — Compact wearable integration

Planned: 13 November 2026 (Asia/Calcutta). Status: pending; no completion evidence recorded.

**Code update — 6 December 2026 (evening):** 
Direction for the deadline: a forearm demo using the parts already ordered. The compact PCB is deferred. MAX30102 and a mini rocker switch were ordered from Robocraze. Audio firmware is written (INMP441/MAX98357A I2S, hold-to-talk AI, double-tap call, optional wake word) and builds, but the parts have not arrived. Battery ADC needs an external 2×100k divider. Back-pad GPIO numbers need checking on the board.

Turn the validated bench prototype into a battery-powered wrist device. Work is planned; final dimensions, PCB, battery design and runtime remain unvalidated.

## Requirements and work

### Purchase/context update — 6 December 2026

**Latest handoff:** user rejected the split watch/strap-pod concept and wants everything in one small watch case, reusing non-cancellable orders. Hold the old Robu enclosure and replacement modem/battery purchases; exact non-cancellable items remain unidentified. User requested assistant-designed PCB work to save external design fees, but no electrical schematic, routing, Gerbers or validated compact BOM exists yet. The latest instruction is to save context and push.

Read [compact-watch research and PCB handoff](../../docs/compact-watch-findings-2026-12-06.md) before any new design/order. Earlier 25–30 mm single-case thickness was too optimistic. A conditional 58 × 54 × 40 mm four-layer footprint study does not establish complete fit: antenna clearance, actual board envelopes, connectors, buttons and power design remain unresolved. A carrier PCB cannot shrink the 64.2 × 42 mm Valetron board. Preserve purchased modules for functional development; compact integration may need replacements. Cost allowances are estimates, not quotes/minimums: carrier Rs 1,500–3,000; integrated initial attempt Rs 8,000–20,000 excluding paid design. No new bench evidence or phase completion.

Earlier remaining-purchase proposal (now on hold for mechanical review): only switch, case and straps were pending per the user. Robu alternatives were one KCD1-202-B 20A/12V DC switch, one empty ABS enclosure listed 100 × 48 × 70 mm, and two Pro-Range 30 cm × 20 mm fastening straps. Products total Rs 223 including GST; shipping to 400601 is unconfirmed. See [historical order links and quantities](../../docs/order-list-2026-12-04.md#remaining-purchases--user-update-6-december-2026). No Robu order is confirmed; other parts' receipt is not established by their removal from the pending list.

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
