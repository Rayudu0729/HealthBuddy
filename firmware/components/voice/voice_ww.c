// Wake word: ESP-SR WakeNet on the I2S mic (CONFIG_BINDU_WAKEWORD_ENABLE).
//
// The model comes from the "model" partition (srmodels.bin, built by esp-sr from the models
// ticked in menuconfig > ESP Speech Recognition). The task listens only while the voice task
// says so (idle, nothing playing, DAY mode) and takes the mic per chunk, so a button question,
// a call or an ALERT never competes with it. A detection publishes BINDU_EVT_WAKE_WORD; the
// voice task then records the question with a VAD auto-stop.
//
// Built-in English words only ("Hi ESP" = wn9_hiesp, the default). A custom "Hey Bindu" needs a
// model trained by Espressif's custom wake word service.

#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "esp_wn_iface.h"
#include "esp_wn_models.h"
#include "model_path.h"
#include "binduos.h"
#include "audio.h"
#include "voice_internal.h"

static const char *TAG = "wakeword";

#define REARM_US (1500 * 1000)   // ignore the tail of the same utterance

static const esp_wn_iface_t *s_wn;
static model_iface_data_t *s_model;
static int s_chunk;

static void ww_task(void *arg)
{
    int16_t *buf = heap_caps_malloc(s_chunk * sizeof(int16_t), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (buf == NULL) {
        ESP_LOGE(TAG, "no memory for the audio chunk");
        vTaskDelete(NULL);
        return;
    }
    bool listening = false;
    int64_t rearm_us = 0;
    for (;;) {
        if (!voice_ww_may_listen()) {
            if (listening) {
                audio_release();
                listening = false;
                ESP_LOGD(TAG, "paused");
            }
            vTaskDelay(pdMS_TO_TICKS(200));
            continue;
        }
        voice_mic_lock();
        if (!voice_ww_may_listen()) {   // state changed while we waited for the mic
            voice_mic_unlock();
            continue;
        }
        if (!listening) {
            listening = audio_acquire() == ESP_OK;
            if (!listening) {
                voice_mic_unlock();
                vTaskDelay(pdMS_TO_TICKS(1000));
                continue;
            }
            s_wn->clean(s_model);
        }
        size_t n = audio_read(buf, s_chunk, 200);
        voice_mic_unlock();
        if (n != (size_t)s_chunk) {
            continue;
        }
        wakenet_state_t st = s_wn->detect(s_model, buf);
        if (st == WAKENET_DETECTED && esp_timer_get_time() > rearm_us) {
            rearm_us = esp_timer_get_time() + REARM_US;
            ESP_LOGI(TAG, "wake word detected");
            audio_release();      // the voice task takes the mic for the question
            listening = false;
            bindu_publish(BINDU_EVT_WAKE_WORD, 1.0f);
            vTaskDelay(pdMS_TO_TICKS(300));   // let the voice task switch state
        }
    }
}

esp_err_t ww_init(void)
{
    srmodel_list_t *models = esp_srmodel_init("model");
    if (models == NULL) {
        ESP_LOGE(TAG, "no models in the 'model' partition (flash srmodels.bin)");
        return ESP_ERR_NOT_FOUND;
    }
    const char *filter = CONFIG_BINDU_WAKEWORD_MODEL[0] ? CONFIG_BINDU_WAKEWORD_MODEL : NULL;
    char *name = esp_srmodel_filter(models, ESP_WN_PREFIX, filter);
    if (name == NULL) {
        ESP_LOGE(TAG, "no WakeNet model%s%s found", filter ? " matching " : "", filter ? filter : "");
        return ESP_ERR_NOT_FOUND;
    }
    s_wn = esp_wn_handle_from_name(name);
    if (s_wn == NULL) {
        return ESP_ERR_NOT_FOUND;
    }
#ifdef CONFIG_BINDU_WAKEWORD_DET_90
    s_model = s_wn->create(name, DET_MODE_90);
#else
    s_model = s_wn->create(name, DET_MODE_95);
#endif
    if (s_model == NULL) {
        return ESP_ERR_NO_MEM;
    }
    s_chunk = s_wn->get_samp_chunksize(s_model);
    int rate = s_wn->get_samp_rate(s_model);
    if (rate != AUDIO_SAMPLE_RATE) {
        ESP_LOGE(TAG, "model wants %d Hz, mic runs at %d Hz", rate, AUDIO_SAMPLE_RATE);
        s_wn->destroy(s_model);
        s_model = NULL;
        return ESP_ERR_NOT_SUPPORTED;
    }
    ESP_LOGI(TAG, "%s ready (%s), %d-sample chunks", name, esp_wn_wakeword_from_name(name), s_chunk);

    BaseType_t ok = xTaskCreatePinnedToCore(ww_task, "wakeword", 4096, NULL,
                                            BINDU_PRIO_WAKEWORD, NULL, BINDU_CORE_SAFETY);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
