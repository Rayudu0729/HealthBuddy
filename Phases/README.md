# Bindu phases

Latest status: [current-status.md](../docs/current-status.md). Phases 2–7 map to build-tracker Steps 3–8;

| Phase | Status | Context |
| --- | --- | --- |
| 0: tools and board boot | Done | [context.md](Phase%200/context.md) |
| 1: sensor bring-up | VL53L1X ranges but ~32 % short; calibration on hold | [context.md](Phase%201/context.md) |
| 2: local safety and obstacle | Fall + SOS shown on bench; obstacle/stand-up code compile-only | [context.md](Phase%202/context.md) |
| 3: backend and dashboard | Implemented, tests pass; not deployed | [context.md](Phase%203/context.md) |
| 4: deployment and SMS | Deploy files written; nothing deployed | [context.md](Phase%204/context.md) |
| 5: LTE operation | A7672S arrived 16 Dec, wiring drawn, untested | [context.md](Phase%205/context.md) |
| 6: removal detection | Strap sensor code written, parts received, bench test pending | [context.md](Phase%206/context.md) |
| 7: compact wearable | Deferred; forearm demo first | [context.md](Phase%207/context.md) |

Received parts and passing builds do not imply working integrations. GNSS and display remain deferred extensions; ML trends will run server-side only, after the hackathon; the fall model ([ml/fall](../ml/fall/README.md)) is the one model on the watch.
