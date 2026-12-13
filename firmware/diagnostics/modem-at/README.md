# modem-at — A7670C 4G modem AT diagnostic

Probes the modem, prints status, then bridges the USB console to the modem UART.

## Wiring (Seeed XIAO ESP32-S3 <-> Valetron A7670C breakout)

| XIAO pin | GPIO | Direction | Modem pin |
|---|---|---|---|
| D6 | 43 | ESP TX -> | UART_RX |
| D7 | 44 | ESP RX <- | UART_TX |
| GND | - | shared | GND |
| 3V3 | - | | VTRANS (logic level) |

Modem VBAT needs its own supply (~4 V, 2 A peaks). PWRKEY is not wired; press it ~1 s by hand.
UART1, 115200 8N1, no flow control. Console is USB-Serial-JTAG, so UART0 is unused.

## Build / flash

```
idf.py set-target esp32s3
idf.py build
idf.py -p COMx flash monitor
```

## Expected output

```
modem-at: probe  1/20: OK
modem-at: MODEM> ATI
modem-at: MODEM< Manufacturer: SIMCOM INCORPORATED ...
modem-at: SIGNAL: rssi=17 -> -79 dBm
modem-at: CEREG: stat=1 -> registered, home network
```

If no `OK` after 20 tries, a hint list is printed and passthrough starts anyway.
Then type `AT` + Enter in the monitor; the modem reply is echoed.

## AT commands used

| Command | Meaning |
|---|---|
| ATE1 | Enable command echo |
| ATI | Modem identification / firmware |
| AT+CPIN? | SIM status (`READY` = OK) |
| AT+CSQ | Signal: rssi 0-31 -> -113+2*rssi dBm, 99 = unknown |
| AT+CREG? | 2G/3G registration: 0 none, 1 home, 2 searching, 3 denied, 5 roaming |
| AT+CEREG? | LTE registration, same stat codes |
| AT+COPS? | Current operator |
