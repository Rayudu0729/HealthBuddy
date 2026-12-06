# Phase 5 — Standalone LTE operation

Status: firmware written, compile-only; modem not arrived. Overview: [current-status](../../docs/current-status.md).

## Done

- A7670C AT-command HTTP transport (UART D6/D7 = GPIO43/44, APN jionet, selected in Kconfig) with the NVS event queue.

## Open

- Modem (Valetron A7670C-LASS, ordered 4 Dec) and data SIM; use the battery input, never XIAO 3V3, and check peak current.
- Verify UART levels and GPIO allocation.
- Over LTE, voice, calls and prompt downloads do not work (Wi-Fi only).
- Keep SOS and local feedback responsive during modem work; distinguish queued, uploaded and delivered.
- Evidence: Wi-Fi off, SOS → LTE → backend → gateway → SMS, with latency and supply stability.

Direct modem SMS is a later optional fallback. Next: [Phase 6](../Phase%206/context.md).
