# Phase 7 — Compact wearable integration

Status: deferred. Current plan is a forearm demo from parts on hand ([current-status](../../docs/current-status.md)). Compact-watch summary: [findings](../../docs/compact-watch-findings-2026-12-06.md).

## Done (forearm demo firmware, untested)

- Audio firmware: INMP441/MAX98357A I2S, hold-to-talk AI, double-tap call, optional wake word. One mic/amp/speaker serves AI and caregiver web-app calls.
- Battery ADC needs an external 2×100k divider. Back-pad GPIO numbers need checking on the board.
- Night mode (SNTP, 22-06 IST) and optional light sleep (`tools/sdkconfig.sleep`) are coded and build; measure real current and check the MPU motion wake on hardware before relying on them.
- MAX30102 and mini rocker switch ordered 6 Dec and received ([orders](../../docs/order-list-2026-12-04.md)).

## Open

- Case, strap, battery and charging for the forearm demo: check fit, antenna clearance, charging isolation and battery lead. The Robu box is not bought.
- Compact phase: single small case, custom PCB (not started), measured runtime, RF and fit.
- Measure idle/sensing/vibration/LTE consumption; echo control for simultaneous calls.
- Evidence: battery-powered wrist prototype with measured fit/runtime and SOS over LTE. No waterproofing or production-readiness claims.

Next: [Phase 8](../Phase%208/context.md).
