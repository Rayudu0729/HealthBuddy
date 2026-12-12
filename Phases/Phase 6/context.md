# Phase 6 — Watch-removal detection

Status: strap sensor code written; reed switch and magnets received, bench test pending. Overview: [current-status](../../docs/current-status.md).

## Done

- Reed-switch strap sensor (default GPIO4/D3, pull-up, state stable 3 s before reporting) and backend STRAP_OPEN alert with SMS.

## Open

- It detects strap opening only, not removal of a closed band; skin-contact sensing is not planned.
- Worn/removed/unknown states, a charging/intentional-removal mode and a worn-again update.
- Trials: removal, refit, loose strap, brief contact loss, disconnected sensor, reconnect without duplicate alerts. Missing heart rate alone never means removal.

Next: [Phase 7](../Phase%207/context.md).
