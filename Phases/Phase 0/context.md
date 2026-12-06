# Phase 0 — Development setup and first board boot

Status: done (27 October 2026). Overview: [current-status](../../docs/current-status.md).

## Done

- XIAO ESP32-S3 Plus enumerates over USB (COM17 on the test PC); 16 MB flash, 8 MB octal PSRAM, memory test OK.
- ESP-IDF v5.5.6 installed; `hello_world` and the Bindu firmware built, flashed and reached `Bindu ready`. `Returned from app_main()` after that is expected (FreeRTOS tasks keep running).
- All initial parts received and soldered by 1 November ([parts](../../docs/parts-list.md)).

## Environment

Run board commands on the machine the board is plugged into; check the COM port after reconnecting.

```powershell
. 'C:\Espressif\tools\Microsoft.v5.5.6.PowerShell_profile.ps1'
cd firmware
idf.py -B build-demo build
idf.py -B build-demo -p COM17 flash monitor   # exit with Ctrl+]
```

IDF paths differ per computer (e.g. `D:\Bindu\.espressif\v5.5.6\esp-idf` on the test PC, `C:\esp\v5.5.6\esp-idf` here).

## Decisions

- Controller stays the XIAO ESP32-S3 Plus; camera excluded.
- Stack: C/ESP-IDF/FreeRTOS firmware; React/Vite app; Node/Express/PostgreSQL/SSE backend; alerts via httpSMS.

Milestones: [build tracker](../../docs/build-tracker.md). Next: [Phase 1](../Phase%201/context.md).
