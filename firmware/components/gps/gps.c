// GPS: keeps the last valid fix. Source is the NEO-6M on UART2 (NMEA, parsed here) or the
// A7672S modem GNSS (the LTE transport polls AT+CGNSSINFO and calls gps_set_fix()).
// Parses $GPRMC/$GNRMC (status A = valid) and $GPGGA/$GNGGA (quality > 0, sats, HDOP).
// Untested on hardware: the module is not fitted yet.

#include <stdlib.h>
#include <string.h>
#include "sdkconfig.h"
#include "esp_log.h"
#include "gps.h"

#ifdef CONFIG_BINDU_GPS_ENABLE

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/uart.h"
#include "esp_timer.h"
#include "binduos.h"
#include "bindu_pins.h"

static const char *TAG = "gps";

static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static gps_fix_t s_fix;
static bool s_have_fix;

#ifdef CONFIG_BINDU_GPS_SOURCE_NEO6M

#if defined(CONFIG_BINDU_UPLINK_LTE) && CONFIG_BINDU_LTE_UART_NUM == 2
#error "GPS uses UART2; set BINDU_LTE_UART_NUM to 1"
#endif

#define GPS_UART      UART_NUM_2
#define GPS_BAUD      9600
#define RX_BUF_LEN    1024
#define NMEA_LINE_MAX      100   // NMEA sentences are at most 82 chars
#define MAX_FIELDS    20

static uint8_t s_sats;    // latest GGA values, merged into the next RMC fix
static float s_hdop;

static int hexval(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

// "$...*hh": XOR of the bytes between '$' and '*' must equal hh.
static bool checksum_ok(const char *line)
{
    if (line[0] != '$') {
        return false;
    }
    uint8_t sum = 0;
    const char *p = line + 1;
    while (*p && *p != '*') {
        sum ^= (uint8_t)*p++;
    }
    if (*p != '*') {
        return false;
    }
    int hi = hexval(p[1]), lo = hexval(p[2]);
    return hi >= 0 && lo >= 0 && sum == (uint8_t)((hi << 4) | lo);
}

// Splits in place at ',' (and the '*'); empty fields stay as "".
static int split(char *s, char **f)
{
    int n = 0;
    f[n++] = s;
    for (; *s && n < MAX_FIELDS; s++) {
        if (*s == ',') {
            *s = '\0';
            f[n++] = s + 1;
        } else if (*s == '*') {
            *s = '\0';
            break;
        }
    }
    return n;
}

// ddmm.mmmm / dddmm.mmmm + hemisphere -> signed degrees.
static bool parse_coord(const char *v, const char *hemi, double *out)
{
    if (v[0] == '\0' || hemi[0] == '\0') {
        return false;
    }
    double raw = atof(v);
    int deg = (int)(raw / 100);
    double d = deg + (raw - deg * 100) / 60.0;
    if (hemi[0] == 'S' || hemi[0] == 'W') {
        d = -d;
    }
    *out = d;
    return true;
}

static void handle_rmc(char **f, int n)
{
    // $GxRMC,time,status,lat,N,lon,E,speed,course,date,...
    if (n < 7 || f[2][0] != 'A') {
        return;
    }
    double lat, lon;
    if (!parse_coord(f[3], f[4], &lat) || !parse_coord(f[5], f[6], &lon) ||
        lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return;
    }
    portENTER_CRITICAL(&s_lock);
    bool first = !s_have_fix;
    s_fix.lat = lat;
    s_fix.lon = lon;
    s_fix.sats = s_sats;
    s_fix.hdop = s_hdop;
    s_fix.mono_us = esp_timer_get_time();
    s_have_fix = true;
    portEXIT_CRITICAL(&s_lock);
    if (first) {
        ESP_LOGI(TAG, "first fix %.5f,%.5f (sats %u)", lat, lon, s_sats);
    }
}

static void handle_gga(char **f, int n)
{
    // $GxGGA,time,lat,N,lon,E,quality,sats,hdop,alt,...
    if (n < 9) {
        return;
    }
    int quality = atoi(f[6]);
    portENTER_CRITICAL(&s_lock);
    s_sats = quality > 0 ? (uint8_t)atoi(f[7]) : 0;
    s_hdop = quality > 0 ? (float)atof(f[8]) : 0;
    portEXIT_CRITICAL(&s_lock);
}

static void handle_line(char *line)
{
    if (!checksum_ok(line)) {
        return;
    }
    char *f[MAX_FIELDS];
    int n = split(line + 1, f);
    // Talker ID (GP, GN, ...) is ignored; only the sentence type matters.
    if (strlen(f[0]) != 5) {
        return;
    }
    const char *type = f[0] + 2;
    if (strcmp(type, "RMC") == 0) {
        handle_rmc(f, n);
    } else if (strcmp(type, "GGA") == 0) {
        handle_gga(f, n);
    }
}

static void gps_task(void *arg)
{
    static uint8_t buf[128];
    static char line[NMEA_LINE_MAX];
    size_t len = 0;
    for (;;) {
        int r = uart_read_bytes(GPS_UART, buf, sizeof(buf), pdMS_TO_TICKS(1000));
        for (int i = 0; i < r; i++) {
            char c = (char)buf[i];
            if (c == '$') {
                len = 0;
            }
            if (c == '\r' || c == '\n') {
                if (len > 0) {
                    line[len] = '\0';
                    handle_line(line);
                    len = 0;
                }
            } else if (len < NMEA_LINE_MAX - 1) {
                line[len++] = c;
            } else {
                len = 0;   // overlong garbage: drop it
            }
        }
    }
}

static esp_err_t neo6m_init(void)
{
    uart_config_t cfg = {
        .baud_rate = GPS_BAUD,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    esp_err_t err = uart_driver_install(GPS_UART, RX_BUF_LEN, 0, 0, NULL, 0);
    if (err == ESP_OK) {
        err = uart_param_config(GPS_UART, &cfg);
    }
    if (err == ESP_OK) {
        err = uart_set_pin(GPS_UART, BINDU_PIN_GPS_TX, BINDU_PIN_GPS_RX,
                           UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
    }
    if (err != ESP_OK) {
        // GPS is optional: alerts still go out without a location.
        ESP_LOGE(TAG, "UART2 setup failed (%s) - no location", esp_err_to_name(err));
        return ESP_OK;
    }
    if (xTaskCreatePinnedToCore(gps_task, "gps", 3072, NULL, BINDU_PRIO_GPS, NULL,
                                BINDU_CORE_NET) != pdPASS) {
        ESP_LOGE(TAG, "task create failed - no location");
        return ESP_OK;
    }
    ESP_LOGI(TAG, "NEO-6M on UART2 RX=GPIO%d TX=GPIO%d @%d", BINDU_PIN_GPS_RX, BINDU_PIN_GPS_TX,
             GPS_BAUD);
    return ESP_OK;
}

#endif  // CONFIG_BINDU_GPS_SOURCE_NEO6M

esp_err_t gps_init(void)
{
#ifdef CONFIG_BINDU_GPS_SOURCE_NEO6M
    return neo6m_init();
#else
    // Modem source: no UART or task here; the sync task feeds gps_set_fix().
    ESP_LOGI(TAG, "source: A7672S modem GNSS (polled by the LTE transport)");
    return ESP_OK;
#endif
}

void gps_set_fix(double lat, double lon, uint8_t sats, float hdop)
{
    portENTER_CRITICAL(&s_lock);
    bool first = !s_have_fix;
    s_fix.lat = lat;
    s_fix.lon = lon;
    s_fix.sats = sats;
    s_fix.hdop = hdop;
    s_fix.mono_us = esp_timer_get_time();
    s_have_fix = true;
    portEXIT_CRITICAL(&s_lock);
    if (first) {
        ESP_LOGI(TAG, "first fix %.5f,%.5f (sats %u)", lat, lon, sats);
    }
}

bool gps_get_last_fix(gps_fix_t *out)
{
    portENTER_CRITICAL(&s_lock);
    bool ok = s_have_fix;
    gps_fix_t f = s_fix;
    portEXIT_CRITICAL(&s_lock);
    if (!ok || out == NULL) {
        return ok;
    }
    int64_t age = (esp_timer_get_time() - f.mono_us) / 1000000;
    f.age_s = age < 0 ? 0 : (uint32_t)age;
    *out = f;
    return true;
}

#else  // GPS disabled: behave as if there is never a fix.

esp_err_t gps_init(void)
{
    return ESP_OK;
}

void gps_set_fix(double lat, double lon, uint8_t sats, float hdop)
{
    (void)lat; (void)lon; (void)sats; (void)hdop;
}

bool gps_get_last_fix(gps_fix_t *out)
{
    (void)out;
    return false;
}

#endif
