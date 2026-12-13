# XIAO ESP32-S3 Plus pad finder

## Before touching the board

Remove USB and battery, then remove the board from the breadboard. Disconnect all
peripherals and wires. Reconnect only USB. Flashing replaces the running app.
With ESP-IDF v5.5.6 activated in this directory, run

    idf.py -B build build
    idf.py -B build -p COM17 flash
    ./capture.ps1 -Port COM17 -Seconds 1200

The script appends timestamped lines to D:\Bindu\pad-finder\pad-finder.log. Use `-LogName recheck.log` to capture a recheck separately.
Close other monitors first. Reset with no probe attached if the boot log was missed.
Creating stop.capture in the log folder during capture closes the port early.

Wait for READY. Only probe while this diagnostic is running. The ROM and previous
firmware can drive pins during boot. Stop and remove the wire before any reset.
Use the header GND pin as the sole jumper source. Touch one verified GPIO for
about half a second and lift. Check for a matching release before continuing.
Skip any contact obscured by headers or too narrow for the tip. Never slide the wire.

Avoid VUSB, 3V3, BAT, EN, USB D+/D-, the square pad, connector tabs, unknown pads,
D2/GPIO3, GPIO0, 19/20, 26–37 and 45/46. Never probe the fine-pitch connector.
The app uses only input pull-ups on the fixed scan list and USB Serial/JTAG for logs.
It reads every 20 ms and reports changes, initial lows and simultaneous lows.
A boot low can indicate an onboard load. D16 also serves ADC_BAT.
A second simultaneous low warrants checking for a bridge before continuing.
GPIO14–18 and 47–48 are monitored for unexpected hits without assuming exposed pads.

## Back map

Hold the back facing you with USB-C up. Rows count from USB-C. The small edge
contacts sit between the full-size header pins. Center row 2 is GND and EN.
Row 4 is USB data. Skip both rows. The four JTAG contacts duplicate edge signals.

[Seeed back diagram](https://files.seeedstudio.com/wiki/SeeedStudio-XIAO-ESP32S3/img/XIAO_ESP32-S3_Plus_back_pinout.png)
and [Plus table](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/#xiao-esp32-s3-plus-back)
supply the expected columns. Only a recorded touch confirms a position on this board.

| Position | Expected GPIO | Seeed | Bench observation |
|---|---:|---|---|
| Header D6, bottom right | 43 | D6 | Confirmed |
| Header D7, bottom left | 44 | D7 | GPIO44 only on the final post-repair retry |
| Right edge between D0 and D1 | 38 | D11 | Confirmed independently |
| Left edge between D8 and D7 | 11 | D19 | GPIO11 only after solder removal |
| Center row 1 left, MTDO | 40 | D13 | Confirmed independently |
| Center row 1 right, MTDI | 41 | D14 | Confirmed independently |
| Center row 3 left, MTCK | 39 | D12 | Confirmed independently |
| Center row 3 right, MTMS | 42 | D15 | Confirmed independently on retry |
| Right edge between D1 and D2 | 39 | D12 | Untested |
| Right edge between D2 and D3 | 40 | D13 | Untested |
| Right edge between D3 and D4 | 41 | D14 | Untested |
| Right edge between D4 and D5 | 42 | D15 | Two attempts inconclusive. Capture stopped without a hit. |
| Right edge between D5 and D6 | 10 | D16 | Confirmed after solder removal |
| Left edge between D10 and D9 | 13 | D17 | Confirmed after solder removal |
| Left edge between D9 and D8 | 12 | D18 | Confirmed after solder removal |

## Integration

Before solder removal, D7 and D19 went low together. The powered-off meter
read 0.12 ohm between them. After solder removal the meter read OL with a
0 ohm probe baseline, and D7 and D19 each produced independent hits. D7
needed a retry. The D8/D18 and D10/D17 pairs and both D7 and D19 to GND
also read OL. All candidates started HIGH after the ESP-IDF v5.5.6 rebuild
and flash. See D:\Bindu\pad-finder\recheck-summary.txt for the full results.

Use D11/GPIO38 for amp DIN, D19/GPIO11 for Call/AI and D18/GPIO12 for MPU INT.
GPIO38 was touch-confirmed before the repair and started HIGH after it.
Reserve D6 and D7 for LTE. GPIO39 and GPIO40 are optional GPS pins.
