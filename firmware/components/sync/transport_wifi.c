// Wi-Fi transport: STA with auto-reconnect, SNTP for real timestamps,
// esp_http_client POST. https:// URLs are verified with the ESP-IDF cert bundle.

#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "esp_crt_bundle.h"
#include "esp_event.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_netif_sntp.h"
#include "esp_wifi.h"
#include "uplink_transport.h"

static const char *TAG = "uplink_wifi";

#define GOT_IP_BIT   BIT0
#define HTTP_TIMEOUT_MS 10000

static EventGroupHandle_t s_events;
static bool s_started;

static void on_wifi_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        if (xEventGroupGetBits(s_events) & GOT_IP_BIT) {
            ESP_LOGW(TAG, "Wi-Fi lost - reconnecting");
        }
        xEventGroupClearBits(s_events, GOT_IP_BIT);
        esp_wifi_connect();   // the driver paces retries; the sync task just waits
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *ev = data;
        ESP_LOGI(TAG, "Wi-Fi up, IP " IPSTR, IP2STR(&ev->ip_info.ip));
        xEventGroupSetBits(s_events, GOT_IP_BIT);
    }
}

esp_err_t uplink_transport_init(void)
{
    s_events = xEventGroupCreate();
    if (s_events == NULL) {
        return ESP_ERR_NO_MEM;
    }
    if (strlen(CONFIG_BINDU_WIFI_SSID) == 0) {
        ESP_LOGW(TAG, "no Wi-Fi SSID set (menuconfig > Bindu alert uplink) - uplink disabled");
        return ESP_ERR_INVALID_STATE;
    }

    esp_err_t err = esp_netif_init();
    if (err != ESP_OK) {
        return err;
    }
    err = esp_event_loop_create_default();
    if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {   // already created elsewhere is fine
        return err;
    }
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    err = esp_wifi_init(&cfg);
    if (err != ESP_OK) {
        return err;
    }
    esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_wifi_event, NULL);
    esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_wifi_event, NULL);

    wifi_config_t wc = { 0 };
    strlcpy((char *)wc.sta.ssid, CONFIG_BINDU_WIFI_SSID, sizeof(wc.sta.ssid));
    strlcpy((char *)wc.sta.password, CONFIG_BINDU_WIFI_PASSWORD, sizeof(wc.sta.password));
    wc.sta.threshold.authmode = strlen(CONFIG_BINDU_WIFI_PASSWORD) ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
    wc.sta.pmf_cfg.capable = true;

    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(WIFI_MODE_STA);
    esp_wifi_set_config(WIFI_IF_STA, &wc);
    err = esp_wifi_start();
    if (err != ESP_OK) {
        return err;
    }

    // Real wall-clock time for event ts; syncs once Wi-Fi is up.
    esp_sntp_config_t sntp = ESP_NETIF_SNTP_DEFAULT_CONFIG(CONFIG_BINDU_NTP_SERVER);
    esp_netif_sntp_init(&sntp);

    s_started = true;
    ESP_LOGI(TAG, "connecting to \"%s\"", CONFIG_BINDU_WIFI_SSID);
    return ESP_OK;
}

bool uplink_transport_connect(void)
{
    if (!s_started) {
        return false;
    }
    return xEventGroupWaitBits(s_events, GOT_IP_BIT, pdFALSE, pdTRUE, pdMS_TO_TICKS(5000)) & GOT_IP_BIT;
}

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

void uplink_transport_poll(void)
{
}

bool uplink_transport_is_up(void)
{
    return s_started && (xEventGroupGetBits(s_events) & GOT_IP_BIT);
}
