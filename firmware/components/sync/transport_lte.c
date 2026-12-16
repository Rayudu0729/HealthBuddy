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
//
// Voice calls (CONFIG_BINDU_CALL_ENABLE, see modem_call.h): every byte read from the modem also
// goes through a line scanner for unsolicited results (RING, +CLIP, VOICE CALL: BEGIN/END,
// NO CARRIER, BUSY, NO ANSWER, MISSED_CALL), also while an HTTP request is waiting. Dial / answer
// / hang-up requests from the voice task are queued and run by uplink_transport_poll().
//
// PPP (CONFIG_BINDU_LTE_PPP, compile-only, untested): espressif/esp_modem drives the UART instead.
// After the AT handshake the modem goes to BINDU_LTE_PPP_BAUD (AT+IPR, falls back to
// BINDU_LTE_BAUD), registers, then enters CMUX (AT+CMUX=0): DLC1 runs PPP (ATD*99#) as a normal
// esp_netif and the uplink POSTs through transport_http.c (esp_http_client, as on Wi-Fi); DLC2
// carries the AT commands here (calls, GNSS, AT+CCLK). The AT+HTTP code is not built.

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "uplink_transport.h"
#include "modem_call.h"
#include "gps.h"
#ifdef CONFIG_BINDU_LTE_PPP
#include "freertos/event_groups.h"
#include "freertos/semphr.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_netif_ppp.h"
#include "esp_modem_api.h"
#include "esp_modem_config.h"
#include <inttypes.h>
#endif

static const char *TAG = "uplink_lte";

#define LTE_UART        ((uart_port_t)CONFIG_BINDU_LTE_UART_NUM)
#define RX_BUF_LEN      1024
#define REG_TIMEOUT_MS  90000

static char s_rx[512];
#ifndef CONFIG_BINDU_LTE_PPP
static bool s_ready;
#endif
static bool s_registered;   // network registration seen (voice calls need no data session)

#ifdef CONFIG_BINDU_LTE_PPP

// ---- esp_modem link (PPP over CMUX) ----
// Every chunk the modem sends on the AT channel reaches modem_rx() through esp_modem's URC hook:
// with CONFIG_ESP_MODEM_URC_HANDLER the DTE read callback passes each chunk to it, also while no
// command waits and before the command parser (esp_modem 2.1.0 esp_modem_dte.cpp,
// set_command_callbacks() and command_cb::process_line()). modem_rx() splits lines itself
// because CMUX replies can arrive in fragments (ESP_MODEM_CMUX_DEFRAGMENT_PAYLOAD is off for
// A76xx), copies them to s_rx while at_cmd() waits and runs the call URC scanner on them.

#define PPP_UP_BIT          BIT0
#define PPP_IP_TIMEOUT_US   (60LL * 1000000)   // CMUX up but no IP this long: restart the link

static esp_modem_dce_t *s_dce;
static esp_netif_t *s_ppp;
static EventGroupHandle_t s_net;
static SemaphoreHandle_t s_lock;      // s_rx capture state + call state (modem task vs sync task)
static volatile bool s_cmux;          // AT channel is CMUX DLC2 (each chunk arrives once)
static bool s_mute;                   // esp_modem is switching modes: ignore chunks
static bool s_cmd_pending;            // at_cmd() waits: lines go to s_rx
static const char *s_expect;
static volatile int s_cmd_result;     // 0 waiting, 1 expected line seen, -1 ERROR
static size_t s_rx_n;
static size_t s_fed;                  // command mode: bytes of esp_modem's growing reply buffer seen
static char s_pline[128];
static size_t s_pline_n;
static int s_baud;
static int64_t s_cmux_since_us;

#define CALL_LOCK()   xSemaphoreTake(s_lock, portMAX_DELAY)
#define CALL_UNLOCK() xSemaphoreGive(s_lock)

#ifdef CONFIG_BINDU_CALL_ENABLE
static void urc_line(const char *l);
#endif

#else   // AT+HTTP over the plain UART

#define CALL_LOCK()   do { } while (0)
#define CALL_UNLOCK() do { } while (0)

#ifdef CONFIG_BINDU_CALL_ENABLE
static void urc_feed(const char *buf, size_t n);
#else
static inline void urc_feed(const char *buf, size_t n) { (void)buf; (void)n; }
#endif

#endif

#ifdef CONFIG_BINDU_LTE_PPP

// Called with s_lock held, for every complete line from the modem's AT channel.
static void modem_line(const char *l)
{
    if (s_cmd_pending) {
        size_t k = strlen(l);
        if (s_rx_n + k + 3 > sizeof(s_rx)) {   // keep the newest half so a late match still fits
            memmove(s_rx, s_rx + s_rx_n / 2, s_rx_n - s_rx_n / 2 + 1);
            s_rx_n -= s_rx_n / 2;
        }
        if (s_rx_n + k + 3 <= sizeof(s_rx)) {
            memcpy(s_rx + s_rx_n, l, k);
            s_rx_n += k;
            s_rx[s_rx_n++] = '\r';
            s_rx[s_rx_n++] = '\n';
            s_rx[s_rx_n] = '\0';
        }
        if (s_cmd_result == 0) {
            if (strstr(l, s_expect)) {
                s_cmd_result = 1;
            } else if (strstr(l, "ERROR")) {
                s_cmd_result = -1;
            }
        }
    }
#ifdef CONFIG_BINDU_CALL_ENABLE
    urc_line(l);
#endif
}

// esp_modem URC hook (modem UART task). Keep it short: no AT commands from here.
static esp_err_t modem_rx(uint8_t *data, size_t len)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    size_t from = 0;
    if (s_mute) {
        from = len;
    } else if (!s_cmux && s_cmd_pending) {
        // Command mode: while a reply is incomplete esp_modem passes the same buffer again,
        // grown from its start. Only the bytes after the part already split are new.
        from = len >= s_fed ? s_fed : 0;
        s_fed = len;
    }
    for (size_t i = from; i < len; i++) {
        char c = (char)data[i];
        if (c == '\r' || c == '\n') {
            if (s_pline_n > 0) {
                s_pline[s_pline_n] = '\0';
                modem_line(s_pline);
                s_pline_n = 0;
            }
        } else if (s_pline_n < sizeof(s_pline) - 1) {
            s_pline[s_pline_n++] = c;
        }
    }
    xSemaphoreGive(s_lock);
    return ESP_OK;   // consumed (matters only while no command waits)
}

// esp_modem command callback: modem_rx() already saw this chunk (the URC hook runs first).
static esp_err_t cmd_got_line(uint8_t *data, size_t len)
{
    (void)data;
    (void)len;
    int r = s_cmd_result;
    return r > 0 ? ESP_OK : (r < 0 ? ESP_FAIL : ESP_ERR_TIMEOUT);
}

static void drain_input(void)
{
    // Nothing to do: esp_modem reads the UART and hands every chunk to modem_rx().
}

// Sends `cmd` on the AT channel and waits for a line containing `expect` (or ERROR). The reply
// lines are left in s_rx. Never log `cmd` itself: ATD carries a phone number.
static esp_err_t at_cmd(const char *cmd, const char *expect, int timeout_ms)
{
    char line[128];
    if (s_dce == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    snprintf(line, sizeof(line), "%s\r", cmd);
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_rx_n = 0;
    s_rx[0] = '\0';
    s_expect = expect;
    s_cmd_result = 0;
    s_fed = 0;
    s_cmd_pending = true;
    xSemaphoreGive(s_lock);
    esp_err_t err = esp_modem_command(s_dce, line, cmd_got_line, (uint32_t)timeout_ms);
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_cmd_pending = false;
    xSemaphoreGive(s_lock);
    if (err != ESP_OK) {
        ESP_LOGD(TAG, "%.4s... -> %s", cmd, esp_err_to_name(err));
    }
    return err;
}

#else

// Reads what the modem sent since the last command (stale replies, URCs) without waiting.
static void drain_input(void)
{
    char buf[64];
    int r;
    while ((r = uart_read_bytes(LTE_UART, buf, sizeof(buf), 0)) > 0) {
        urc_feed(buf, (size_t)r);
    }
}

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
        urc_feed(s_rx + n, (size_t)r);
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
    drain_input();   // drop stale bytes, but still see a RING that arrived in between
    uart_write_bytes(LTE_UART, cmd, strlen(cmd));
    uart_write_bytes(LTE_UART, "\r\n", 2);
    esp_err_t err = at_wait(expect, timeout_ms);
    if (err != ESP_OK) {
        ESP_LOGD(TAG, "%.4s... -> %s [%s]", cmd, esp_err_to_name(err), s_rx);   // ATD<number>: never log the number
    }
    return err;
}

#endif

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

#ifdef CONFIG_BINDU_LTE_PPP

static void set_uart_baud(int baud)
{
    if (baud != s_baud) {
        uart_set_baudrate(LTE_UART, (uint32_t)baud);
        s_baud = baud;
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

static bool answers_at(int baud, int tries)
{
    set_uart_baud(baud);
    for (int i = 0; i < tries; i++) {
        if (at_cmd("AT", "OK", 500) == ESP_OK) {
            return true;
        }
    }
    return false;
}

// First handshake at BINDU_LTE_BAUD, then AT+IPR to BINDU_LTE_PPP_BAUD. The A76xx keeps the
// AT+IPR rate, so a modem left at the fast rate by an earlier boot is tried there too.
static bool ppp_handshake(void)
{
    const int slow = CONFIG_BINDU_LTE_BAUD, fast = CONFIG_BINDU_LTE_PPP_BAUD;
    char cmd[24];
    if (!answers_at(slow, 10) && (fast == slow || !answers_at(fast, 5))) {
        return false;
    }
    if (s_baud == fast) {
        return true;
    }
    snprintf(cmd, sizeof(cmd), "AT+IPR=%d", fast);
    if (at_cmd(cmd, "OK", 1000) == ESP_OK && answers_at(fast, 5)) {
        ESP_LOGI(TAG, "modem UART now %d baud", fast);
        return true;
    }
    ESP_LOGW(TAG, "modem not answering at %d baud - falling back to %d", fast, slow);
    if (answers_at(slow, 3)) {
        return true;   // the modem did not switch
    }
    snprintf(cmd, sizeof(cmd), "AT+IPR=%d", slow);   // it did switch: ask it to come back
    set_uart_baud(fast);
    at_cmd(cmd, "OK", 1000);
    return answers_at(slow, 5);
}

// Leaves CMUX after the PPP link failed. A7670-class modems are known not to exit CMUX cleanly
// (esp_modem README); then the handshake fails and is retried until the modem answers again.
static void leave_cmux(void)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_mute = true;
    xSemaphoreGive(s_lock);
    esp_err_t err = esp_modem_set_mode(s_dce, ESP_MODEM_MODE_COMMAND);
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_mute = false;
    s_cmux = false;
    s_pline_n = 0;
    xSemaphoreGive(s_lock);
    xEventGroupClearBits(s_net, PPP_UP_BIT);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "leaving CMUX failed (%s)", esp_err_to_name(err));
    }
}

// AT+CMUX=0, then PPP (AT+CGDCONT, ATD*99#) on DLC1; AT commands continue on DLC2.
static bool enter_cmux_ppp(void)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_mute = true;   // chunks during the switch are esp_modem's own replies
    xSemaphoreGive(s_lock);
    esp_err_t err = esp_modem_set_mode(s_dce, ESP_MODEM_MODE_CMUX);
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_mute = false;
    s_pline_n = 0;
    s_cmux = err == ESP_OK;
    xSemaphoreGive(s_lock);
    if (err != ESP_OK) {
        // No silent fallback: without CMUX there is no AT channel for calls next to PPP.
        ESP_LOGE(TAG, "CMUX/PPP start failed (%s) - no LTE data; retrying later", esp_err_to_name(err));
        return false;
    }
    s_cmux_since_us = esp_timer_get_time();
    ESP_LOGI(TAG, "CMUX up: DLC1 PPP, DLC2 AT (calls, GNSS); waiting for an IP");
    return true;
}

#endif

static bool bring_up(void)
{
#ifdef CONFIG_BINDU_LTE_PPP
    bool alive = ppp_handshake();
#else
    bool alive = false;
    for (int i = 0; i < 10 && !alive; i++) {
        alive = at_cmd("AT", "OK", 500) == ESP_OK;
    }
#endif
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
#ifdef CONFIG_BINDU_CALL_ENABLE
    at_cmd("AT+CLIP=1", "OK", 1000);   // caller ID (+CLIP) after each RING: only caregivers ring
#endif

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
    s_registered = true;

#ifdef CONFIG_BINDU_LTE_PPP
    sync_clock_from_network();
    return enter_cmux_ppp();
#else
    at_cmd("AT+CGACT=1,1", "OK", 30000);   // ERROR is fine if already active; checked next
    if (at_cmd("AT+CGACT?", "OK", 2000) != ESP_OK || !strstr(s_rx, "+CGACT: 1,1")) {
        ESP_LOGW(TAG, "PDP context not active");
        return false;
    }
    sync_clock_from_network();
    ESP_LOGI(TAG, "LTE data up (APN %s)", CONFIG_BINDU_LTE_APN);
    return true;
#endif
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

static void gnss_poll(void)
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
        // "+CGNSSPWR: READY!" URC follows later; the next drain_input() drops it.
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

static void gnss_poll(void)
{
}

#endif

// ---- voice calls ----

#ifdef CONFIG_BINDU_CALL_ENABLE

typedef enum { CS_IDLE, CS_RINGING, CS_DIALING, CS_ACTIVE } call_state_t;

static call_state_t s_cs;
static modem_call_cb_t s_call_cb;
static QueueHandle_t s_call_q;        // modem_call_req_t (as uint8_t), in request order
static char s_nums[MODEM_CALL_MAX_NUMBERS][MODEM_CALL_NUMBER_LEN];
static volatile int s_nnum;
static bool s_reject;                 // unknown caller: AT+CHUP at the next poll
static int s_rings_no_id;             // RINGs without caller ID while idle
#ifndef CONFIG_BINDU_LTE_PPP
static char s_line[96];
static size_t s_line_n;
#endif

static void call_event(modem_call_evt_t e)
{
    static const char *const names[] = { "ring", "active", "end" };
    ESP_LOGI(TAG, "call: %s", names[e]);
    if (s_call_cb) {
        s_call_cb(e);
    }
}

// Last up to 10 digits of a number ("+91 98..." and "098..." compare equal). false = < 7 digits.
static bool last_digits(const char *s, char out[11])
{
    char d[24];
    size_t n = 0;
    for (; *s && n < sizeof(d) - 1; s++) {
        if (*s >= '0' && *s <= '9') {
            d[n++] = *s;
        }
    }
    if (n < 7) {
        return false;
    }
    size_t k = n > 10 ? 10 : n;
    memcpy(out, d + n - k, k);
    out[k] = '\0';
    return true;
}

static bool number_allowed(const char *num)
{
    char a[11], b[11];
    if (!last_digits(num, a)) {
        return false;
    }
    for (int i = 0; i < s_nnum; i++) {
        if (last_digits(s_nums[i], b) && strcmp(a, b) == 0) {
            return true;
        }
    }
    return false;
}

static void call_ended(void)
{
    s_rings_no_id = 0;
    if (s_cs != CS_IDLE) {
        s_cs = CS_IDLE;
        call_event(MODEM_CALL_EVT_END);
    }
}

static void urc_line(const char *l)
{
    if (strcmp(l, "RING") == 0) {
        // +CLIP normally follows each RING; two RINGs without one = caller ID unavailable.
        if (s_cs == CS_IDLE && ++s_rings_no_id >= 2) {
            ESP_LOGW(TAG, "incoming call without caller ID - rejected");
            s_rings_no_id = 0;
            s_reject = true;
#ifdef CONFIG_BINDU_LTE_PPP
            sync_wake();   // runs in the modem task: the sync task sends AT+CHUP
#endif
        }
    } else if (strncmp(l, "+CLIP:", 6) == 0) {
        if (s_cs != CS_IDLE) {
            return;   // repeated while ringing
        }
        s_rings_no_id = 0;
        char num[MODEM_CALL_NUMBER_LEN] = "";
        const char *q = strchr(l, '"');
        if (q) {
            size_t k = strcspn(q + 1, "\"");
            if (k >= sizeof(num)) {
                k = sizeof(num) - 1;
            }
            memcpy(num, q + 1, k);
            num[k] = '\0';
        }
        if (number_allowed(num)) {
            s_cs = CS_RINGING;
            call_event(MODEM_CALL_EVT_RING);
        } else {
            size_t k = strlen(num);   // log only the last 4 digits
            ESP_LOGW(TAG, "incoming call from ...%s is not a caregiver number - rejected",
                     k > 4 ? num + k - 4 : (k ? num : "(withheld)"));
            s_reject = true;
#ifdef CONFIG_BINDU_LTE_PPP
            sync_wake();
#endif
        }
    } else if (strncmp(l, "VOICE CALL: BEGIN", 17) == 0) {
        if (s_cs == CS_DIALING || s_cs == CS_RINGING) {
            s_cs = CS_ACTIVE;
            call_event(MODEM_CALL_EVT_ACTIVE);
        }
    } else if (strncmp(l, "VOICE CALL: END", 15) == 0 || strcmp(l, "NO CARRIER") == 0 ||
               strcmp(l, "BUSY") == 0 || strcmp(l, "NO ANSWER") == 0 ||
               strncmp(l, "MISSED_CALL", 11) == 0) {
        call_ended();
    }
}

#ifndef CONFIG_BINDU_LTE_PPP
static void urc_feed(const char *buf, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        char c = buf[i];
        if (c == '\r' || c == '\n') {
            if (s_line_n > 0) {
                s_line[s_line_n] = '\0';
                urc_line(s_line);
                s_line_n = 0;
            }
        } else if (s_line_n < sizeof(s_line) - 1) {
            s_line[s_line_n++] = c;
        }
    }
}
#endif

// PPP builds: URC lines update the call state in the modem task, so the state is changed under
// CALL_LOCK here (never held across an AT command). Without PPP the lock macros are empty.
static void call_poll(void)
{
    if (s_reject) {
        s_reject = false;
        at_cmd("AT+CHUP", "OK", 5000);
    }
    uint8_t r;
    while (s_call_q && xQueueReceive(s_call_q, &r, 0) == pdTRUE) {
        switch ((modem_call_req_t)r) {
        case MODEM_CALL_DIAL: {
            CALL_LOCK();
            if (s_cs != CS_IDLE || s_nnum == 0) {
                CALL_UNLOCK();
                call_event(MODEM_CALL_EVT_END);
                break;
            }
            char cmd[40];
            snprintf(cmd, sizeof(cmd), "ATD%s;", s_nums[0]);
            s_cs = CS_DIALING;
            CALL_UNLOCK();
            ESP_LOGW(TAG, "dialing caregiver");
            esp_err_t err = at_cmd(cmd, "OK", 10000);
            CALL_LOCK();
            if (err != ESP_OK && s_cs == CS_DIALING) {
                ESP_LOGW(TAG, "dial failed [%s]", s_rx);
                call_ended();
            }
            CALL_UNLOCK();
            break;
        }
        case MODEM_CALL_ANSWER:
            if (s_cs == CS_RINGING && at_cmd("ATA", "OK", 5000) != ESP_OK) {
                CALL_LOCK();
                if (s_cs == CS_RINGING) {
                    ESP_LOGW(TAG, "answer failed [%s]", s_rx);
                    call_ended();
                }
                CALL_UNLOCK();
            }
            break;
        case MODEM_CALL_HANGUP:
            CALL_LOCK();
            s_cs = CS_IDLE;   // the voice task already ended the call locally: no END event
            CALL_UNLOCK();
            at_cmd("AT+CHUP", "OK", 5000);
            break;
        }
    }
}

void modem_call_set_handler(modem_call_cb_t cb)
{
    s_call_cb = cb;
}

bool modem_call_available(void)
{
    return s_registered && s_nnum > 0;
}

bool modem_call_request(modem_call_req_t req)
{
    if (s_call_q == NULL || (req != MODEM_CALL_HANGUP && !s_registered) ||
        (req == MODEM_CALL_DIAL && s_nnum == 0)) {
        return false;
    }
    uint8_t r = (uint8_t)req;
    if (xQueueSend(s_call_q, &r, 0) != pdTRUE) {
        return false;
    }
    sync_wake();
    return true;
}

void modem_call_set_numbers(char nums[][MODEM_CALL_NUMBER_LEN], int n)
{
    if (n > MODEM_CALL_MAX_NUMBERS) {
        n = MODEM_CALL_MAX_NUMBERS;
    }
    CALL_LOCK();   // the +CLIP filter reads the list in the modem task (PPP)
    for (int i = 0; i < n; i++) {
        strlcpy(s_nums[i], nums[i], MODEM_CALL_NUMBER_LEN);
    }
    s_nnum = n;
    CALL_UNLOCK();
}

static esp_err_t call_init(void)
{
    s_call_q = xQueueCreate(4, sizeof(uint8_t));
    return s_call_q ? ESP_OK : ESP_ERR_NO_MEM;
}

bool uplink_transport_has_work(void)
{
#ifdef CONFIG_BINDU_LTE_PPP
    return s_reject || (s_call_q && uxQueueMessagesWaiting(s_call_q) > 0);   // URCs: modem_rx()
#else
    size_t len = 0;
    uart_get_buffered_data_len(LTE_UART, &len);
    return len > 0 || s_reject || (s_call_q && uxQueueMessagesWaiting(s_call_q) > 0);
#endif
}

#else

static void call_poll(void)
{
}

static esp_err_t call_init(void)
{
    return ESP_OK;
}

bool uplink_transport_has_work(void)
{
    return false;
}

#endif

void uplink_transport_poll(void)
{
    drain_input();
    call_poll();
    gnss_poll();
}

// ---- transport interface ----

#ifdef CONFIG_BINDU_LTE_PPP

static void on_ip_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (id == IP_EVENT_PPP_GOT_IP) {
        const ip_event_got_ip_t *ev = data;
        ESP_LOGI(TAG, "PPP up, IP " IPSTR, IP2STR(&ev->ip_info.ip));
        xEventGroupSetBits(s_net, PPP_UP_BIT);
    } else if (id == IP_EVENT_PPP_LOST_IP) {
        ESP_LOGW(TAG, "PPP link lost");
        xEventGroupClearBits(s_net, PPP_UP_BIT);
    }
}

// CMUX framing errors / buffer overflows (no RTS/CTS wired). esp_modem itself logs UART
// "HW FIFO Overflow" / "Ring Buffer Full" and tries a CMUX recovery.
static void on_link_error(esp_modem_terminal_error_t err)
{
    static uint32_t s_errors;
    ESP_LOGW(TAG, "modem link error %d (%" PRIu32 " so far; overrun or CMUX checksum)", (int)err, ++s_errors);
}

esp_err_t uplink_transport_init(void)
{
    s_lock = xSemaphoreCreateMutex();   // first: modem_call_set_numbers() uses it even after a failed init
    s_net = xEventGroupCreate();
    if (s_lock == NULL || s_net == NULL) {
        return ESP_ERR_NO_MEM;
    }
    esp_err_t err = esp_netif_init();
    if (err != ESP_OK) {
        return err;
    }
    err = esp_event_loop_create_default();
    if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {   // already created elsewhere is fine
        return err;
    }
    esp_netif_config_t ncfg = ESP_NETIF_DEFAULT_PPP();
    s_ppp = esp_netif_new(&ncfg);
    if (s_ppp == NULL) {
        return ESP_ERR_NO_MEM;
    }
    esp_event_handler_register(IP_EVENT, IP_EVENT_PPP_GOT_IP, on_ip_event, NULL);
    esp_event_handler_register(IP_EVENT, IP_EVENT_PPP_LOST_IP, on_ip_event, NULL);

    esp_modem_dte_config_t dte = ESP_MODEM_DTE_DEFAULT_CONFIG();
    dte.dte_buffer_size = 2048;            // CMUX frames carry full PPP packets
    dte.task_stack_size = 6144;            // modem_rx() and the call URC scanner run in this task
    dte.uart_config.port_num = LTE_UART;
    dte.uart_config.baud_rate = CONFIG_BINDU_LTE_BAUD;
    dte.uart_config.tx_io_num = CONFIG_BINDU_LTE_TX_GPIO;
    dte.uart_config.rx_io_num = CONFIG_BINDU_LTE_RX_GPIO;
    dte.uart_config.rts_io_num = UART_PIN_NO_CHANGE;   // no RTS/CTS wired
    dte.uart_config.cts_io_num = UART_PIN_NO_CHANGE;
    dte.uart_config.flow_control = ESP_MODEM_FLOW_CONTROL_NONE;
    dte.uart_config.rx_buffer_size = CONFIG_BINDU_LTE_PPP_RX_BUF;
    dte.uart_config.tx_buffer_size = 1024;
    esp_modem_dce_config_t dce = ESP_MODEM_DCE_DEFAULT_CONFIG(CONFIG_BINDU_LTE_APN);
    // SIMCom A76xx: AT set of the SIM7600 family (AT+CMUX=0, ATD*99#).
    s_dce = esp_modem_new_dev(ESP_MODEM_DCE_SIM7600, &dte, &dce, s_ppp);
    if (s_dce == NULL) {
        return ESP_FAIL;
    }
    s_baud = CONFIG_BINDU_LTE_BAUD;
    esp_modem_set_error_cb(s_dce, on_link_error);
    err = esp_modem_set_urc(s_dce, modem_rx);
    if (err == ESP_OK) {
        err = call_init();
    }
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "A76xx modem (esp_modem, PPP over CMUX) on UART%d TX GPIO%d RX GPIO%d @ %d -> %d",
                 CONFIG_BINDU_LTE_UART_NUM, CONFIG_BINDU_LTE_TX_GPIO, CONFIG_BINDU_LTE_RX_GPIO,
                 CONFIG_BINDU_LTE_BAUD, CONFIG_BINDU_LTE_PPP_BAUD);
    }
    return err;
}

bool uplink_transport_connect(void)
{
    if (s_dce == NULL) {
        return false;
    }
    if (s_cmux) {
        if (xEventGroupWaitBits(s_net, PPP_UP_BIT, pdFALSE, pdTRUE, pdMS_TO_TICKS(5000)) & PPP_UP_BIT) {
            return true;
        }
        if (esp_timer_get_time() - s_cmux_since_us < PPP_IP_TIMEOUT_US) {
            return false;   // still negotiating; calls keep working on DLC2
        }
        ESP_LOGW(TAG, "no PPP link for %lld s - restarting the modem link", PPP_IP_TIMEOUT_US / 1000000);
        leave_cmux();
    }
    return bring_up();
}

bool uplink_transport_is_up(void)
{
    return s_net != NULL && (xEventGroupGetBits(s_net) & PPP_UP_BIT);
}

// uplink_transport_request(): transport_http.c (esp_http_client over the PPP esp_netif).

#else   // AT+HTTP over the plain UART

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
        err = call_init();
    }
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "A76xx modem on UART%d TX GPIO%d RX GPIO%d @ %d", CONFIG_BINDU_LTE_UART_NUM,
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
#endif
