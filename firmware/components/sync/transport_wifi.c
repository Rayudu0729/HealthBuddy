// Wi-Fi transport: STA with auto-reconnect, SNTP for real timestamps,
// POST through transport_http.c (esp_http_client, ESP-IDF cert bundle for https://).
// Credentials: saved by BLE setup (NVS) win, menuconfig SSID/password are the fallback.

#include <stdio.h>
#include <string.h>
#include <time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_netif_sntp.h"
#include "esp_wifi.h"
#include "sdkconfig.h"
#include "sync.h"
#include "uplink_transport.h"
#if CONFIG_BINDU_BLE_SETUP
#include "ble_setup.h"
#endif

static const char *TAG = "uplink_wifi";

#define GOT_IP_BIT   BIT0

static EventGroupHandle_t s_events;
static bool s_started;
static bool s_sntp_ready;

static void on_time_sync(struct timeval *tv)
{
    struct tm local;
    char stamp[32];
    localtime_r(&tv->tv_sec, &local);
    strftime(stamp, sizeof(stamp), "%Y-%m-%d %H:%M:%S %Z", &local);
    ESP_LOGI(TAG, "Clock synced via SNTP: %s", stamp);
}

static void on_wifi_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        if (xEventGroupGetBits(s_events) & GOT_IP_BIT) {
            ESP_LOGW(TAG, "Wi-Fi lost - reconnecting");
        }
        xEventGroupClearBits(s_events, GOT_IP_BIT);
#if CONFIG_BINDU_BLE_SETUP
        if (ble_setup_owns_wifi()) {
            return;
        }
#endif
        esp_wifi_connect();   // the driver paces retries; the sync task just waits
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *ev = data;
        ESP_LOGI(TAG, "Wi-Fi up, IP " IPSTR, IP2STR(&ev->ip_info.ip));
        if (s_sntp_ready && !(xEventGroupGetBits(s_events) & GOT_IP_BIT)) {
            esp_err_t err = esp_netif_sntp_start();
            if (err != ESP_OK) {
                ESP_LOGW(TAG, "SNTP start failed (%s)", esp_err_to_name(err));
            }
        }
        xEventGroupSetBits(s_events, GOT_IP_BIT);
    }
}

esp_err_t uplink_transport_init(void)
{
    s_events = xEventGroupCreate();
    if (s_events == NULL) {
        return ESP_ERR_NO_MEM;
    }
    bool kconfig_ssid = strlen(CONFIG_BINDU_WIFI_SSID) > 0;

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

    // esp_wifi_init loaded any STA config saved in NVS (BLE setup); it wins over menuconfig.
    wifi_config_t wc = { 0 };
    esp_wifi_get_config(WIFI_IF_STA, &wc);
    bool nvs_creds = wc.sta.ssid[0] != '\0';
    bool have_creds = nvs_creds || kconfig_ssid;
#if !CONFIG_BINDU_BLE_SETUP
    if (!have_creds) {
        ESP_LOGW(TAG, "no Wi-Fi SSID set (menuconfig > Bindu alert uplink) - uplink disabled");
        return ESP_ERR_INVALID_STATE;
    }
#endif

    esp_wifi_set_mode(WIFI_MODE_STA);
    if (!nvs_creds && kconfig_ssid) {
        memset(&wc, 0, sizeof(wc));
        strlcpy((char *)wc.sta.ssid, CONFIG_BINDU_WIFI_SSID, sizeof(wc.sta.ssid));
        strlcpy((char *)wc.sta.password, CONFIG_BINDU_WIFI_PASSWORD, sizeof(wc.sta.password));
        wc.sta.threshold.authmode = strlen(CONFIG_BINDU_WIFI_PASSWORD) ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
        wc.sta.pmf_cfg.capable = true;
        esp_wifi_set_storage(WIFI_STORAGE_RAM);   // menuconfig creds are not written to NVS
        esp_wifi_set_config(WIFI_IF_STA, &wc);
    }
    err = esp_wifi_start();
    if (err != ESP_OK) {
        return err;
    }

    // The hotspot can become available long after boot. Start or restart SNTP on IP acquisition.
    esp_sntp_config_t sntp = ESP_NETIF_SNTP_DEFAULT_CONFIG(CONFIG_BINDU_NTP_SERVER);
    sntp.start = false;
    sntp.sync_cb = on_time_sync;
    err = esp_netif_sntp_init(&sntp);
    s_sntp_ready = err == ESP_OK;
    if (!s_sntp_ready) {
        ESP_LOGW(TAG, "SNTP init failed (%s)", esp_err_to_name(err));
    }

    s_started = true;
    if (have_creds) {
        ESP_LOGI(TAG, "connecting to \"%s\"%s", (const char *)wc.sta.ssid, nvs_creds ? " (saved by BLE setup)" : "");
    } else {
        ESP_LOGW(TAG, "no Wi-Fi configured - waiting for BLE setup");
    }
#if CONFIG_BINDU_BLE_SETUP
    ble_setup_log_code();
    if (!have_creds || !sync_is_paired()) {
        esp_err_t e = ble_setup_start();
        if (e == ESP_OK) {
            return ESP_OK;   // Provisioning starts Wi-Fi after it configures the station.
        }
        ESP_LOGE(TAG, "BLE setup did not start (%s)", esp_err_to_name(e));
    }
#endif
    if (have_creds) {
        esp_wifi_connect();
    }
    return ESP_OK;
}

bool uplink_transport_connect(void)
{
    if (!s_started) {
        return false;
    }
    return xEventGroupWaitBits(s_events, GOT_IP_BIT, pdFALSE, pdTRUE, pdMS_TO_TICKS(5000)) & GOT_IP_BIT;
}

void uplink_transport_poll(void)
{
}

bool uplink_transport_has_work(void)
{
    return false;
}

bool uplink_transport_is_up(void)
{
    return s_started && (xEventGroupGetBits(s_events) & GOT_IP_BIT);
}
