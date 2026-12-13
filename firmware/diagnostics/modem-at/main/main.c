// A7670C modem AT diagnostic: probe, status queries, then USB console <-> modem passthrough.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/uart.h"
#include "driver/usb_serial_jtag.h"
#include "driver/usb_serial_jtag_vfs.h"
#include "esp_log.h"

#define TAG "modem-at"

#define MODEM_UART   UART_NUM_1
#define MODEM_TX_PIN 43  // XIAO D6 -> modem UART_RX
#define MODEM_RX_PIN 44  // XIAO D7 <- modem UART_TX
#define MODEM_BAUD   115200
#define RX_BUF       2048
#define REPLY_MAX    1024

static int modem_read(uint8_t *buf, size_t len, int ms)
{
    return uart_read_bytes(MODEM_UART, buf, len, pdMS_TO_TICKS(ms));
}

static void modem_send(const char *cmd)
{
    uart_write_bytes(MODEM_UART, cmd, strlen(cmd));
    uart_write_bytes(MODEM_UART, "\r\n", 2);
}

// Send cmd, collect reply until OK/ERROR or timeout. Returns 1 OK, 0 ERROR, -1 timeout.
static int at_cmd(const char *cmd, char *reply, size_t reply_sz, int timeout_ms)
{
    size_t n = 0;
    reply[0] = 0;
    uart_flush_input(MODEM_UART);
    modem_send(cmd);
    TickType_t end = xTaskGetTickCount() + pdMS_TO_TICKS(timeout_ms);
    while (xTaskGetTickCount() < end && n < reply_sz - 1) {
        int r = modem_read((uint8_t *)reply + n, reply_sz - 1 - n, 100);
        if (r > 0) {
            n += r;
            reply[n] = 0;
            if (strstr(reply, "\r\nOK\r\n")) return 1;
            if (strstr(reply, "ERROR")) return 0;
        }
    }
    return -1;
}

static void log_reply(const char *reply)
{
    char *copy = strdup(reply);
    if (!copy) return;
    char *save = NULL;
    for (char *line = strtok_r(copy, "\r\n", &save); line; line = strtok_r(NULL, "\r\n", &save)) {
        ESP_LOGI(TAG, "MODEM< %s", line);
    }
    free(copy);
}

static void interpret_csq(const char *reply)
{
    const char *p = strstr(reply, "+CSQ:");
    int rssi, ber;
    if (!p || sscanf(p, "+CSQ: %d,%d", &rssi, &ber) < 1) return;
    if (rssi == 99) ESP_LOGI(TAG, "SIGNAL: rssi=99 -> unknown / not detectable");
    else ESP_LOGI(TAG, "SIGNAL: rssi=%d -> %d dBm", rssi, -113 + 2 * rssi);
}

static void interpret_reg(const char *reply, const char *tag, const char *name)
{
    const char *p = strstr(reply, tag);
    int n, stat;
    if (!p || sscanf(p + strlen(tag), " %d,%d", &n, &stat) != 2) return;
    const char *s;
    switch (stat) {
    case 0: s = "not registered, not searching"; break;
    case 1: s = "registered, home network"; break;
    case 2: s = "searching for network"; break;
    case 3: s = "registration denied"; break;
    case 4: s = "unknown"; break;
    case 5: s = "registered, roaming"; break;
    default: s = "other"; break;
    }
    ESP_LOGI(TAG, "%s: stat=%d -> %s", name, stat, s);
}

static void run_queries(void)
{
    static const char *cmds[] = {"ATE1", "ATI", "AT+CPIN?", "AT+CSQ", "AT+CREG?", "AT+CEREG?", "AT+COPS?"};
    static char reply[REPLY_MAX];
    for (size_t i = 0; i < sizeof(cmds) / sizeof(cmds[0]); i++) {
        ESP_LOGI(TAG, "MODEM> %s", cmds[i]);
        int r = at_cmd(cmds[i], reply, sizeof(reply), 3000);
        log_reply(reply);
        if (r < 0) ESP_LOGW(TAG, "%s: timeout (no OK/ERROR in 3 s)", cmds[i]);
        else if (r == 0) ESP_LOGW(TAG, "%s: ERROR", cmds[i]);
        if (!strcmp(cmds[i], "AT+CSQ")) interpret_csq(reply);
        else if (!strcmp(cmds[i], "AT+CREG?")) interpret_reg(reply, "+CREG:", "CREG");
        else if (!strcmp(cmds[i], "AT+CEREG?")) interpret_reg(reply, "+CEREG:", "CEREG");
    }
}

static bool probe(void)
{
    static char reply[128];
    for (int i = 1; i <= 20; i++) {
        TickType_t t0 = xTaskGetTickCount();
        int r = at_cmd("AT", reply, sizeof(reply), 1000);
        ESP_LOGI(TAG, "probe %2d/20: %s", i, r == 1 ? "OK" : (r == 0 ? "ERROR" : "no reply"));
        if (r == 1) return true;
        TickType_t used = xTaskGetTickCount() - t0;  // keep ~1 s cadence
        if (used < pdMS_TO_TICKS(1000)) vTaskDelay(pdMS_TO_TICKS(1000) - used);
    }
    ESP_LOGW(TAG, "No AT reply. Check: modem VBAT powered (~4V, 2A capable), GND shared,");
    ESP_LOGW(TAG, "VTRANS tied to 3V3, TX/RX crossed (D6/GPIO43 -> modem RX, D7/GPIO44 <- modem TX),");
    ESP_LOGW(TAG, "and press PWRKEY ~1 s. Continuing into passthrough anyway.");
    return false;
}

static void passthrough(void)
{
    ESP_LOGI(TAG, "Passthrough: type AT commands + Enter. Modem output is echoed below.");
    uint8_t in[64], out[128];
    int last_cr = 0;
    while (1) {
        int n = usb_serial_jtag_read_bytes(in, sizeof(in), pdMS_TO_TICKS(20));
        for (int i = 0; i < n; i++) {
            uint8_t c = in[i];
            if (c == '\r') { uart_write_bytes(MODEM_UART, "\r\n", 2); last_cr = 1; continue; }
            if (c == '\n') {
                if (!last_cr) uart_write_bytes(MODEM_UART, "\r\n", 2);
                last_cr = 0;
                continue;
            }
            last_cr = 0;
            uart_write_bytes(MODEM_UART, (const char *)&c, 1);
        }
        int m = modem_read(out, sizeof(out), 20);
        if (m > 0) usb_serial_jtag_write_bytes(out, m, pdMS_TO_TICKS(100));
    }
}

void app_main(void)
{
    // Console is USB-Serial-JTAG (sdkconfig.defaults); UART0 is unused, so UART1 may take GPIO43/44.
    usb_serial_jtag_driver_config_t usj = USB_SERIAL_JTAG_DRIVER_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usj));
    usb_serial_jtag_vfs_use_driver();  // route ESP_LOG through the driver too

    vTaskDelay(pdMS_TO_TICKS(1500));
    ESP_LOGI(TAG, "=== A7670C modem AT diagnostic ===");
    ESP_LOGI(TAG, "UART1 %d 8N1 no flow control", MODEM_BAUD);
    ESP_LOGI(TAG, "XIAO D6 = GPIO%d = ESP TX -> modem UART_RX", MODEM_TX_PIN);
    ESP_LOGI(TAG, "XIAO D7 = GPIO%d = ESP RX <- modem UART_TX", MODEM_RX_PIN);
    ESP_LOGI(TAG, "PWRKEY not wired: press it manually (~1 s)");

    uart_config_t cfg = {
        .baud_rate = MODEM_BAUD,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    ESP_ERROR_CHECK(uart_driver_install(MODEM_UART, RX_BUF, 0, 0, NULL, 0));
    ESP_ERROR_CHECK(uart_param_config(MODEM_UART, &cfg));
    ESP_ERROR_CHECK(uart_set_pin(MODEM_UART, MODEM_TX_PIN, MODEM_RX_PIN, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));

    if (probe()) {
        ESP_LOGI(TAG, "Modem answers AT. Running status queries.");
        run_queries();
    }
    passthrough();
}
