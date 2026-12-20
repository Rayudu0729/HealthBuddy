// Live call socket: ws(s)://<backend>/api/v1/call/ws with "Authorization: Bearer <token>".
// (Wi-Fi builds. LTE builds use modem calls instead: see the second implementation below.)
//
// The socket stays open while Wi-Fi is up (esp_websocket_client auto-reconnect, backoff
// 1 s -> 2 s -> ... 30 s, reset on connect). Text frames are the JSON control protocol
// (call / ring / accept / reject / busy / hangup / error), binary frames are 20 ms of
// s16le 16 kHz mono PCM (640 bytes). Control messages go to the voice task; incoming audio
// lands in a small jitter buffer that the voice task drains one frame per 20 ms.

#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "esp_log.h"
#include "sdkconfig.h"
#include "audio.h"
#include "voice_internal.h"

#if defined(CONFIG_BINDU_CALL_ENABLE) && defined(CONFIG_BINDU_UPLINK_WIFI)

#include "cJSON.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "esp_websocket_client.h"
#include "esp_wifi.h"
#include "binduos.h"

static const char *TAG = "call_ws";

#define FRAME_BYTES     (AUDIO_FRAME_SAMPLES * 2)
#define JMAX            CONFIG_BINDU_CALL_JITTER_MAX_FRAMES
#define BACKOFF_MIN_MS  1000
#define BACKOFF_MAX_MS  30000
// The call transport drops an audio frame if the socket never becomes writable.
#define AUDIO_SEND_TIMEOUT_MS 200

static esp_websocket_client_handle_t s_client;
static volatile bool s_connected;
static int s_backoff_ms = BACKOFF_MIN_MS;
static char s_uri[192];
static char s_headers[192];

// Jitter buffer (ring of whole frames).
static int16_t (*s_jbuf)[AUDIO_FRAME_SAMPLES];   // JMAX frames in PSRAM (16 KB at the default size)
static int s_jhead, s_jcount;
static bool s_jplaying;          // prefill reached
static volatile bool s_jaccept;  // call active: keep incoming frames
static uint32_t s_jdropped;
// A late burst leaves extra frames queued for the rest of the call, because they are played at
// the rate they arrive. Frames that stayed queued for a whole window are pure delay: remove them,
// one per JTRIM_EVERY frames, each by fading into the next one. Untested values.
#define JWINDOW         50       // 1 s
#define JTRIM_EVERY     4
static int s_jmin, s_jwin;       // lowest depth seen in this window, frames into it
static int s_jtrim, s_jtrim_gap; // frames still to remove, frames since the last removal
static uint32_t s_jtrimmed;
static portMUX_TYPE s_jmux = portMUX_INITIALIZER_UNLOCKED;

// Mic frames go out from their own task so a slow send drops a frame instead of stalling the
// voice task (and the speaker). s_send_lock keeps call_poll from destroying the client mid-send.
#define TXQ_FRAMES 8
static QueueHandle_t s_txq;
static SemaphoreHandle_t s_send_lock;
static volatile uint32_t s_tx_dropped;

static void sender_task(void *arg)
{
    static int16_t frame[AUDIO_FRAME_SAMPLES];
    int64_t last_timeout_log_us = -1000000;
    for (;;) {
        if (xQueueReceive(s_txq, frame, portMAX_DELAY) != pdTRUE) {
            continue;
        }
        xSemaphoreTake(s_send_lock, portMAX_DELAY);
        if (s_client != NULL && s_connected) {
            int sent = esp_websocket_client_send_bin(s_client, (const char *)frame, FRAME_BYTES,
                                                     pdMS_TO_TICKS(AUDIO_SEND_TIMEOUT_MS));
            if (sent != FRAME_BYTES) {
                s_tx_dropped++;
            }
            if (sent == 0 && s_connected) {
                int64_t now = esp_timer_get_time();
                if (now - last_timeout_log_us >= 1000000) {
                    ESP_LOGW(TAG, "Audio write timed out before sending a frame; call kept open");
                    last_timeout_log_us = now;
                }
            }
        }
        xSemaphoreGive(s_send_lock);
    }
}

// Wi-Fi power save is off during a call (modem sleep delays sends); the previous mode comes back after.
static bool s_ps_saved;
static wifi_ps_type_t s_ps_prev;

static void call_power_save(bool in_call)
{
    if (in_call && !s_ps_saved) {
        if (esp_wifi_get_ps(&s_ps_prev) == ESP_OK && esp_wifi_set_ps(WIFI_PS_NONE) == ESP_OK) {
            s_ps_saved = true;
        }
    } else if (!in_call && s_ps_saved) {
        esp_wifi_set_ps(s_ps_prev);
        s_ps_saved = false;
    }
}

static void jitter_push(const void *frame)
{
    if (s_jbuf == NULL) {
        return;
    }
    taskENTER_CRITICAL(&s_jmux);
    if (s_jcount == JMAX) {              // full: drop the oldest so latency stays bounded
        s_jhead = (s_jhead + 1) % JMAX;
        s_jcount--;
        s_jdropped++;
    }
    memcpy(s_jbuf[(s_jhead + s_jcount) % JMAX], frame, FRAME_BYTES);
    s_jcount++;
    taskEXIT_CRITICAL(&s_jmux);
}

static void jitter_window_reset(void)
{
    s_jmin = JMAX;
    s_jwin = s_jtrim = s_jtrim_gap = 0;
}

bool call_pop_frame(int16_t *out)
{
    static int16_t next[AUDIO_FRAME_SAMPLES];   // voice task only
    bool ok = false;
    bool fade = false;
    taskENTER_CRITICAL(&s_jmux);
    if (!s_jplaying && s_jcount >= CONFIG_BINDU_CALL_JITTER_FRAMES) {
        s_jplaying = true;
        jitter_window_reset();
    }
    if (s_jplaying) {
        if (s_jcount > 0) {
            memcpy(out, s_jbuf[s_jhead], FRAME_BYTES);
            s_jhead = (s_jhead + 1) % JMAX;
            s_jcount--;
            ok = true;
            if (s_jtrim > 0 && ++s_jtrim_gap >= JTRIM_EVERY && s_jcount > 0) {
                memcpy(next, s_jbuf[s_jhead], FRAME_BYTES);
                s_jhead = (s_jhead + 1) % JMAX;
                s_jcount--;
                s_jtrim--;
                s_jtrim_gap = 0;
                s_jtrimmed++;
                fade = true;
            }
            if (s_jcount < s_jmin) {
                s_jmin = s_jcount;
            }
            if (++s_jwin >= JWINDOW) {
                int extra = s_jmin - CONFIG_BINDU_CALL_JITTER_FRAMES;
                jitter_window_reset();
                s_jtrim = extra > 0 ? extra : 0;
            }
        } else {
            s_jplaying = false;          // underrun: prefill again
        }
    }
    taskEXIT_CRITICAL(&s_jmux);
    if (fade) {
        for (int i = 0; i < AUDIO_FRAME_SAMPLES; i++) {
            out[i] = (int16_t)(((int32_t)out[i] * (AUDIO_FRAME_SAMPLES - i) + (int32_t)next[i] * i) /
                               AUDIO_FRAME_SAMPLES);
        }
    }
    return ok;
}

void call_audio_reset(bool accept_frames)
{
    taskENTER_CRITICAL(&s_jmux);
    s_jhead = s_jcount = 0;
    s_jplaying = false;
    jitter_window_reset();
    s_jaccept = accept_frames;
    taskEXIT_CRITICAL(&s_jmux);
    call_power_save(accept_frames);
    if (s_txq != NULL) {
        xQueueReset(s_txq);
    }
    if (s_jdropped || s_jtrimmed || s_tx_dropped) {
        ESP_LOGI(TAG, "jitter buffer dropped %u frames, caught up %u frames, mic dropped %u frames",
                 (unsigned)s_jdropped, (unsigned)s_jtrimmed, (unsigned)s_tx_dropped);
        s_jdropped = 0;
        s_jtrimmed = 0;
        s_tx_dropped = 0;
    }
}

static void on_control(const char *data, int len)
{
    cJSON *root = cJSON_ParseWithLength(data, len);
    const cJSON *type = root ? cJSON_GetObjectItemCaseSensitive(root, "type") : NULL;
    if (!cJSON_IsString(type)) {
        ESP_LOGW(TAG, "bad control frame: %.*s", len > 80 ? 80 : len, data);
        cJSON_Delete(root);
        return;
    }
    const char *t = type->valuestring;
    ESP_LOGI(TAG, "<- %s", t);
    if (strcmp(t, "ring") == 0) {
        voice_post(VMSG_CALL_RING);
    } else if (strcmp(t, "accept") == 0) {
        voice_post(VMSG_CALL_ACCEPT);
    } else if (strcmp(t, "hangup") == 0 || strcmp(t, "reject") == 0 || strcmp(t, "busy") == 0) {
        voice_post(VMSG_CALL_END);
    } else if (strcmp(t, "error") == 0) {
        const cJSON *msg = cJSON_GetObjectItemCaseSensitive(root, "message");
        ESP_LOGW(TAG, "server error: %s", cJSON_IsString(msg) ? msg->valuestring : "?");
    }
    cJSON_Delete(root);
}

static void on_ws_event(void *arg, esp_event_base_t base, int32_t id, void *event_data)
{
    const esp_websocket_event_data_t *d = event_data;
    switch (id) {
    case WEBSOCKET_EVENT_CONNECTED:
        ESP_LOGI(TAG, "connected");
        s_connected = true;
        s_backoff_ms = BACKOFF_MIN_MS;
        esp_websocket_client_set_reconnect_timeout(s_client, s_backoff_ms);
        voice_post(VMSG_WS_UP);
        break;
    case WEBSOCKET_EVENT_DISCONNECTED:
    case WEBSOCKET_EVENT_CLOSED:
    case WEBSOCKET_EVENT_ERROR:
        if (id == WEBSOCKET_EVENT_ERROR && d && d->error_handle.esp_ws_handshake_status_code == 401) {
            ESP_LOGE(TAG, "401: device token rejected");
        }
        if (s_connected || id != WEBSOCKET_EVENT_ERROR) {
            s_connected = false;
            voice_post(VMSG_WS_DOWN);
        }
        if (id != WEBSOCKET_EVENT_ERROR) {
            ESP_LOGW(TAG, "disconnected - retry in %d ms", s_backoff_ms);
            esp_websocket_client_set_reconnect_timeout(s_client, s_backoff_ms);
            s_backoff_ms = s_backoff_ms * 2 > BACKOFF_MAX_MS ? BACKOFF_MAX_MS : s_backoff_ms * 2;
        }
        break;
    case WEBSOCKET_EVENT_DATA:
        if (d == NULL || d->payload_offset != 0 || d->data_len != d->payload_len) {
            break;   // fragmented frames: neither control nor 640-byte audio frames are
        }
        if (d->op_code == 0x1) {
            on_control(d->data_ptr, d->data_len);
        } else if (d->op_code == 0x2 && s_jaccept && d->data_len == FRAME_BYTES) {
            jitter_push(d->data_ptr);
        }
        break;
    default:
        break;
    }
}

esp_err_t call_init(void)
{
    const char *base = CONFIG_BINDU_BACKEND_URL;
    const char *rest = base;
    const char *scheme = "ws://";
    if (strncmp(base, "https://", 8) == 0) {
        scheme = "wss://";
        rest = base + 8;
    } else if (strncmp(base, "http://", 7) == 0) {
        rest = base + 7;
    }
    size_t n = strlen(rest);
    while (n > 0 && rest[n - 1] == '/') {
        n--;
    }
    snprintf(s_uri, sizeof(s_uri), "%s%.*s/api/v1/call/ws", scheme, (int)n, rest);
    s_jbuf = heap_caps_malloc(JMAX * FRAME_BYTES, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (s_jbuf == NULL) {
        ESP_LOGE(TAG, "no PSRAM for the jitter buffer - calls will have no speaker audio");
    }
    s_txq = xQueueCreate(TXQ_FRAMES, FRAME_BYTES);
    s_send_lock = xSemaphoreCreateMutex();
    if (s_txq == NULL || s_send_lock == NULL ||
        xTaskCreatePinnedToCore(sender_task, "call_tx", 3072, NULL, BINDU_PRIO_VOICE - 1, NULL,
                                BINDU_CORE_NET) != pdPASS) {
        // Not fatal (call_init is ESP_ERROR_CHECKed at boot): the watch keeps running, calls send no mic audio.
        ESP_LOGE(TAG, "call sender task failed - calls will have no mic audio");
        if (s_txq != NULL) {
            vQueueDelete(s_txq);
            s_txq = NULL;
        }
    }
    return ESP_OK;
}

// The header is built from the runtime token at connect. Unpaired or a different token
// (re-paired): the old socket is closed so it never reconnects with a stale token.
void call_poll(void)
{
    char auth[160];
    bool have = voice_auth(auth, sizeof(auth));
    if (s_client != NULL) {
        char want[192];
        snprintf(want, sizeof(want), "Authorization: %s\r\n", auth);
        if (have && strcmp(want, s_headers) == 0) {
            return;
        }
        ESP_LOGW(TAG, "device token changed - closing the call socket");
        if (s_send_lock != NULL) {
            xSemaphoreTake(s_send_lock, portMAX_DELAY);
        }
        esp_websocket_client_destroy(s_client);
        s_client = NULL;
        if (s_send_lock != NULL) {
            xSemaphoreGive(s_send_lock);
        }
        if (s_connected) {
            s_connected = false;
            voice_post(VMSG_WS_DOWN);
        }
    }
    if (!have || !voice_net_ready()) {
        return;
    }
    snprintf(s_headers, sizeof(s_headers), "Authorization: %s\r\n", auth);
    esp_websocket_client_config_t cfg = {
        .uri = s_uri,
        .headers = s_headers,
        .reconnect_timeout_ms = BACKOFF_MIN_MS,
        .enable_close_reconnect = true,      // server closes (e.g. code 4000) -> come back
        .network_timeout_ms = 10000,
        .ping_interval_sec = 20,
        .buffer_size = 2048,
        .task_prio = BINDU_PRIO_VOICE - 1,
        .task_stack = 6144,
        .task_core_id_set = true,
        .task_core_id = BINDU_CORE_NET,
    };
    if (strncmp(s_uri, "wss://", 6) == 0) {
        cfg.crt_bundle_attach = esp_crt_bundle_attach;
    }
    s_client = esp_websocket_client_init(&cfg);
    if (s_client == NULL) {
        ESP_LOGE(TAG, "client init failed");
        return;
    }
    esp_websocket_register_events(s_client, WEBSOCKET_EVENT_ANY, on_ws_event, NULL);
    esp_err_t err = esp_websocket_client_start(s_client);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "start failed: %s", esp_err_to_name(err));
        esp_websocket_client_destroy(s_client);
        s_client = NULL;
        return;
    }
    ESP_LOGI(TAG, "connecting to %s", s_uri);
}

bool call_connected(void)
{
    return s_client != NULL && s_connected;
}

esp_err_t call_send_ctrl(const char *type)
{
    if (!call_connected()) {
        return ESP_ERR_INVALID_STATE;
    }
    char msg[32];
    int len = snprintf(msg, sizeof(msg), "{\"type\":\"%s\"}", type);
    ESP_LOGI(TAG, "-> %s", type);
    return esp_websocket_client_send_text(s_client, msg, len, pdMS_TO_TICKS(1000)) == len ? ESP_OK : ESP_FAIL;
}

esp_err_t call_send_audio(const int16_t *pcm, size_t samples)
{
    if (!call_connected()) {
        return ESP_ERR_INVALID_STATE;
    }
    if (s_txq == NULL || samples != AUDIO_FRAME_SAMPLES) {
        return s_txq == NULL ? ESP_ERR_INVALID_STATE : ESP_ERR_INVALID_SIZE;
    }
    if (xQueueSend(s_txq, pcm, 0) != pdTRUE) {   // sender behind: drop, never block the voice task
        s_tx_dropped++;
        return ESP_FAIL;
    }
    return ESP_OK;
}

#elif defined(CONFIG_BINDU_CALL_ENABLE) && defined(CONFIG_BINDU_UPLINK_LTE)

// LTE: the same call states, carried by modem AT commands (modem_call.h, sync task). Call audio:
// with BINDU_CALL_BRIDGE through the watch mic/amp (call_bridge.c), otherwise on a mic/speaker
// wired to the modem's own pins. The watch speaker plays ring and ringback tones. UNTESTED.

#include "modem_call.h"

static const char *TAG = "call_modem";

static void on_modem(modem_call_evt_t e)
{
    switch (e) {
    case MODEM_CALL_EVT_RING:
        voice_post(VMSG_CALL_RING);
        break;
    case MODEM_CALL_EVT_ACTIVE:
        voice_post(VMSG_CALL_ACCEPT);
        break;
    case MODEM_CALL_EVT_END:
        voice_post(VMSG_CALL_END);
        break;
    }
}

esp_err_t call_init(void)
{
    modem_call_set_handler(on_modem);
#ifdef CONFIG_BINDU_CALL_BRIDGE
    esp_err_t err = bridge_init();
    if (err != ESP_OK) {
        // Calls still connect; audio then needs a mic/speaker on the modem pins.
        ESP_LOGE(TAG, "call audio bridge unavailable: %s", esp_err_to_name(err));
    }
#endif
    return ESP_OK;
}

void call_poll(void) {}

bool call_connected(void)
{
    return modem_call_available();
}

esp_err_t call_send_ctrl(const char *type)
{
    modem_call_req_t req;
    if (strcmp(type, "call") == 0) {
        req = MODEM_CALL_DIAL;
    } else if (strcmp(type, "accept") == 0) {
        req = MODEM_CALL_ANSWER;
    } else if (strcmp(type, "hangup") == 0 || strcmp(type, "busy") == 0 || strcmp(type, "reject") == 0) {
        req = MODEM_CALL_HANGUP;
    } else {
        return ESP_ERR_NOT_SUPPORTED;
    }
    if (!modem_call_request(req)) {
        ESP_LOGW(TAG, "%s: modem not registered or no caregiver number", type);
        return ESP_ERR_INVALID_STATE;
    }
    ESP_LOGI(TAG, "-> %s", type);
    return ESP_OK;
}

#ifdef CONFIG_BINDU_CALL_BRIDGE
// Analog bridge (call_bridge.c): the call states above drive it like the Wi-Fi jitter buffer.
esp_err_t call_send_audio(const int16_t *pcm, size_t samples)
{
    bridge_tx_frame(pcm, samples);
    return ESP_OK;
}

void call_audio_reset(bool accept_frames)
{
    if (accept_frames) {
        bridge_start();
    } else {
        bridge_stop();
    }
}

bool call_pop_frame(int16_t *out)
{
    return bridge_rx_frame(out);
}
#else
esp_err_t call_send_audio(const int16_t *pcm, size_t samples) { return ESP_ERR_NOT_SUPPORTED; }
void call_audio_reset(bool accept_frames) {}
bool call_pop_frame(int16_t *out) { return false; }
#endif

#else  // calls disabled

esp_err_t call_init(void)
{
    return ESP_OK;
}
void call_poll(void) {}
bool call_connected(void) { return false; }
esp_err_t call_send_ctrl(const char *type) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t call_send_audio(const int16_t *pcm, size_t samples) { return ESP_ERR_NOT_SUPPORTED; }
void call_audio_reset(bool accept_frames) {}
bool call_pop_frame(int16_t *out) { return false; }

#endif
