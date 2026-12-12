# LTE UART bench check

From this directory, with ESP-IDF loaded:

```powershell
idf.py -B build -DSDKCONFIG=build/sdkconfig -p COM17 build flash monitor
```

The default wiring is modem UART_RX to XIAO D6/GPIO43 and modem UART_TX to
D7/GPIO44. The diagnostic sends CR-terminated AT commands at 115200, 9600,
57600 and 921600 baud over UART1, and prints the received bytes in hex to
the USB console. On an AT reply it checks SIM, signal, registration and
PDP context 1 using the `jionet` APN.

Leave SOS released during startup. The diagnostic logs 20 samples of the
SOS input (GPIO2 by default) using the same internal pull-up as the main
firmware.

For an alternate pin order, set `LTE_CHECK_TX_GPIO=44` and
`LTE_CHECK_RX_GPIO=43` under **LTE bench diagnostic** in
`idf.py -B build -DSDKCONFIG=build/sdkconfig menuconfig`. Match the UART
wiring to that configuration before running it. Each boot drives only
the configured TX pin so that swapping the software configuration cannot
automatically drive the modem's TX line.
