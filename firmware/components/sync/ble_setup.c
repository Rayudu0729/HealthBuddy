// BLE setup: ESP-IDF wifi_provisioning (scheme BLE, NimBLE, security 1 with a proof-of-
// possession) plus a custom endpoint "bindu-pair" that hands the backend pairing code to the
// app. UNTESTED on hardware.
//
// Name BINDU_<last 3 STA MAC bytes, upper hex>. PoP = 8 chars from 23456789ABCDEFGHJKMNPQRSTUVWXYZ,
// made once with esp_random() and kept in NVS "blesetup"/"pop" (the sticker code; logged at
// boot, never sent over the network).
//
// Flow: app writes Wi-Fi via prov-config -> watch connects (creds saved to NVS by the manager)
// -> sync task runs /pair/start -> "bindu-pair" reports the code -> app claims it -> token
// arrives -> "bindu-pair" reports paired -> ~5 s later provisioning stops and the BT memory is
// freed (cannot restart without a reboot). Also stops after BINDU_BLE_SETUP_TIMEOUT_S.
//
// "bindu-pair" response (request ignored):
//   {"wifi":"idle|connecting|connected|failed","pair":"none|code|paired|error"
//    [,"code":"123456","expires_in":587]}   code/expires_in only when pair == "code"

#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "nvs.h"
#include "wifi_provisioning/manager.h"
#include "wifi_provisioning/scheme_ble.h"
#include "sdkconfig.h"
#include "feedback.h"
#include "sync.h"
#include "ble_setup.h"
#include "pairing.h"
#include "uplink_transport.h"

static const char *TAG = "ble_setup";

#define NVS_NS            "blesetup"
#define POP_LEN           8
#define EP_NAME           "bindu-pair"
#define STOP_AFTER_PAIRED_US (5LL * 1000000)

static const char POP_ALPHABET[] = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";   // 31, no 0/O/1/I/L

typedef enum { BS_IDLE, BS_ACTIVE, BS_STOPPING, BS_RELEASED } bs_state_t;

static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static bs_state_t s_state;
static int64_t s_deadline_us;
static volatile bool s_have_creds;   // STA has an SSID (old or just received)
static volatile bool s_cred_fail;    // last provisioned creds failed (until new ones arrive)
static bool s_handler_registered;
static char s_pop[POP_LEN + 1];
static char s_name[16];

static bool pop_valid(const char *p)
{
    if (strlen(p) != POP_LEN) {
        return false;
    }
    for (int i = 0; i < POP_LEN; i++) {
        if (strchr(POP_ALPHABET, p[i]) == NULL || p[i] == '\0') {
            return false;
        }
    }
    return true;
}

static void load_pop(void)
{
    if (s_pop[0] != '\0') {
        return;
    }
    uint8_t mac[6] = { 0 };
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(s_name, sizeof(s_name), "BINDU_%02X%02X%02X", mac[3], mac[4], mac[5]);

    nvs_handle_t h;
    esp_err_t err = nvs_open(NVS_NS, NVS_READWRITE, &h);
    if (err == ESP_OK) {
        size_t len = sizeof(s_pop);
        if (nvs_get_str(h, "pop", s_pop, &len) == ESP_OK && pop_valid(s_pop)) {
            nvs_close(h);
            return;
        }
    }
    const size_t n = sizeof(POP_ALPHABET) - 1;
    for (int i = 0; i < POP_LEN;) {
        uint32_t r = esp_random() & 0xFF;
        if (r < 256 - (256 % n)) {   // reject to avoid modulo bias
            s_pop[i++] = POP_ALPHABET[r % n];
        }
    }
    s_pop[POP_LEN] = '\0';
    if (err == ESP_OK) {
        err = nvs_set_str(h, "pop", s_pop);
        if (err == ESP_OK) {
            err = nvs_commit(h);
        }
        nvs_close(h);
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "saving the setup code failed (%s) - it changes at next boot", esp_err_to_name(err));
    }
}

void ble_setup_log_code(void)
{
    load_pop();
    ESP_LOGI(TAG, "Setup code (PoP): %s  name: %s", s_pop, s_name);
}

static const char *wifi_state_name(void)
{
    if (uplink_transport_is_up()) {
        return "connected";
    }
    if (s_cred_fail) {
        return "failed";
    }
    return s_have_creds ? "connecting" : "idle";
}

// protocomm handler (NimBLE host task): cheap, no blocking. Response freed by protocomm.
static esp_err_t pair_ep_handler(uint32_t session_id, const uint8_t *inbuf, ssize_t inlen,
                                 uint8_t **outbuf, ssize_t *outlen, void *priv)
{
    char code[7] = "";
    int expires_in = 0;
    pairing_state_t ps = pairing_state(code, &expires_in);
    static const char *const PAIR_NAMES[] = { "none", "code", "paired", "error" };
    char buf[112];
    int n;
    if (ps == PAIRING_CODE) {
        n = snprintf(buf, sizeof(buf), "{\"wifi\":\"%s\",\"pair\":\"code\",\"code\":\"%s\",\"expires_in\":%d}",
                     wifi_state_name(), code, expires_in);
    } else {
        n = snprintf(buf, sizeof(buf), "{\"wifi\":\"%s\",\"pair\":\"%s\"}", wifi_state_name(), PAIR_NAMES[ps]);
    }
    *outbuf = (uint8_t *)strdup(buf);
    if (*outbuf == NULL) {
        return ESP_ERR_NO_MEM;
    }
    *outlen = n;
    return ESP_OK;
}

static void on_prov_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    switch (id) {
    case WIFI_PROV_CRED_RECV: {
        const wifi_sta_config_t *sta = data;
        ESP_LOGI(TAG, "Wi-Fi received for \"%s\" - connecting", (const char *)sta->ssid);
        s_cred_fail = false;
        s_have_creds = true;
        break;
    }
    case WIFI_PROV_CRED_FAIL: {
        const wifi_prov_sta_fail_reason_t *r = data;
        ESP_LOGE(TAG, "Wi-Fi failed (%s) - app can retry",
                 *r == WIFI_PROV_STA_AUTH_ERROR ? "wrong password" : "network not found");
        s_cred_fail = true;
        s_have_creds = false;
        wifi_prov_mgr_reset_sm_state_on_failure();   // event loop task, manager lock is free
        break;
    }
    case WIFI_PROV_CRED_SUCCESS:
        ESP_LOGI(TAG, "Wi-Fi connected via BLE setup (saved to NVS)");
        break;
    default:
        break;
    }
}

static void setup_task(void *arg)
{
    int64_t paired_at = -1;
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(1000));
        int64_t now = esp_timer_get_time();
        const char *why = NULL;
        if (sync_is_paired() && uplink_transport_is_up()) {
            if (paired_at < 0) {
                paired_at = now;
            } else if (now - paired_at >= STOP_AFTER_PAIRED_US) {
                why = "paired";
            }
        } else {
            paired_at = -1;
        }
        taskENTER_CRITICAL(&s_mux);
        if (why == NULL && now >= s_deadline_us) {
            why = "timeout";
        }
        if (why != NULL) {
            s_state = BS_STOPPING;
        }
        taskEXIT_CRITICAL(&s_mux);
        if (why != NULL) {
            ESP_LOGW(TAG, "BLE setup off (%s) - freeing BT memory", why);
            wifi_prov_mgr_deinit();   // stops the service; FREE_BTDM releases BT memory on DEINIT
            taskENTER_CRITICAL(&s_mux);
            s_state = BS_RELEASED;
            taskEXIT_CRITICAL(&s_mux);
            if (s_have_creds && !uplink_transport_is_up()) {
                esp_wifi_connect();
            }
            vTaskDelete(NULL);
        }
    }
}

bool ble_setup_get_code(char code[9])
{
    taskENTER_CRITICAL(&s_mux);
    bool active = s_state == BS_ACTIVE;
    if (active) {
        memcpy(code, s_pop, sizeof(s_pop));
    }
    taskEXIT_CRITICAL(&s_mux);
    return active;
}

bool ble_setup_owns_wifi(void)
{
    taskENTER_CRITICAL(&s_mux);
    bool active = s_state == BS_ACTIVE || s_state == BS_STOPPING;
    taskEXIT_CRITICAL(&s_mux);
    return active;
}

esp_err_t ble_setup_start(void)
{
    int64_t deadline = esp_timer_get_time() + (int64_t)CONFIG_BINDU_BLE_SETUP_TIMEOUT_S * 1000000;
    taskENTER_CRITICAL(&s_mux);
    bs_state_t st = s_state;
    if (st == BS_ACTIVE) {
        s_deadline_us = deadline;
    }
    taskEXIT_CRITICAL(&s_mux);
    if (st == BS_ACTIVE) {
        ESP_LOGI(TAG, "BLE setup already on - timeout restarted");
        return ESP_OK;
    }
    if (st != BS_IDLE) {
        return ESP_ERR_NOT_SUPPORTED;   // BT memory freed: only a reboot brings BLE back
    }
    load_pop();

    wifi_prov_mgr_config_t cfg = {
        .scheme = wifi_prov_scheme_ble,
        .scheme_event_handler = WIFI_PROV_SCHEME_BLE_EVENT_HANDLER_FREE_BTDM,
        .wifi_prov_conn_cfg = { .wifi_conn_attempts = 3 },
    };
    esp_err_t err = wifi_prov_mgr_init(cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "provisioning init failed (%s)", esp_err_to_name(err));
        return err;
    }
    if (!s_handler_registered) {
        esp_event_handler_register(WIFI_PROV_EVENT, ESP_EVENT_ANY_ID, on_prov_event, NULL);
        s_handler_registered = true;
    }
    wifi_prov_mgr_disable_auto_stop(1000);   // keep BLE up after Wi-Fi until pairing is done
    wifi_prov_mgr_endpoint_create(EP_NAME);

    // start_provisioning blanks the STA config in RAM and disconnects; put existing creds back
    // so an already-configured but unpaired watch keeps (re)connecting.
    wifi_config_t old = { 0 };
    esp_wifi_get_config(WIFI_IF_STA, &old);

    err = wifi_prov_mgr_start_provisioning(WIFI_PROV_SECURITY_1, s_pop, s_name, NULL);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "provisioning start failed (%s)", esp_err_to_name(err));
        wifi_prov_mgr_deinit();
        taskENTER_CRITICAL(&s_mux);
        s_state = BS_RELEASED;   // deinit freed the BT memory
        taskEXIT_CRITICAL(&s_mux);
        return err;
    }
    wifi_prov_mgr_endpoint_register(EP_NAME, pair_ep_handler, NULL);

    taskENTER_CRITICAL(&s_mux);
    s_deadline_us = deadline;
    s_state = BS_ACTIVE;
    taskEXIT_CRITICAL(&s_mux);

    s_cred_fail = false;
    s_have_creds = old.sta.ssid[0] != '\0';
    if (s_have_creds) {
        esp_wifi_set_storage(WIFI_STORAGE_RAM);   // NVS copy (if any) is unchanged
        esp_wifi_set_config(WIFI_IF_STA, &old);
        esp_wifi_connect();
    }

    if (xTaskCreate(setup_task, "blesetup", 3072, NULL, 3, NULL) != pdPASS) {
        ESP_LOGE(TAG, "no memory for the setup task - BLE setup stays on until reboot");
    }
    ESP_LOGW(TAG, "===== BLE SETUP ON: Bindu app > Add watch, %s, setup code on the sticker (%d min) =====",
             s_name, CONFIG_BINDU_BLE_SETUP_TIMEOUT_S / 60);
    feedback_play(FEEDBACK_SETUP_MODE);
    return ESP_OK;
}
