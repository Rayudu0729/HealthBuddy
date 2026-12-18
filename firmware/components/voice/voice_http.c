// HTTP calls to the backend voice API (backend/API.md):
//   POST /api/v1/voice/ask          WAV up, WAV reply down, X-Action header
//   GET  /api/v1/voice/prompt/:name If-None-Match / ETag cached prompts
//   POST /api/v1/pair/audio         spoken pairing code (no Authorization)

#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "voice_internal.h"

static const char *TAG = "voice_http";

typedef struct {
    char action[24];
    char etag[48];
} resp_hdrs_t;

static esp_err_t on_http_event(esp_http_client_event_t *e)
{
    resp_hdrs_t *h = e->user_data;
    if (e->event_id == HTTP_EVENT_ON_HEADER && h != NULL && e->header_key && e->header_value) {
        if (strcasecmp(e->header_key, "X-Action") == 0) {
            strlcpy(h->action, e->header_value, sizeof(h->action));
        } else if (strcasecmp(e->header_key, "ETag") == 0) {
            strlcpy(h->etag, e->header_value, sizeof(h->etag));
        } else if (strcasecmp(e->header_key, "X-Transcript") == 0) {
            ESP_LOGI(TAG, "transcript (url-encoded): %.120s", e->header_value);
        } else if (strcasecmp(e->header_key, "X-Reply") == 0) {
            ESP_LOGI(TAG, "reply (url-encoded): %.120s", e->header_value);
        }
    }
    return ESP_OK;
}

static esp_http_client_handle_t open_client(const char *path, esp_http_client_method_t method,
                                            int timeout_ms, resp_hdrs_t *hdrs, bool with_auth)
{
    char url[192];
    voice_url(url, sizeof(url), path);
    esp_http_client_config_t cfg = {
        .url = url,
        .method = method,
        .timeout_ms = timeout_ms,
        .event_handler = on_http_event,
        .user_data = hdrs,
        .buffer_size = 2048,      // X-Transcript / X-Reply headers can be long
        .buffer_size_tx = 1024,
    };
    if (strncmp(url, "https://", 8) == 0) {
        cfg.crt_bundle_attach = esp_crt_bundle_attach;
    }
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (c != NULL && with_auth) {
        char auth[160];
        voice_auth(auth, sizeof(auth));
        esp_http_client_set_header(c, "Authorization", auth);
    }
    return c;
}

static ai_action_t parse_action(const char *s)
{
    if (strcasecmp(s, "sos") == 0) {
        return AI_ACTION_SOS;
    }
    if (strcasecmp(s, "measure_vitals") == 0) {
        return AI_ACTION_MEASURE_VITALS;
    }
    return AI_ACTION_NONE;
}

// Reads a WAV body (max BINDU_AI_MAX_REPLY_KB) into PSRAM. No internal-RAM fallback: a large
// reply there could starve SOS/TLS of internal RAM; a missing voice reply is the lesser failure.
static esp_err_t read_wav(esp_http_client_handle_t c, int64_t content_len, uint8_t **out, size_t *out_len)
{
    size_t cap = (size_t)CONFIG_BINDU_AI_MAX_REPLY_KB * 1024;
    if (content_len > 0 && (size_t)content_len < cap) {
        cap = (size_t)content_len;
    }
    uint8_t *buf = heap_caps_malloc(cap, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (buf == NULL) {
        ESP_LOGE(TAG, "no memory for a %u byte reply", (unsigned)cap);
        return ESP_ERR_NO_MEM;
    }
    size_t n = 0;
    while (n < cap) {
        int r = esp_http_client_read(c, (char *)buf + n, (int)(cap - n));
        if (r <= 0) {
            break;
        }
        n += r;
    }
    if (content_len > 0 && n < (size_t)content_len && n == cap) {
        ESP_LOGW(TAG, "reply truncated to %u bytes (BINDU_AI_MAX_REPLY_KB)", (unsigned)n);
    }
    *out = buf;
    *out_len = n;
    return ESP_OK;
}

esp_err_t voice_http_pair_audio(const char *hwid, const char *secret, uint8_t **wav, size_t *len,
                                int *status)
{
    *wav = NULL;
    *len = 0;
    *status = 0;
    char body[128];
    int blen = snprintf(body, sizeof(body), "{\"hardware_id\":\"%s\",\"secret\":\"%s\"}", hwid, secret);
    esp_http_client_handle_t c = open_client("/api/v1/pair/audio", HTTP_METHOD_POST,
                                             CONFIG_BINDU_AI_HTTP_TIMEOUT_S * 1000, NULL, false);
    if (c == NULL) {
        return ESP_ERR_NO_MEM;
    }
    esp_http_client_set_header(c, "Content-Type", "application/json");
    esp_err_t err = esp_http_client_open(c, blen);
    if (err == ESP_OK && esp_http_client_write(c, body, blen) != blen) {
        err = ESP_FAIL;
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "/pair/audio connect failed: %s", esp_err_to_name(err));
        esp_http_client_cleanup(c);
        return err;
    }
    int64_t content_len = esp_http_client_fetch_headers(c);
    *status = esp_http_client_get_status_code(c);
    if (*status == 200) {
        err = read_wav(c, content_len, wav, len);
        if (err == ESP_OK && *len <= 44) {
            free(*wav);
            *wav = NULL;
            *len = 0;
            err = ESP_FAIL;
        }
    } else {
        char msg[120] = { 0 };
        esp_http_client_read(c, msg, sizeof(msg) - 1);
        ESP_LOGW(TAG, "/pair/audio HTTP %d: %s", *status, msg);
    }
    esp_http_client_cleanup(c);
    return err;
}

esp_err_t voice_http_ask(const uint8_t *wav, size_t len, uint8_t **reply, size_t *reply_len,
                         int *status, ai_action_t *action)
{
    *reply = NULL;
    *reply_len = 0;
    *status = 0;
    *action = AI_ACTION_NONE;

    resp_hdrs_t hdrs = { 0 };
    esp_http_client_handle_t c = open_client("/api/v1/voice/ask", HTTP_METHOD_POST,
                                             CONFIG_BINDU_AI_HTTP_TIMEOUT_S * 1000, &hdrs, true);
    if (c == NULL) {
        return ESP_ERR_NO_MEM;
    }
    esp_http_client_set_header(c, "Content-Type", "audio/wav");

    esp_err_t err = esp_http_client_open(c, (int)len);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "connect failed: %s", esp_err_to_name(err));
        esp_http_client_cleanup(c);
        return err;
    }
    size_t sent = 0;
    while (sent < len) {
        int w = esp_http_client_write(c, (const char *)wav + sent, (int)(len - sent));
        if (w <= 0) {
            ESP_LOGE(TAG, "upload failed after %u / %u bytes", (unsigned)sent, (unsigned)len);
            esp_http_client_cleanup(c);
            return ESP_FAIL;
        }
        sent += w;
    }

    int64_t content_len = esp_http_client_fetch_headers(c);
    *status = esp_http_client_get_status_code(c);
    *action = parse_action(hdrs.action);

    if (*status == 200) {
        err = read_wav(c, content_len, reply, reply_len);
    } else {
        char body[160] = { 0 };
        esp_http_client_read(c, body, sizeof(body) - 1);
        ESP_LOGW(TAG, "/voice/ask HTTP %d: %s", *status, body);
    }
    esp_http_client_cleanup(c);
    return err;
}

esp_err_t voice_http_prompt(const char *name, const char *etag_in, const char *tmp_path,
                            char *etag_out, size_t etag_len, int *status)
{
    *status = 0;
    char path[64];
    snprintf(path, sizeof(path), "/api/v1/voice/prompt/%s", name);
    resp_hdrs_t hdrs = { 0 };
    esp_http_client_handle_t c = open_client(path, HTTP_METHOD_GET, 30000, &hdrs, true);
    if (c == NULL) {
        return ESP_ERR_NO_MEM;
    }
    if (etag_in && etag_in[0]) {
        esp_http_client_set_header(c, "If-None-Match", etag_in);
    }
    esp_err_t err = esp_http_client_open(c, 0);
    if (err != ESP_OK) {
        esp_http_client_cleanup(c);
        return err;
    }
    esp_http_client_fetch_headers(c);
    *status = esp_http_client_get_status_code(c);
    if (*status == 200) {
        FILE *f = fopen(tmp_path, "wb");
        if (f == NULL) {
            err = ESP_FAIL;
        } else {
            char buf[1024];
            int r;
            size_t total = 0;
            while ((r = esp_http_client_read(c, buf, sizeof(buf))) > 0) {
                if (fwrite(buf, 1, r, f) != (size_t)r) {
                    err = ESP_FAIL;
                    break;
                }
                total += r;
            }
            fclose(f);
            if (err == ESP_OK && (total <= 44 || !esp_http_client_is_complete_data_received(c))) {
                ESP_LOGW(TAG, "prompt %s: incomplete body (%u bytes)", name, (unsigned)total);
                err = ESP_FAIL;
            }
            strlcpy(etag_out, hdrs.etag, etag_len);
        }
    }
    esp_http_client_cleanup(c);
    return err;
}
