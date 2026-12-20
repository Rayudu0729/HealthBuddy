# ESP-NOW modem gateway — ESP32 + A7672S ⇄ XIAO ESP32-S3 Plus

Research code (Arduino). **Not compiled or run on hardware yet.** Builds on [`../espnow-gps`](../espnow-gps/README.md): the same GNSS telemetry packet, plus commands so the XIAO can use the ESP32's A7672S for SMS, calls and HTTP.

```
A7672S --UART--> ESP32 (gateway) <--ESP-NOW ch 1--> XIAO ESP32-S3 Plus (client)
```

Wiring: [wiring.svg](wiring.svg). ESP32 ↔ A7672S is the wiring from the 19 Dec bench test (GPIO16 ← TXD, GPIO17 → RXD, 5 V supply about 2 A, common GND).

| Folder | Board | Role |
| --- | --- | --- |
| `esp32_gateway/` | ESP32 Dev Module | Owns the modem. Sends GNSS telemetry every 1 s, runs commands, replies with acks |
| `s3plus_client/` | XIAO_ESP32S3_PLUS (USB CDC On Boot: Enabled) | Prints telemetry, sends commands typed in the Serial Monitor |

`gps_packet.h` and `gw_proto.h` must be identical in both folders.

## Steps

1. Flash `s3plus_client`. Serial Monitor 115200 (line ending Newline). Copy the `CLIENT_MAC` line it prints into `esp32_gateway.ino`.
2. Flash `esp32_gateway`. Copy its MAC into `GATEWAY_MAC` in `s3plus_client.ino`, set `PHONE`, and reflash the client.
3. Type a key in the client's Serial Monitor.

| Key | Command |
| --- | --- |
| `i` | SIM, registration, signal |
| `s` | SMS to `PHONE` |
| `c` / `h` | call `PHONE` / hang up |
| `d` | HTTP GET `TEST_URL` |
| `o` / `x` | GNSS on / off |
| `g` | last location from telemetry |

## Protocol

- Telemetry: `BinduGpsPacket` (magic `0xB1`), gateway → client.
- `GwCmd` (magic `0xB2`, client → gateway) is retried up to 4 times, 400 ms apart, until the gateway answers.
- `GwAck` (magic `0xB3`) comes twice per command: `ACCEPTED`, then `OK` / `FAIL` / `BAD_ARG` / `MODEM_DOWN`. A retried `seq` replays the stored result and never runs twice.
- The gateway validates numbers (digits, optional leading `+`), SMS text (printable ASCII and newline) and URLs (no space or quote) before building any AT command.

## Limits

- Telemetry pauses while a modem command runs (SMS and HTTP can take up to 30 s). The client may report `[link] LOST` meanwhile.
- **No encryption or authentication.** Until `CLIENT_MAC` is set in the gateway, any nearby ESP-NOW device can trigger SMS and calls. Add an ESP-NOW LMK before carrying real alerts.
- `ATD<number>;` only dials. Call audio is not tested and the board has no audio path wired here.
- If a board later joins a Wi-Fi AP, ESP-NOW follows that AP's channel; both boards must stay on `ESPNOW_CHANNEL`.
- No fix, a silent modem and a dead link are all reported as *location unknown*, never as a position.
- AT sequences for SMS (`AT+CMGS`) and HTTP (`AT+HTTPACTION`) follow the SIMCom A76xx manuals; check them against the bench log from 19 Dec once the sketch runs.
