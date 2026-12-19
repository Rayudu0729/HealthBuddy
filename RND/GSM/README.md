# RND/GSM — XIAO ESP32-S3 Plus + A7672S only

A reduced ESP-IDF test project with just the XIAO ESP32-S3 Plus, the A7672S LTE/GNSS board and an SOS button. All other board parts are removed. **It has not been compiled or run on hardware yet.** No ESP-IDF was available on the PC where it was written.

| Action | What happens |
| --- | --- |
| Boot | Modem bring-up (AT, SIM, network, data context, GNSS on), then one `HEARTBEAT` POST |
| SOS short press | `POST /api/v1/events` type `SOS` (adds lat/lon if the GPS fix is < 10 min old), SMS to the caregiver with a maps link, then a call to the caregiver |
| SOS hold ≥ 2 s | Hang up (`AT+CHUP`) |
| Incoming call | Answered only when the caller ID matches the caregiver number (last 10 digits) |
| Background | `AT+CGNSSINFO` every 30 s, `HEARTBEAT` every 10 min |

With the backend set, the caregiver gets two SMS on SOS: one sent by the backend (httpSMS) and one sent directly by the modem. Turn off `SOS: send SMS` in menuconfig to keep only the backend SMS.

## Wiring

Diagram: [wiring.svg](wiring.svg)

| XIAO ESP32-S3 Plus | A7672S board |
| --- | --- |
| D6 / GPIO43 (TX) | RXD |
| D7 / GPIO44 (RX) | TXD |
| 5V (USB bench only) | VCC |
| GND | GND |
| D1 / GPIO2 | SOS button to GND |
| optional GPIO | PWRKEY (set `Modem PWRKEY GPIO`; otherwise press the board's power key) |

- Fit the LTE antenna and the GNSS antenna (GNSS needs a view of the sky; a first fix can take minutes).
- 19 Dec bench: this board gave 0 UART bytes through the XIAO when fed from the LiPo BAT pad, but worked on a plain ESP32 with 5 V on VCC. This project uses the 5 V VCC feed.

## Build and flash

```
cd RND/GSM
idf.py set-target esp32s3
idf.py menuconfig      # "Bindu GSM": caregiver number, backend URL, device token, pins
idf.py build
idf.py -p COMx flash monitor
```

The caregiver number, backend URL and device token are saved only in the git-ignored `sdkconfig`. Never put them in `sdkconfig.defaults`.

The backend URL must be reachable from the mobile network (a public IP or domain), not `localhost`. Plain `http://` is the safest choice. HTTPS depends on the modem firmware.

## Files

| File | What |
| --- | --- |
| `main/main.c` | Button, SOS flow, GPS cache, heartbeat |
| `main/modem.c` | A7672S AT driver: bring-up, SMS, call, `AT+HTTP` POST, GNSS, network clock |
| `main/gnss_info.c` | `AT+CGNSSINFO` parser (copy of `firmware/components/gps/gnss_info.c`) |
| `main/Kconfig.projbuild` | Pins, APN, number, backend, token, feature switches |
