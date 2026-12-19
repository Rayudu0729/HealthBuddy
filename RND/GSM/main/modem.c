// A7672S AT driver for the RND GSM test: SMS, voice call, AT+HTTP POST, GNSS, network clock.
// Same AT sequences as firmware/components/sync/transport_lte.c. Not run on hardware yet.

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"
#include "gnss_info.h"
#include "modem.h"

#define MODEM_UART UART_NUM_1
#define RX_SIZE    1024

static const char *TAG = "modem";

static char s_rx[RX_SIZE];     // reply of the last command
static size_t s_rx_len;
static char s_line[160];       // unsolicited line being assembled
static size_t s_line_len;
static bool s_ringing;
static bool s_answer;          // caregiver is calling: ATA at the next modem_poll_urc()
static const char *s_allowed;

// ---- unsolicited lines ----

static bool same_number(const char *a, const char *b)
{
    // Compare the last 10 digits, so "+919800000001" matches "09800000001".
    char da[24], db[24];
    size_t na = 0, nb = 0;
    for (; *a && na < sizeof(da) - 1; a++) {
        if (*a >= '0' && *a <= '9') {
            da[na++] = *a;
        }
    }
    for (; *b && nb < sizeof(db) - 1; b++) {
        if (*b >= '0' && *b <= '9') {
            db[nb++] = *b;
        }
    }
    if (na < 10 || nb < 10) {
        return false;
    }
    return memcmp(da + na - 10, db + nb - 10, 10) == 0;
}

static void handle_line(const char *line)
{
    if (strcmp(line, "OK") == 0) {
        return;   // late OK of a command that returned on an earlier line
    }
    ESP_LOGI(TAG, "URC %s", line);
    if (strcmp(line, "RING") == 0) {
        s_ringing = true;
    } else if (strncmp(line, "+CLIP: \"", 8) == 0 && s_ringing) {
        char num[24] = "";
        sscanf(line + 8, "%23[^\"]", num);
        if (s_allowed && s_allowed[0] && same_number(num, s_allowed)) {
            s_answer = true;
        } else {
            ESP_LOGW(TAG, "call from %s not answered (not the caregiver number)", num);
        }
    } else if (strcmp(line, "NO CARRIER") == 0 || strcmp(line, "MISSED_CALL") == 0 ||
               strncmp(line, "MISSED_CALL", 11) == 0) {
        s_ringing = false;
        s_answer = false;
    }
}

static void read_urcs(void)
{
    uint8_t buf[64];
    int n;
    while ((n = uart_read_bytes(MODEM_UART, buf, sizeof(buf), 0)) > 0) {
        for (int i = 0; i < n; i++) {
            char c = (char)buf[i];
            if (c == '\r' || c == '\n') {
                if (s_line_len > 0) {
                    s_line[s_line_len] = '\0';
                    handle_line(s_line);
                }
                s_line_len = 0;
            } else if (s_line_len < sizeof(s_line) - 1) {
                s_line[s_line_len++] = c;
            }
        }
    }
}

// ---- AT commands ----

// Reads into s_rx until `expect` (a whole line has arrived after it) or ERROR or timeout.
static bool at_wait(const char *expect, int timeout_ms)
{
    s_rx_len = 0;
    s_rx[0] = '\0';
    int64_t deadline = esp_timer_get_time() + (int64_t)timeout_ms * 1000;
    while (esp_timer_get_time() < deadline) {
        int n = uart_read_bytes(MODEM_UART, (uint8_t *)s_rx + s_rx_len, RX_SIZE - 1 - s_rx_len,
                                pdMS_TO_TICKS(20));
        if (n > 0) {
            s_rx_len += n;
            s_rx[s_rx_len] = '\0';
        }
        const char *hit = strstr(s_rx, expect);
        if (hit && (expect[0] == '>' || strchr(hit, '\n'))) {
            return true;
        }
        if (strstr(s_rx, "ERROR")) {   // ERROR, +CME ERROR: ..., +CMS ERROR: ...
            ESP_LOGW(TAG, "error reply: %s", s_rx);
            return false;
        }
        if (s_rx_len >= RX_SIZE - 1) {
            s_rx_len = 0;   // overflow: keep reading, the tail may still hold `expect`
            s_rx[0] = '\0';
        }
    }
    ESP_LOGW(TAG, "timeout waiting for %s (got %d bytes: %s)", expect, (int)s_rx_len, s_rx);
    return false;
}

static bool at_cmd(const char *cmd, const char *expect, int timeout_ms)
{
    read_urcs();   // keep RING etc. out of the reply
    ESP_LOGD(TAG, ">> %s", cmd);
    uart_write_bytes(MODEM_UART, cmd, strlen(cmd));
    uart_write_bytes(MODEM_UART, "\r", 1);
    bool ok = at_wait(expect, timeout_ms);
    ESP_LOGD(TAG, "<< %s", s_rx);
    return ok;
}

// ---- power, bring-up ----

static void pwrkey_press(void)
{
#if CONFIG_GSM_PWRKEY_GPIO >= 0
#ifdef CONFIG_GSM_PWRKEY_ACTIVE_HIGH
    const int pressed = 1;
#else
    const int pressed = 0;
#endif
    gpio_num_t pin = (gpio_num_t)CONFIG_GSM_PWRKEY_GPIO;
    gpio_reset_pin(pin);
    gpio_set_direction(pin, GPIO_MODE_OUTPUT);
    gpio_set_level(pin, !pressed);
    vTaskDelay(pdMS_TO_TICKS(100));
    ESP_LOGI(TAG, "PWRKEY press on GPIO%d", (int)pin);
    gpio_set_level(pin, pressed);
    vTaskDelay(pdMS_TO_TICKS(1000));   // >= 50 ms turns it on; >= 2.5 s would turn it off
    gpio_set_level(pin, !pressed);
#endif
}

static bool wait_at(int seconds)
{
    for (int i = 0; i < seconds; i++) {
        if (at_cmd("AT", "OK", 1000)) {
            return true;
        }
    }
    return false;
}

static bool registered(void)
{
    const char *cmds[] = { "AT+CEREG?", "AT+CREG?" };
    for (int i = 0; i < 2; i++) {
        if (at_cmd(cmds[i], "OK", 2000)) {
            const char *p = strchr(s_rx, ':');
            int n = 0, stat = 0;
            if (p && sscanf(p + 1, " %d,%d", &n, &stat) == 2 && (stat == 1 || stat == 5)) {
                ESP_LOGI(TAG, "registered (%s stat %d)", cmds[i], stat);
                return true;
            }
        }
    }
    return false;
}

bool modem_start(void)
{
    static bool uart_ready;
    if (!uart_ready) {
        const uart_config_t cfg = {
            .baud_rate = CONFIG_GSM_BAUD,
            .data_bits = UART_DATA_8_BITS,
            .parity = UART_PARITY_DISABLE,
            .stop_bits = UART_STOP_BITS_1,
            .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
            .source_clk = UART_SCLK_DEFAULT,
        };
        ESP_ERROR_CHECK(uart_driver_install(MODEM_UART, 4096, 0, 0, NULL, 0));
        ESP_ERROR_CHECK(uart_param_config(MODEM_UART, &cfg));
        ESP_ERROR_CHECK(uart_set_pin(MODEM_UART, CONFIG_GSM_TX_GPIO, CONFIG_GSM_RX_GPIO,
                                     UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
        uart_ready = true;
        ESP_LOGI(TAG, "UART1 TX GPIO%d RX GPIO%d %d baud", CONFIG_GSM_TX_GPIO, CONFIG_GSM_RX_GPIO,
                 CONFIG_GSM_BAUD);
    }

    if (!wait_at(3)) {
#if CONFIG_GSM_PWRKEY_GPIO >= 0
        pwrkey_press();
#else
        ESP_LOGW(TAG, "no AT reply: press the modem power key (PWRKEY not wired)");
#endif
        if (!wait_at(20)) {
            ESP_LOGE(TAG, "modem not answering on UART (check TX/RX swap, GND, 5 V supply)");
            return false;
        }
    }
    at_cmd("ATE0", "OK", 1000);
    at_cmd("AT+CMEE=2", "OK", 1000);   // text error codes
    if (at_cmd("ATI", "OK", 2000)) {
        ESP_LOGI(TAG, "ATI: %s", s_rx);
    }
    bool sim = false;
    for (int i = 0; i < 10 && !sim; i++) {
        sim = at_cmd("AT+CPIN?", "READY", 2000);
        if (!sim) {
            vTaskDelay(pdMS_TO_TICKS(1000));
        }
    }
    if (!sim) {
        ESP_LOGE(TAG, "SIM not ready: %s", s_rx);
        return false;
    }
    at_cmd("AT+CTZU=1", "OK", 1000);        // network updates the clock
    at_cmd("AT+CLIP=1", "OK", 1000);        // caller ID after RING
    at_cmd("AT+CMGF=1", "OK", 1000);        // SMS text mode
    at_cmd("AT+CSCS=\"GSM\"", "OK", 1000);

    char cmd[96];
    snprintf(cmd, sizeof(cmd), "AT+CGDCONT=1,\"IP\",\"%s\"", CONFIG_GSM_APN);
    at_cmd(cmd, "OK", 3000);

    bool reg = false;
    for (int i = 0; i < 45 && !reg; i++) {   // ~90 s
        reg = registered();
        if (!reg) {
            vTaskDelay(pdMS_TO_TICKS(2000));
        }
    }
    ESP_LOGI(TAG, "signal CSQ %d", modem_csq());
    if (!reg) {
        ESP_LOGE(TAG, "not registered on the network");
        return false;
    }
    at_cmd("AT+CGACT=1,1", "OK", 30000);    // ERROR is fine if already active
    if (at_cmd("AT+CGACT?", "OK", 2000) && strstr(s_rx, "+CGACT: 1,1")) {
        ESP_LOGI(TAG, "data context active (APN %s)", CONFIG_GSM_APN);
    } else {
        ESP_LOGW(TAG, "data context not active: HTTP will fail, SMS/calls may still work");
    }
    if (!at_cmd("AT+CGNSSPWR=1", "OK", 3000)) {
        ESP_LOGW(TAG, "GNSS power on failed");
    }
    return true;
}

// ---- SMS, calls ----

bool modem_sms_send(const char *number, const char *text)
{
    char cmd[48];
    snprintf(cmd, sizeof(cmd), "AT+CMGS=\"%s\"", number);
    if (!at_cmd(cmd, ">", 5000)) {
        return false;
    }
    uart_write_bytes(MODEM_UART, text, strlen(text));
    uart_write_bytes(MODEM_UART, "\x1A", 1);   // Ctrl-Z sends
    bool ok = at_wait("+CMGS:", 60000);
    ESP_LOGI(TAG, "SMS to %s %s", number, ok ? "accepted" : "FAILED");
    return ok;
}

bool modem_call_dial(const char *number)
{
    char cmd[48];
    snprintf(cmd, sizeof(cmd), "ATD%s;", number);
    bool ok = at_cmd(cmd, "OK", 10000);
    ESP_LOGI(TAG, "dial %s %s", number, ok ? "started" : "FAILED");
    return ok;
}

bool modem_call_hangup(void)
{
    s_ringing = false;
    s_answer = false;
    return at_cmd("AT+CHUP", "OK", 5000);
}

void modem_poll_urc(const char *allowed)
{
    s_allowed = allowed;
    read_urcs();
    if (s_answer) {
        s_answer = false;
        s_ringing = false;
        ESP_LOGI(TAG, "answering caregiver call: %s", at_cmd("ATA", "OK", 5000) ? "ok" : "FAILED");
    }
}

// ---- HTTP ----

int modem_http_post(const char *url, const char *bearer, const char *json)
{
    char cmd[320];
    int status = 0;
    at_cmd("AT+HTTPTERM", "OK", 1000);   // clear a stale session; ERROR expected if none
    if (!at_cmd("AT+HTTPINIT", "OK", 5000)) {
        return 0;
    }
    snprintf(cmd, sizeof(cmd), "AT+HTTPPARA=\"URL\",\"%s\"", url);
    if (!at_cmd(cmd, "OK", 2000) ||
        !at_cmd("AT+HTTPPARA=\"CONTENT\",\"application/json\"", "OK", 2000)) {
        goto done;
    }
    if (bearer && bearer[0]) {
        snprintf(cmd, sizeof(cmd), "AT+HTTPPARA=\"USERDATA\",\"Authorization: Bearer %s\"", bearer);
        if (!at_cmd(cmd, "OK", 2000)) {
            goto done;
        }
    }
    snprintf(cmd, sizeof(cmd), "AT+HTTPDATA=%d,10000", (int)strlen(json));
    if (!at_cmd(cmd, "DOWNLOAD", 5000)) {
        goto done;
    }
    uart_write_bytes(MODEM_UART, json, strlen(json));
    if (!at_wait("OK", 10000)) {
        goto done;
    }
    // OK first, then "+HTTPACTION: 1,<status>,<len>" once the server answered.
    if (at_cmd("AT+HTTPACTION=1", "+HTTPACTION:", 60000)) {
        int method = 0, code = 0, len = 0;
        const char *p = strstr(s_rx, "+HTTPACTION:");
        if (p && sscanf(p, "+HTTPACTION: %d,%d,%d", &method, &code, &len) >= 2) {
            if (code >= 100 && code < 600) {
                status = code;
            } else {
                ESP_LOGW(TAG, "HTTP failed, modem code %d (7xx = DNS/connect/TLS/timeout)", code);
            }
        }
    }
done:
    at_cmd("AT+HTTPTERM", "OK", 2000);
    return status;
}

// ---- GNSS, clock, signal ----

bool modem_gnss_fix(double *lat, double *lon, int *sats)
{
    if (!at_cmd("AT+CGNSSINFO", "OK", 2000)) {
        at_cmd("AT+CGNSSPWR=1", "OK", 3000);   // modem may have restarted
        return false;
    }
    uint8_t n = 0;
    float hdop = 0;
    if (!gnss_parse_info(s_rx, lat, lon, &n, &hdop)) {
        return false;
    }
    *sats = n;
    return true;
}

static int64_t days_from_civil(int y, int m, int d)
{
    y -= m <= 2;
    int64_t era = (y >= 0 ? y : y - 399) / 400;
    int yoe = y - era * 400;
    int doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + doe - 719468;
}

bool modem_utc_iso(char *out, size_t len)
{
    if (!at_cmd("AT+CCLK?", "OK", 2000)) {
        return false;
    }
    // +CCLK: "yy/MM/dd,hh:mm:ss+zz"  (zz = quarter hours from UTC)
    const char *p = strstr(s_rx, "+CCLK: \"");
    int yy, mo, dd, hh, mi, ss, tz = 0;
    char sign = '+';
    if (!p || sscanf(p, "+CCLK: \"%d/%d/%d,%d:%d:%d%c%d", &yy, &mo, &dd, &hh, &mi, &ss, &sign, &tz) < 6) {
        return false;
    }
    if (yy < 24 || yy > 79) {
        ESP_LOGW(TAG, "modem clock not set by the network yet");
        return false;
    }
    int64_t local = days_from_civil(2000 + yy, mo, dd) * 86400 + hh * 3600 + mi * 60 + ss;
    int64_t offset = (int64_t)tz * 15 * 60;
    time_t utc = (time_t)(sign == '-' ? local + offset : local - offset);
    struct tm t;
    gmtime_r(&utc, &t);
    return strftime(out, len, "%Y-%m-%dT%H:%M:%SZ", &t) > 0;
}

int modem_csq(void)
{
    if (!at_cmd("AT+CSQ", "OK", 2000)) {
        return -1;
    }
    const char *p = strstr(s_rx, "+CSQ:");
    int rssi = -1, ber = 0;
    if (p && sscanf(p, "+CSQ: %d,%d", &rssi, &ber) >= 1) {
        return rssi;
    }
    return -1;
}
