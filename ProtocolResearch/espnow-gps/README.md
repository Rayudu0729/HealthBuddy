# ESP-NOW GPS link — ESP32 → XIAO ESP32-S3 Plus

Research code (Arduino). The ESP32 reads its location from the A7672S module's GNSS and sends it to the XIAO ESP32-S3 Plus over ESP-NOW once a second. **It hasn't been compiled or run on hardware yet.**

```
A7672S GNSS --UART--> ESP32 --ESP-NOW (2.4 GHz, ch 1)--> XIAO ESP32-S3 Plus --USB--> Serial Monitor
```

| Folder | Board | Role |
| --- | --- | --- |
| `esp32_gps_sender/` | ESP32 Dev Module | Polls `AT+CGPSINFO`, sends `BinduGpsPacket` |
| `s3plus_receiver/` | XIAO_ESP32S3_PLUS | Receives, checks CRC, counts lost packets, prints a maps link |

`gps_packet.h` holds the packet format. Keep the copies in both folders identical.

## Wiring (ESP32 ↔ A7672S board)

| ESP32 | A7672S board |
| --- | --- |
| GPIO16 (RX2) | TXD |
| GPIO17 (TX2) | RXD |
| GND | GND |
| — | VCC from its own supply (use the voltage printed on your board; it needs about 2 A peaks) |
| optional GPIO | PWRKEY (set `MODEM_PWRKEY_PIN`; otherwise press the board's power key by hand) |

- Check that the board's UART runs at 3.3 V logic. If it is 5 V TTL, use a level shifter on the board's TXD line.
- The **GNSS antenna** goes on the GNSS connector, not LTE, and it needs a view of the sky. A first fix can take several minutes.
- GNSS doesn't need a SIM card. Fit a SIM only if you want the `AT+CSQ` cell signal.

## Steps

1. Install Arduino IDE with the **esp32 by Espressif** core (2.x or 3.x).
2. Flash `s3plus_receiver` (board XIAO_ESP32S3_PLUS, *USB CDC On Boot: Enabled*). Open Serial Monitor at 115200 and copy the printed `RECEIVER_MAC` line.
3. Paste it into `esp32_gps_sender.ino`. The default broadcast address also works, but gives no delivery ACK.
4. Flash `esp32_gps_sender` (board ESP32 Dev Module) and watch both serial monitors.

## Expected output

The output lines below are illustrative.

Sender:
```
[modem] AT OK
[gnss] AT+CGNSSPWR=1 -> OK
#12 NO FIX (location unknown) | modem ok gnss on csq -79dBm | send queued (ok 12 fail 0)
```
Receiver:
```
[link] UP
#40 from 24:6F:28:..:..:.. rssi -48 dBm | FIX 18.520430,73.856743 alt 560.2m ... | https://maps.google.com/?q=...
[link] LOST - no valid packet for 3000 ms (last location is stale)
```

## Packet (`BinduGpsPacket`, 38 bytes, little-endian, packed)

magic `0xB1`, version `1`, flags (modem ok / GNSS on / fix valid), cell dBm, seq, uptime, lat/lon ×1e7, altitude cm, speed km/h×10, course °×10, UTC date `ddmmyy`, UTC `hhmmss`, CRC16-CCITT.

## Notes and limits

- Both boards must use the same Wi-Fi channel (`ESPNOW_CHANNEL`). If a board later joins a Wi-Fi AP, ESP-NOW follows that AP's channel.
- "No fix" and "modem not responding" are reported as **location unknown**, never as a position. The receiver flags the link as lost after 3 s.
- Packets are not encrypted. Add an ESP-NOW LMK (`peer.encrypt`) before carrying real user data.
- `AT+CGPSINFO` format follows the SIMCom A76xx GNSS app note. The parser also accepts decimal degrees, which some firmware prints. Check it against a real reply.
- The callback signatures are guarded for ESP-IDF 4.4 / 5.x / 5.5+ (Arduino core 2.x / 3.0–3.2 / 3.3+).
