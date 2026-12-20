// Watch pairing by code (backend/API.md "Watch pairing"). UNTESTED on hardware.
//
// Token source: a non-empty CONFIG_BINDU_DEVICE_TOKEN always wins (pairing and re-pairing
// disabled). Otherwise the token comes from NVS namespace "pair" ("token", "dev_id"),
// cached in RAM.
//
// Unpaired, the sync task calls pairing_tick() while the link is up:
//   START: POST /pair/start {hardware_id} -> 201 {code, secret, expires_in, poll_s}
//          -> log banner, publish BINDU_EVT_PAIR_CODE (voice says it) -> POLL;
//          error / 429 -> backoff 2..60 s -> START
//   POLL:  every BINDU_PAIR_POLL_S POST /pair/status {hardware_id, secret}
//          pending -> banner again every 30 s; paired -> token + device_id to NVS,
//          BINDU_EVT_PAIRED, ALERT_SENT feedback; 410 or local expiry -> START
// hardware_id = Wi-Fi STA MAC as 12 lowercase hex (identifies, does not authenticate).

#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "cJSON.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_timer.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "sdkconfig.h"
#include "binduos.h"
#include "feedback.h"
#include "sync.h"
#include "pairing.h"
#include "uplink_transport.h"

static const char *TAG = "sync";

#define NVS_NS            "pair"
#define TOKEN_MAX         64
#define DEV_ID_MAX        40
#define BANNER_EVERY_US   (30LL * 1000000)
#define BACKOFF_MIN_MS    2000
#define BACKOFF_MAX_MS    60000

static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static volatile int s_load_state;   // 0 = not loaded, 1 = loading, 2 = loaded
static bool s_kconfig;
static char s_token[TOKEN_MAX + 1];
static char s_dev_id[DEV_ID_MAX];
static char s_hwid[13];
static bool s_code_valid;
static char s_code[7];
static char s_secret[48];
static bool s_start_err;        // last /pair/start failed (BLE setup reports pair:"error")
static int64_t s_code_exp_us;   // copy of s_expires_us under s_mux for other tasks

// Pairing state machine (sync task only).
typedef enum { PS_START, PS_POLL } pstate_t;
static pstate_t s_ps = PS_START;
static int64_t s_next_us, s_expires_us, s_next_banner_us;
static uint32_t s_backoff_ms, s_poll_ms;

// ---------------------------------------------------------------- token store

static esp_err_t ensure_nvs(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "NVS partition reset (%s)", esp_err_to_name(err));
        nvs_flash_erase();
        err = nvs_flash_init();
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "NVS init failed (%s)", esp_err_to_name(err));
    }
    return err;
}

void pairing_load(void)
{
    if (s_load_state == 2) {
        return;
    }
    taskENTER_CRITICAL(&s_mux);
    bool mine = s_load_state == 0;
    if (mine) {
        s_load_state = 1;
    }
    taskEXIT_CRITICAL(&s_mux);
    if (!mine) {
        while (s_load_state != 2) {   // another task is loading (a few ms)
            vTaskDelay(1);
        }
        return;
    }

    char tok[TOKEN_MAX + 1] = "";
    char dev[DEV_ID_MAX] = "";
    bool kconfig = CONFIG_BINDU_DEVICE_TOKEN[0] != '\0';
    esp_err_t nvs_ok = ensure_nvs();
    if (kconfig) {
        strlcpy(tok, CONFIG_BINDU_DEVICE_TOKEN, sizeof(tok));
        strlcpy(dev, CONFIG_BINDU_DEVICE_ID, sizeof(dev));
    } else if (nvs_ok == ESP_OK) {
        nvs_handle_t h;
        if (nvs_open(NVS_NS, NVS_READONLY, &h) == ESP_OK) {
            size_t tl = sizeof(tok), dl = sizeof(dev);
            if (nvs_get_str(h, "token", tok, &tl) != ESP_OK || nvs_get_str(h, "dev_id", dev, &dl) != ESP_OK) {
                tok[0] = dev[0] = '\0';
            }
            nvs_close(h);
        }
    }
    uint8_t mac[6] = { 0 };
    esp_read_mac(mac, ESP_MAC_WIFI_STA);

    taskENTER_CRITICAL(&s_mux);
    s_kconfig = kconfig;
    memcpy(s_token, tok, sizeof(s_token));
    memcpy(s_dev_id, dev, sizeof(s_dev_id));
    snprintf(s_hwid, sizeof(s_hwid), "%02x%02x%02x%02x%02x%02x", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    s_load_state = 2;
    taskEXIT_CRITICAL(&s_mux);
}

bool pairing_kconfig_token(void)
{
    pairing_load();
    return s_kconfig;
}

bool sync_get_token(char *out, size_t len)
{
    pairing_load();
    taskENTER_CRITICAL(&s_mux);
    bool ok = s_token[0] != '\0' && strlen(s_token) < len;
    if (len > 0) {
        if (ok) {
            memcpy(out, s_token, strlen(s_token) + 1);
        } else {
            out[0] = '\0';
        }
    }
    taskEXIT_CRITICAL(&s_mux);
    return ok;
}

bool sync_is_paired(void)
{
    if (CONFIG_BINDU_DEVICE_TOKEN[0] != '\0') {
        return true;
    }
    pairing_load();
    return s_token[0] != '\0';
}

bool sync_get_pairing(char code[7], char secret[48], char hwid[13])
{
    pairing_load();
    taskENTER_CRITICAL(&s_mux);
    bool ok = s_code_valid && s_token[0] == '\0';
    if (ok) {
        memcpy(code, s_code, 7);
        memcpy(secret, s_secret, 48);
        memcpy(hwid, s_hwid, 13);
    }
    taskEXIT_CRITICAL(&s_mux);
    return ok;
}

void pairing_device_id(char *out, size_t len)
{
    pairing_load();
    taskENTER_CRITICAL(&s_mux);
    strlcpy(out, s_dev_id[0] ? s_dev_id : "unpaired", len);
    taskEXIT_CRITICAL(&s_mux);
}

static void store_token(const char *tok, const char *dev)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NVS_NS, NVS_READWRITE, &h);
    if (err == ESP_OK) {
        err = nvs_set_str(h, "token", tok);
        if (err == ESP_OK) {
            err = nvs_set_str(h, "dev_id", dev);
        }
        if (err == ESP_OK) {
            err = nvs_commit(h);
        }
        nvs_close(h);
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "saving the device token failed (%s) - paired until reboot only", esp_err_to_name(err));
    }
    taskENTER_CRITICAL(&s_mux);
    strlcpy(s_token, tok, sizeof(s_token));
    strlcpy(s_dev_id, dev, sizeof(s_dev_id));
    s_code_valid = false;
    taskEXIT_CRITICAL(&s_mux);
}

void pairing_forget(const char *why)
{
    pairing_load();
    if (s_kconfig) {
        return;
    }
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) == ESP_OK) {
        nvs_erase_key(h, "token");
        nvs_erase_key(h, "dev_id");
        nvs_commit(h);
        nvs_close(h);
    }
    taskENTER_CRITICAL(&s_mux);
    s_token[0] = '\0';
    s_dev_id[0] = '\0';
    s_code_valid = false;
    s_start_err = false;
    taskEXIT_CRITICAL(&s_mux);
    s_ps = PS_START;
    s_next_us = 0;
    s_backoff_ms = 0;
    ESP_LOGW(TAG, "device token cleared (%s) - watch is NOT paired, alerts stay local", why);
}

pairing_state_t pairing_state(char code[7], int *expires_in_s)
{
    pairing_load();
    int64_t now = esp_timer_get_time();
    pairing_state_t st;
    taskENTER_CRITICAL(&s_mux);
    if (s_kconfig || s_token[0] != '\0') {
        st = PAIRING_PAIRED;
    } else if (s_code_valid && s_code_exp_us > now) {
        st = PAIRING_CODE;
        memcpy(code, s_code, 7);
        *expires_in_s = (int)((s_code_exp_us - now) / 1000000);
    } else {
        st = s_start_err ? PAIRING_ERROR : PAIRING_NONE;
    }
    taskEXIT_CRITICAL(&s_mux);
    return st;
}

bool sync_get_pairing_code(char code[7])
{
    int expires_in_s;
    return pairing_state(code, &expires_in_s) == PAIRING_CODE;
}

// ---------------------------------------------------------------- requests

void pairing_url(char *out, size_t len, const char *path)
{
    const char *base = CONFIG_BINDU_BACKEND_URL;
    size_t n = strlen(base);
    while (n > 0 && base[n - 1] == '/') {
        n--;
    }
    snprintf(out, len, "%.*s%s", (int)n, base, path);
}

void pairing_release(void)
{
    char tok[TOKEN_MAX + 1];
    if (s_kconfig || !sync_get_token(tok, sizeof(tok))) {
        return;
    }
    char url[192];
    pairing_url(url, sizeof(url), "/api/v1/pair/release");
    int status = 0;
    esp_err_t err = uplink_transport_post(url, tok, "{}", &status);
    ESP_LOGW(TAG, "pair/release: %s, HTTP %d", esp_err_to_name(err), status);
}

static void banner(void)
{
    int64_t left_s = (s_expires_us - esp_timer_get_time()) / 1000000;
    int mins = left_s > 0 ? (int)((left_s + 59) / 60) : 0;
    ESP_LOGW(TAG, "===== PAIRING CODE %s (%d min) - Bindu app > Add watch =====", s_code, mins);
    s_next_banner_us = esp_timer_get_time() + BANNER_EVERY_US;
}

static void backoff(void)
{
    s_backoff_ms = s_backoff_ms ? s_backoff_ms * 2 : BACKOFF_MIN_MS;
    if (s_backoff_ms > BACKOFF_MAX_MS) {
        s_backoff_ms = BACKOFF_MAX_MS;
    }
    s_next_us = esp_timer_get_time() + (int64_t)s_backoff_ms * 1000;
}

static const char *json_str(const cJSON *root, const char *key)
{
    const cJSON *v = cJSON_GetObjectItemCaseSensitive(root, key);
    return cJSON_IsString(v) && v->valuestring ? v->valuestring : NULL;
}

static double json_num(const cJSON *root, const char *key, double def)
{
    const cJSON *v = cJSON_GetObjectItemCaseSensitive(root, key);
    return cJSON_IsNumber(v) ? v->valuedouble : def;
}

static bool is_code(const char *s)
{
    if (s == NULL || strlen(s) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) {
        if (s[i] < '0' || s[i] > '9') {
            return false;
        }
    }
    return true;
}

static void do_start(void)
{
    char url[192], body[64], resp[256];
    pairing_url(url, sizeof(url), "/api/v1/pair/start");
    snprintf(body, sizeof(body), "{\"hardware_id\":\"%s\"}", s_hwid);
    int status = 0;
    esp_err_t err = uplink_transport_request(url, NULL, body, &status, resp, sizeof(resp));
    if (err != ESP_OK || status != 201) {
        s_start_err = true;
        backoff();
        ESP_LOGW(TAG, "pair/start failed (%s, HTTP %d) - retry in %" PRIu32 " ms",
                 esp_err_to_name(err), status, s_backoff_ms);
        return;
    }
    cJSON *root = cJSON_Parse(resp);
    const char *code = root ? json_str(root, "code") : NULL;
    const char *secret = root ? json_str(root, "secret") : NULL;
    if (!is_code(code) || secret == NULL || secret[0] == '\0' || strlen(secret) >= sizeof(s_secret)) {
        cJSON_Delete(root);
        s_start_err = true;
        backoff();
        ESP_LOGE(TAG, "pair/start: unexpected reply - retry in %" PRIu32 " ms", s_backoff_ms);
        return;
    }
    double expires_in = json_num(root, "expires_in", 600);
    double poll_s = json_num(root, "poll_s", CONFIG_BINDU_PAIR_POLL_S);
    taskENTER_CRITICAL(&s_mux);
    strlcpy(s_code, code, sizeof(s_code));
    strlcpy(s_secret, secret, sizeof(s_secret));
    s_code_valid = true;
    taskEXIT_CRITICAL(&s_mux);
    cJSON_Delete(root);

    int64_t now = esp_timer_get_time();
    if (expires_in < 30 || expires_in > 3600) {
        expires_in = 600;
    }
    s_expires_us = now + (int64_t)(expires_in * 1000000);
    taskENTER_CRITICAL(&s_mux);
    s_code_exp_us = s_expires_us;
    s_start_err = false;
    taskEXIT_CRITICAL(&s_mux);
    s_poll_ms = CONFIG_BINDU_PAIR_POLL_S * 1000U;
    if (poll_s * 1000 > s_poll_ms && poll_s <= 60) {
        s_poll_ms = (uint32_t)(poll_s * 1000);
    }
    s_ps = PS_POLL;
    s_backoff_ms = 0;
    s_next_us = now + (int64_t)s_poll_ms * 1000;
    banner();
    bindu_publish(BINDU_EVT_PAIR_CODE, 0.0f);
}

static void do_poll(void)
{
    char url[192], body[128], resp[320];
    pairing_url(url, sizeof(url), "/api/v1/pair/status");
    snprintf(body, sizeof(body), "{\"hardware_id\":\"%s\",\"secret\":\"%s\"}", s_hwid, s_secret);
    int status = 0;
    esp_err_t err = uplink_transport_request(url, NULL, body, &status, resp, sizeof(resp));
    if (err == ESP_OK && status == 410) {
        ESP_LOGW(TAG, "pairing code expired - asking for a new one");
        taskENTER_CRITICAL(&s_mux);
        s_code_valid = false;
        taskEXIT_CRITICAL(&s_mux);
        s_ps = PS_START;
        s_next_us = 0;
        return;
    }
    if (err != ESP_OK || status != 200) {
        backoff();
        if (s_backoff_ms < s_poll_ms) {
            s_next_us = esp_timer_get_time() + (int64_t)s_poll_ms * 1000;
        }
        ESP_LOGW(TAG, "pair/status failed (%s, HTTP %d)", esp_err_to_name(err), status);
        return;
    }
    s_backoff_ms = 0;
    s_next_us = esp_timer_get_time() + (int64_t)s_poll_ms * 1000;

    cJSON *root = cJSON_Parse(resp);
    const char *st = root ? json_str(root, "status") : NULL;
    if (st != NULL && strcmp(st, "paired") == 0) {
        const char *tok = json_str(root, "token");
        const char *dev = json_str(root, "device_id");
        if (tok && dev && tok[0] && dev[0] && strlen(tok) <= TOKEN_MAX && strlen(dev) < DEV_ID_MAX) {
            store_token(tok, dev);
            ESP_LOGW(TAG, "===== PAIRED as %s - alerts now go to the family =====", dev);
            bindu_publish(BINDU_EVT_PAIRED, 0.0f);
            feedback_play(FEEDBACK_ALERT_SENT);
            s_next_us = 0;
        } else {
            ESP_LOGE(TAG, "pair/status: bad paired reply (token/device_id)");
        }
    } else if (st != NULL && strcmp(st, "pending") == 0) {
        if (esp_timer_get_time() >= s_next_banner_us) {
            banner();
        }
    } else {
        ESP_LOGW(TAG, "pair/status: unexpected reply");
    }
    cJSON_Delete(root);
}

uint32_t pairing_tick(void)
{
    pairing_load();
    if (s_kconfig || s_token[0] != '\0') {
        return 0;
    }
    int64_t now = esp_timer_get_time();
    if (s_ps == PS_POLL && now >= s_expires_us) {
        ESP_LOGW(TAG, "pairing code expired - asking for a new one");
        taskENTER_CRITICAL(&s_mux);
        s_code_valid = false;
        taskEXIT_CRITICAL(&s_mux);
        s_ps = PS_START;
        s_next_us = 0;
    }
    if (now >= s_next_us) {
        if (s_ps == PS_START) {
            do_start();
        } else {
            do_poll();
        }
    }
    if (s_token[0] != '\0') {
        return 0;   // just paired: deliver what queued meanwhile
    }
    now = esp_timer_get_time();
    return s_next_us > now ? (uint32_t)((s_next_us - now) / 1000) : 0;
}
