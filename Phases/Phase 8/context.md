# Phase 8 — Final phase: Wi-Fi CSI room-motion experiment

Status: planned, last; not started. Overview: [current-status](../../docs/current-status.md).

Goal: detect movement in a monitored area with an extra stationary CSI ESP32 and vibrate the watch, with a button check for recent movement. Claim only "movement detected in the monitored area", never that someone entered, who, or that a path is clear.

## Setup

Existing router → extra stationary ESP32 (CSI) → authenticated local Wi-Fi message → watch → DRV2605L. No internet or SMS needed; watch Wi-Fi must be on. Extra board not ordered.

## Behaviour

| State | Response |
| --- | --- |
| New confirmed motion | Distinct vibration (filtered, rate-limited) |
| Button check, recent event | Movement pattern |
| Button check, none recent | Separate "no recent movement" acknowledgement; never "room empty" |
| Offline, stale, calibrating, fault | Distinct "unavailable"; never reuse the no-event response |
| Reboot/reconnect | Refresh session; reject stale/replayed events |

Starting values (untuned): 3 short pulses, 30 s recent window, 10 s cooldown, 5 s heartbeat, unavailable after 15 s. Use the non-SOS cancel/test button via an explicit mode; SOS stays reserved. Event recency is separate from node health.

## Work

- Confirm router/ESP32 compatibility; run Espressif's [ESP-CSI](https://github.com/espressif/esp-csi) example first; calibrate in the room.
- Add local messaging with heartbeat, event-age check and dedupe; integrate the vibration and button states.
- Measure power and check SOS/obstacle stay responsive.
- Evidence: empty room, entry/exit, wearer alone, door, multiple people, off-doorway motion; report counts, misses, false alerts, latency.

Out of scope: direction, identity, full-room coverage, guaranteed obstacle avoidance.
