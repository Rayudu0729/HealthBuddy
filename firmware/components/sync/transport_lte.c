// LTE transport: SIMCom A7670C/A7672S (A76xx AT set) on a UART.
// UNTESTED on hardware - written against the A76xx AT manual until the modem arrives.
//
// Optional modem GNSS (CONFIG_BINDU_GPS_SOURCE_MODEM): uplink_transport_poll() powers GNSS
// (AT+CGNSSPWR=1) and polls AT+CGNSSINFO every BINDU_GPS_MODEM_POLL_S, feeding gps_set_fix().
// Independent of LTE registration. All AT traffic stays in the sync task.
//
// Bring-up: AT -> ATE0 -> AT+CPIN? (READY) -> AT+CGDCONT (APN) -> wait for
// AT+CEREG?/AT+CREG? registered -> AT+CGACT=1,1 -> network time via AT+CCLK?.
// POST:     AT+HTTPINIT, HTTPPARA URL/CONTENT/USERDATA, AT+HTTPDATA + body,
//           AT+HTTPACTION=1 -> +HTTPACTION: 1,<status>,<len>, AT+HTTPREAD, AT+HTTPTERM.

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "uplink_transport.h"
#include "gps.h"

static const char *TAG = "uplink_lte";

#define LTE_UART        ((uart_port_t)CONFIG_BINDU_LTE_UART_NUM)
#define RX_BUF_LEN      1024
#define REG_TIMEOUT_MS  90000

static char s_rx[512];
static bool s_ready;

// ---- AT helpers ----

// Reads until `expect` (followed by a line end) or ERROR shows up, or timeout.
static esp_err_t at_wait(const char *expect, int timeout_ms)
{
    size_t n = 0;
    s_rx[0] = '\0';
    int64_t end = esp_timer_get_time() + (int64_t)timeout_ms * 1000;
    while (esp_timer_get_time() < end) {
        int r = uart_read_bytes(LTE_UART, s_rx + n, sizeof(s_rx) - 1 - n, pdMS_TO_TICKS(50));
        if (r <= 0) {
            continue;
        }
        n += r;
        s_rx[n] = '\0';
        const char *p = strstr(s_rx, expect);
        if (p && strchr(p, '\n')) {
            return ESP_OK;
        }
        if (strstr(s_rx, "ERROR")) {
            return ESP_FAIL;
        }
        if (n >= sizeof(s_rx) - 1) {   // keep the newest half so a late match still fits
            memmove(s_rx, s_rx + n / 2, n - n / 2 + 1);
            n -= n / 2;
        }
    }
    return ESP_ERR_TIMEOUT;
}

static esp_err_t at_cmd(const char *cmd, const char *expect, int timeout_ms)
{
    uart_flush_input(LTE_UART);
    uart_write_bytes(LTE_UART, cmd, strlen(cmd));
    uart_write_bytes(LTE_UART, "\r\n", 2);
    esp_err_t err = at_wait(expect, timeout_ms);
    if (err != ESP_OK) {
        ESP_LOGD(TAG, "%s -> %s [%s]", cmd, esp_err_to_name(err), s_rx);
    }
    return err;
}

// ---- network time (AT+CCLK?) ----

static int64_t days_from_civil(int y, int m, int d)
{
    y -= m <= 2;
    int64_t era = (y >= 0 ? y : y - 399) / 400;
    int yoe = y - era * 400;
    int doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + doe - 719468;
}

static void sync_clock_from_network(void)
{
    if (at_cmd("AT+CCLK?", "OK", 2000) != ESP_OK) {
        return;
    }
    // +CCLK: "yy/MM/dd,hh:mm:ss+zz"  (zz = quarter hours from UTC)
    const char *p = strstr(s_rx, "+CCLK: \"");
    int yy, mo, dd, hh, mi, ss, tz = 0;
    char sign = '+';
    if (!p || sscanf(p, "+CCLK: \"%d/%d/%d,%d:%d:%d%c%d", &yy, &mo, &dd, &hh, &mi, &ss, &sign, &tz) < 6) {
        return;
    }
    if (yy < 24) {
        ESP_LOGW(TAG, "modem clock not set by network yet");
        return;
    }
    int64_t local = days_from_civil(2000 + yy, mo, dd) * 86400 + hh * 3600 + mi * 60 + ss;
    int64_t offset = (int64_t)tz * 15 * 60;
    struct timeval tv = { .tv_sec = (time_t)(sign == '-' ? local + offset : local - offset) };
    settimeofday(&tv, NULL);
    ESP_LOGI(TAG, "clock set from network: 20%02d-%02d-%02d %02d:%02d:%02d", yy, mo, dd, hh, mi, ss);
}

// ---- bring-up ----

static bool registered(void)
{
    const char *cmds[] = { "AT+CEREG?", "AT+CREG?" };
    const char *tags[] = { "+CEREG: ", "+CREG: " };
    for (int i = 0; i < 2; i++) {
        if (at_cmd(cmds[i], "OK", 2000) == ESP_OK) {
            const char *p = strstr(s_rx, tags[i]);
            int n, stat;
            if (p && sscanf(p + strlen(tags[i]), "%d,%d", &n, &stat) == 2 && (stat == 1 || stat == 5)) {
                return true;
            }
        }
    }
    return false;
}

static bool bring_up(void)
{
    bool alive = false;
    for (int i = 0; i < 10 && !alive; i++) {
        alive = at_cmd("AT", "OK", 500) == ESP_OK;
    }
    if (!alive) {
        ESP_LOGW(TAG, "modem not answering on UART%d (TX %d, RX %d)", CONFIG_BINDU_LTE_UART_NUM,
                 CONFIG_BINDU_LTE_TX_GPIO, CONFIG_BINDU_LTE_RX_GPIO);
        return false;
    }
    at_cmd("ATE0", "OK", 1000);
    if (at_cmd("AT+CPIN?", "READY", 5000) != ESP_OK) {
        ESP_LOGW(TAG, "SIM not ready [%s]", s_rx);
        return false;
    }
    at_cmd("AT+CTZU=1", "OK", 1000);   // let the network update the modem clock

    char cmd[96];
    snprintf(cmd, sizeof(cmd), "AT+CGDCONT=1,\"IP\",\"%s\"", CONFIG_BINDU_LTE_APN);
    if (at_cmd(cmd, "OK", 2000) != ESP_OK) {
        ESP_LOGW(TAG, "APN setup failed");
        return false;
    }

    int64_t end = esp_timer_get_time() + (int64_t)REG_TIMEOUT_MS * 1000;
    while (!registered()) {
        if (esp_timer_get_time() > end) {
            ESP_LOGW(TAG, "not registered on the network");
            return false;
        }
        vTaskDelay(pdMS_TO_TICKS(2000));
    }

    at_cmd("AT+CGACT=1,1", "OK", 30000);   // ERROR is fine if already active; checked next
    if (at_cmd("AT+CGACT?", "OK", 2000) != ESP_OK || !strstr(s_rx, "+CGACT: 1,1")) {
        ESP_LOGW(TAG, "PDP context not active");
        return false;
    }
    sync_clock_from_network();
    ESP_LOGI(TAG, "LTE data up (APN %s)", CONFIG_BINDU_LTE_APN);
    return true;
}

// ---- modem GNSS ----

#ifdef CONFIG_BINDU_GPS_SOURCE_MODEM

#define GNSS_FIELDS 16

static bool s_gnss_on;
static int64_t s_next_poll_us;

// Number of SV fields counted (GPS, GLONASS, BEIDOU); "" counts as 0.
static int field_int(const char *s)
{
    return s[0] ? atoi(s) : 0;
}

// ddmm.mmmm (or decimal degrees) + hemisphere -> signed degrees. `limit` is 90 or 180.
static bool gnss_coord(const char *v, const char *hemi, double limit, double *out)
{
    if (v[0] == '\0' || hemi[0] == '\0') {
        return false;
    }
    double d = atof(v);
    if (d < 0) {
        return false;
    }
    if (d > limit) {   // NMEA ddmm.mmmm
        int deg = (int)(d / 100);
        d = deg + (d - deg * 100) / 60.0;
    }
    if (hemi[0] == 'S' || hemi[0] == 'W') {
        d = -d;
    }
    if (d < -limit || d > limit) {
        return false;
    }
    *out = d;
    return true;
}

// Parses "+CGNSSINFO: mode,gpsSV,gloSV,bdSV,lat,N/S,lon,E/W,date,utc,alt,speed,course,pdop,hdop,vdop".
// Returns true only for a usable fix. Empty fields (",,,,") mean no fix. Modifies `line`.
static bool parse_cgnssinfo(char *line, double *lat, double *lon, uint8_t *sats, float *hdop)
{
    char *p = strstr(line, "+CGNSSINFO:");
    if (!p) {
        return false;
    }
    p += strlen("+CGNSSINFO:");
    while (*p == ' ') {
        p++;
    }
    char *e = p + strcspn(p, "\r\n");
    *e = '\0';
    char *f[GNSS_FIELDS];
    int n = 0;
    f[n++] = p;
    for (; *p && n < GNSS_FIELDS; p++) {
        if (*p == ',') {
            *p = '\0';
            f[n++] = p + 1;
        }
    }
    if (n < 8) {
        return false;
    }
    double la, lo;
    if (!gnss_coord(f[4], f[5], 90.0, &la) || !gnss_coord(f[6], f[7], 180.0, &lo)) {
        return false;
    }
    if (la == 0.0 && lo == 0.0) {
        return false;
    }
    int s = field_int(f[1]) + field_int(f[2]) + field_int(f[3]);
    *lat = la;
    *lon = lo;
    *sats = (uint8_t)(s > 255 ? 255 : s);
    *hdop = n > 14 && f[14][0] ? (float)atof(f[14]) : 0.0f;
    return true;
}

void uplink_transport_poll(void)
{
    int64_t now = esp_timer_get_time();
    if (now < s_next_poll_us) {
        return;
    }
    s_next_poll_us = now + (int64_t)CONFIG_BINDU_GPS_MODEM_POLL_S * 1000000;

    if (!s_gnss_on) {
        if (at_cmd("AT", "OK", 500) != ESP_OK) {
            ESP_LOGD(TAG, "GNSS: modem not answering yet");
            return;
        }
        // "+CGNSSPWR: READY!" URC follows later; it is dropped by the next uart_flush_input.
        if (at_cmd("AT+CGNSSPWR=1", "OK", 3000) != ESP_OK) {
            ESP_LOGW(TAG, "GNSS power on failed [%s]", s_rx);
            return;
        }
        s_gnss_on = true;
        ESP_LOGI(TAG, "modem GNSS powered on");
        return;   // fix needs time anyway; first poll next interval
    }

    if (at_cmd("AT+CGNSSINFO", "OK", 2000) != ESP_OK) {
        ESP_LOGD(TAG, "AT+CGNSSINFO failed [%s]", s_rx);
        s_gnss_on = false;   // modem may have restarted; power GNSS on again next interval
        return;
    }
    double lat, lon;
    uint8_t sats;
    float hdop;
    if (parse_cgnssinfo(s_rx, &lat, &lon, &sats, &hdop)) {
        gps_set_fix(lat, lon, sats, hdop);
    }
}

#else

void uplink_transport_poll(void)
{
}

#endif

// ---- transport interface ----

esp_err_t uplink_transport_init(void)
{
    uart_config_t cfg = {
        .baud_rate = CONFIG_BINDU_LTE_BAUD,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    esp_err_t err = uart_driver_install(LTE_UART, RX_BUF_LEN, 0, 0, NULL, 0);
    if (err == ESP_OK) {
        err = uart_param_config(LTE_UART, &cfg);
    }
    if (err == ESP_OK) {
        err = uart_set_pin(LTE_UART, CONFIG_BINDU_LTE_TX_GPIO, CONFIG_BINDU_LTE_RX_GPIO,
                           UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
    }
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "A7670C on UART%d TX GPIO%d RX GPIO%d @ %d", CONFIG_BINDU_LTE_UART_NUM,
                 CONFIG_BINDU_LTE_TX_GPIO, CONFIG_BINDU_LTE_RX_GPIO, CONFIG_BINDU_LTE_BAUD);
    }
    return err;
}

bool uplink_transport_connect(void)
{
    if (!s_ready) {
        s_ready = bring_up();
    }
    return s_ready;
}

// After AT+HTTPREAD=0,<n>: "+HTTPREAD: <n>\r\n<data>\r\n+HTTPREAD: 0". Copies <data>. Untested.
static void copy_httpread(char *resp, size_t resp_len)
{
    const char *p = s_rx;
    while ((p = strstr(p, "+HTTPREAD: ")) != NULL) {
        int n = atoi(p + strlen("+HTTPREAD: "));
        const char *data = strstr(p, "\n");
        if (n > 0 && data != NULL) {
            data++;
            size_t avail = strlen(data);
            size_t take = (size_t)n < avail ? (size_t)n : avail;
            if (take > resp_len - 1) {
                take = resp_len - 1;
            }
            memcpy(resp, data, take);
            resp[take] = '\0';
            return;
        }
        p += strlen("+HTTPREAD: ");
    }
}

esp_err_t uplink_transport_request(const char *url, const char *bearer_token, const char *body,
                                   int *http_status, char *resp, size_t resp_len)
{
    char cmd[256];
    esp_err_t err = ESP_FAIL;
    *http_status = 0;
    if (resp && resp_len) {
        resp[0] = '\0';
    }

    at_cmd("AT+HTTPTERM", "OK", 1000);   // clear a stale session; ERROR expected if none
    if (at_cmd("AT+HTTPINIT", "OK", 5000) != ESP_OK) {
        goto link_fail;
    }
    snprintf(cmd, sizeof(cmd), "AT+HTTPPARA=\"URL\",\"%s\"", url);
    if (at_cmd(cmd, "OK", 2000) != ESP_OK ||
        at_cmd("AT+HTTPPARA=\"CONTENT\",\"application/json\"", "OK", 2000) != ESP_OK) {
        goto done;
    }
    if (bearer_token != NULL) {
        snprintf(cmd, sizeof(cmd), "AT+HTTPPARA=\"USERDATA\",\"Authorization: Bearer %s\"", bearer_token);
        if (at_cmd(cmd, "OK", 2000) != ESP_OK) {
            goto done;
        }
    }

    snprintf(cmd, sizeof(cmd), "AT+HTTPDATA=%d,10000", (int)strlen(body));
    if (at_cmd(cmd, "DOWNLOAD", 5000) != ESP_OK) {
        goto done;
    }
    uart_write_bytes(LTE_UART, body, strlen(body));
    if (at_wait("OK", 10000) != ESP_OK) {
        goto done;
    }

    // OK comes first, then the +HTTPACTION URC once the server answered.
    if (at_cmd("AT+HTTPACTION=1", "+HTTPACTION:", 60000) != ESP_OK) {
        goto link_fail;
    }
    int method = 0, status = 0, len = 0;
    const char *p = strstr(s_rx, "+HTTPACTION:");
    if (!p || sscanf(p, "+HTTPACTION: %d,%d,%d", &method, &status, &len) < 2) {
        goto done;
    }
    if (status >= 100 && status < 600) {
        *http_status = status;
        err = ESP_OK;
    } else {
        // 7xx are modem-side errors (DNS, connect, TLS, timeout).
        ESP_LOGW(TAG, "HTTP action failed, modem code %d", status);
        goto link_fail;
    }
    if (len > 0) {
        // s_rx (512 B) holds the whole reply for the small JSON bodies used here.
        int want = len < 320 ? len : 320;
        snprintf(cmd, sizeof(cmd), "AT+HTTPREAD=0,%d", want);
        if (at_cmd(cmd, "+HTTPREAD: 0", 3000) == ESP_OK && resp && resp_len > 1) {
            copy_httpread(resp, resp_len);
        }
    }
    goto done;

link_fail:
    s_ready = false;   // re-run bring-up before the next attempt
done:
    at_cmd("AT+HTTPTERM", "OK", 2000);
    return err;
}

bool uplink_transport_is_up(void)
{
    return s_ready;
}
