// uplink_transport_request() over esp_http_client and the default esp_netif. Shared by the Wi-Fi
// transport and the LTE PPP transport (BINDU_LTE_PPP: the modem's PPP link is the esp_netif).
// https:// URLs are verified with the ESP-IDF cert bundle.

#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <sys/time.h>
#include <time.h>
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "sdkconfig.h"
#include "uplink_transport.h"
#include "utc_date.h"

#define HTTP_TIMEOUT_MS 10000
#ifdef CONFIG_BINDU_UPLINK_WIFI
#define CLOCK_MIN_EPOCH 1735689600  // 2025-01-01, same threshold as the OLED

static esp_err_t capture_server_date(esp_http_client_event_t *event)
{
    if (event->event_id != HTTP_EVENT_ON_HEADER || strcasecmp(event->header_key, "Date") != 0) {
        return ESP_OK;
    }

    struct tm utc = { 0 };
    const char *end = strptime(event->header_value, "%a, %d %b %Y %H:%M:%S GMT", &utc);
    if (end && *end == '\0') {
        time_t *server_time = event->user_data;
        *server_time = days_from_civil(utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday) * 86400
                       + utc.tm_hour * 3600 + utc.tm_min * 60 + utc.tm_sec;
    }
    return ESP_OK;
}
#endif

esp_err_t uplink_transport_request(const char *url, const char *bearer_token, const char *body,
                                   int *http_status, char *resp, size_t resp_len)
{
    *http_status = 0;
    if (resp && resp_len) {
        resp[0] = '\0';
    }
    esp_http_client_config_t cfg = {
        .url = url,
        .method = HTTP_METHOD_POST,
        .timeout_ms = HTTP_TIMEOUT_MS,
    };
    if (strncmp(url, "https://", 8) == 0) {
        cfg.crt_bundle_attach = esp_crt_bundle_attach;
    }
#ifdef CONFIG_BINDU_UPLINK_WIFI
    time_t server_time = 0;
    if (cfg.crt_bundle_attach && time(NULL) < CLOCK_MIN_EPOCH) {
        cfg.event_handler = capture_server_date;
        cfg.user_data = &server_time;
    }
#endif
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (c == NULL) {
        return ESP_ERR_NO_MEM;
    }

    esp_http_client_set_header(c, "Content-Type", "application/json");
    if (bearer_token != NULL) {
        char auth[128];
        snprintf(auth, sizeof(auth), "Bearer %s", bearer_token);
        esp_http_client_set_header(c, "Authorization", auth);
    }

    int len = (int)strlen(body);
    esp_err_t err = esp_http_client_open(c, len);
    if (err == ESP_OK) {
        int sent = 0;
        while (sent < len) {
            int w = esp_http_client_write(c, body + sent, len - sent);
            if (w <= 0) {
                err = ESP_FAIL;
                break;
            }
            sent += w;
        }
    }
    if (err == ESP_OK) {
        if (esp_http_client_fetch_headers(c) < 0) {
            err = ESP_FAIL;
        } else {
            *http_status = esp_http_client_get_status_code(c);
#ifdef CONFIG_BINDU_UPLINK_WIFI
            // Use the authenticated backend response as a fallback if SNTP hasn't set the clock.
            if (*http_status >= 200 && *http_status < 300 &&
                server_time >= CLOCK_MIN_EPOCH && time(NULL) < CLOCK_MIN_EPOCH) {
                struct timeval tv = { .tv_sec = server_time };
                if (settimeofday(&tv, NULL) == 0) {
                    struct tm local;
                    char stamp[32];
                    localtime_r(&server_time, &local);
                    strftime(stamp, sizeof(stamp), "%Y-%m-%d %H:%M:%S %Z", &local);
                    ESP_LOGI("uplink_http", "Clock synced via HTTPS: %s", stamp);
                }
            }
#endif
            if (resp && resp_len > 1) {
                int n = esp_http_client_read_response(c, resp, (int)resp_len - 1);
                resp[n > 0 ? n : 0] = '\0';
            } else {
                esp_http_client_flush_response(c, NULL);
            }
        }
    }
    esp_http_client_cleanup(c);
    return err;
}
