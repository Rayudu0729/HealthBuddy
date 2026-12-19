// Bindu RND: XIAO ESP32-S3 Plus + A7672S only (no other board parts).
// SOS button short press: POST SOS event (with GPS if fresh) -> SMS caregiver -> call caregiver.
// Long press (>= 2 s): hang up. Caregiver calls are answered. GNSS polled in the background,
// HEARTBEAT posted every CONFIG_GSM_HEARTBEAT_MIN minutes. Not run on hardware yet.

#include <inttypes.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"
#include "modem.h"

#define LONG_PRESS_MS 2000
#define FIX_MAX_AGE_S 600    // send GPS with SOS only if the fix is younger than this

static const char *TAG = "gsm";

static double s_lat, s_lon;
static int64_t s_fix_us;      // 0 = no fix yet

static int64_t now_ms(void)
{
    return esp_timer_get_time() / 1000;
}

static bool fix_age(int *age_s)
{
    if (s_fix_us == 0) {
        return false;
    }
    *age_s = (int)((esp_timer_get_time() - s_fix_us) / 1000000);
    return *age_s <= FIX_MAX_AGE_S;
}

static void uuid4(char out[37])
{
    uint8_t b[16];
    esp_fill_random(b, sizeof(b));
    b[6] = (b[6] & 0x0F) | 0x40;
    b[8] = (b[8] & 0x3F) | 0x80;
    snprintf(out, 37, "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
             b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13],
             b[14], b[15]);
}

// POST /api/v1/events. Returns the HTTP status, 0 = not sent.
static int post_event(const char *type, const char *mode, bool with_location)
{
    const char *base = CONFIG_GSM_BACKEND_URL;
    if (base[0] == '\0' || CONFIG_GSM_DEVICE_TOKEN[0] == '\0') {
        ESP_LOGW(TAG, "%s not posted: backend URL or device token not set (menuconfig)", type);
        return 0;
    }
    char ts[32];
    if (!modem_utc_iso(ts, sizeof(ts))) {
        ESP_LOGW(TAG, "%s not posted: no network time yet", type);
        return 0;
    }
    char id[37];
    uuid4(id);
    char json[320];
    int n = snprintf(json, sizeof(json), "{\"event_id\":\"%s\",\"type\":\"%s\",\"ts\":\"%s\",\"mode\":\"%s\"",
                     id, type, ts, mode);
    int age;
    if (with_location && fix_age(&age)) {
        n += snprintf(json + n, sizeof(json) - n, ",\"lat\":%.6f,\"lon\":%.6f,\"fix_age_s\":%d", s_lat,
                      s_lon, age);
    }
    snprintf(json + n, sizeof(json) - n, "}");

    char url[200];
    size_t blen = strlen(base);
    snprintf(url, sizeof(url), "%.*s/api/v1/events", (int)(base[blen - 1] == '/' ? blen - 1 : blen), base);
    int status = modem_http_post(url, CONFIG_GSM_DEVICE_TOKEN, json);
    ESP_LOGI(TAG, "POST %s -> %d %s", type, status, json);
    return status;
}

static void sos(void)
{
    const char *number = CONFIG_GSM_CAREGIVER_NUMBER;
    ESP_LOGW(TAG, "SOS pressed");

#ifdef CONFIG_GSM_SOS_POST
    post_event("SOS", "ALERT", true);
#endif

#ifdef CONFIG_GSM_SOS_SMS
    if (number[0]) {
        char text[160];
        int age;
        if (fix_age(&age)) {
            snprintf(text, sizeof(text), "Bindu SOS (GSM test). Location: https://maps.google.com/?q=%.6f,%.6f (GPS fix %d s old)",
                     s_lat, s_lon, age);
        } else {
            snprintf(text, sizeof(text), "Bindu SOS (GSM test). Location: no GPS fix");
        }
        modem_sms_send(number, text);
    } else {
        ESP_LOGW(TAG, "no SMS: caregiver number not set (menuconfig)");
    }
#endif

#ifdef CONFIG_GSM_SOS_CALL
    if (number[0]) {
        modem_call_dial(number);
    } else {
        ESP_LOGW(TAG, "no call: caregiver number not set (menuconfig)");
    }
#endif
}

static void poll_gnss(void)
{
    double lat, lon;
    int sats;
    if (modem_gnss_fix(&lat, &lon, &sats)) {
        s_lat = lat;
        s_lon = lon;
        s_fix_us = esp_timer_get_time();
        ESP_LOGI(TAG, "GPS fix %.6f,%.6f sats %d  https://maps.google.com/?q=%.6f,%.6f", lat, lon, sats,
                 lat, lon);
    } else {
        int age;
        bool fresh = fix_age(&age);
        ESP_LOGI(TAG, "GPS no fix (last fix %s)", s_fix_us == 0 ? "never" : fresh ? "still fresh" : "too old");
    }
}

void app_main(void)
{
    ESP_LOGI(TAG, "Bindu GSM test: XIAO ESP32-S3 Plus + A7672S");

    const gpio_num_t btn = (gpio_num_t)CONFIG_GSM_SOS_GPIO;
    const gpio_config_t io = {
        .pin_bit_mask = 1ULL << btn,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&io));

    while (!modem_start()) {
        ESP_LOGW(TAG, "modem bring-up failed, retry in 10 s");
        vTaskDelay(pdMS_TO_TICKS(10000));
    }
    ESP_LOGI(TAG, "ready: press SOS (GPIO%d) for SOS, hold 2 s to hang up", (int)btn);

#if CONFIG_GSM_HEARTBEAT_MIN > 0
    post_event("HEARTBEAT", "DAY", false);   // first backend check right after boot
#endif

    int64_t next_gnss = now_ms();
#if CONFIG_GSM_HEARTBEAT_MIN > 0
    int64_t next_hb = now_ms() + (int64_t)CONFIG_GSM_HEARTBEAT_MIN * 60000;
#endif
    int64_t down_since = 0;
    int stable = 1, last_raw = 1, same = 0;

    for (;;) {
        modem_poll_urc(CONFIG_GSM_CAREGIVER_NUMBER);

        // button, 20 ms poll, 3 equal samples = debounced
        int raw = gpio_get_level(btn);
        same = raw == last_raw ? same + 1 : 0;
        last_raw = raw;
        if (same >= 3 && raw != stable) {
            stable = raw;
            if (stable == 0) {
                down_since = now_ms();
            } else if (down_since) {
                int64_t held = now_ms() - down_since;
                down_since = 0;
                if (held >= LONG_PRESS_MS) {
                    ESP_LOGI(TAG, "hang up: %s", modem_call_hangup() ? "ok" : "FAILED");
                } else {
                    sos();
                }
            }
        }

        if (now_ms() >= next_gnss) {
            next_gnss = now_ms() + (int64_t)CONFIG_GSM_GNSS_POLL_S * 1000;
            poll_gnss();
        }
#if CONFIG_GSM_HEARTBEAT_MIN > 0
        if (now_ms() >= next_hb) {
            next_hb = now_ms() + (int64_t)CONFIG_GSM_HEARTBEAT_MIN * 60000;
            post_event("HEARTBEAT", "DAY", false);
        }
#endif
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}
