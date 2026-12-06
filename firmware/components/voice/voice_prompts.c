// Spoken prompts cached in flash.
//
// The FAT partition "storage" (wear-levelled, partitions.csv) is mounted at /store; prompts
// live in /store/prompts as <short>.wav + <short>.etg (ETag). 8.3 names because FATFS long
// file names are off. A low-priority task on the network core re-checks every prompt at boot
// (once Wi-Fi is up) and every CONFIG_BINDU_PROMPTS_REFRESH_H hours with If-None-Match;
// a new body is written to .tmp and swapped in under a mutex, so playback never sees a
// half-written file. Not cached = prompts_play() returns false and the caller stays with
// the buzzer / haptic cue it already played.

#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "binduos.h"
#include "audio.h"
#include "voice_internal.h"


#define MOUNT   "/store"
#define PROMPT_DIR MOUNT "/prompts"

#ifdef CONFIG_BINDU_PROMPTS_ENABLE

static const char *TAG = "prompts";

typedef struct {
    const char *name;    // API name
    const char *file;    // 8.3 base name
} prompt_def_t;

static const prompt_def_t PROMPTS[PROMPT_COUNT] = {
    [PROMPT_SIT_DOWN]    = { "sit_down", "sitdown" },
    [PROMPT_SOS_SENT]    = { "sos_sent", "sossent" },
    [PROMPT_FALL_CHECK]  = { "fall_check", "fallchk" },
    [PROMPT_LOW_BATTERY] = { "low_battery", "lowbatt" },
    [PROMPT_MISSED_CALL] = { "missed_call", "missedcl" },
};


#include "esp_vfs_fat.h"

#define RETRY_MS (10 * 60 * 1000)   // a failed fetch is retried after 10 min

static SemaphoreHandle_t s_lock;
static bool s_mounted;

static void path_of(char *out, size_t len, prompt_id_t id, const char *ext)
{
    snprintf(out, len, PROMPT_DIR "/%s.%s", PROMPTS[id].file, ext);
}

static void read_etag(prompt_id_t id, char *etag, size_t len)
{
    char p[48];
    etag[0] = 0;
    path_of(p, sizeof(p), id, "wav");
    struct stat st;
    if (stat(p, &st) != 0) {
        return;   // no WAV: ask for a full download
    }
    path_of(p, sizeof(p), id, "etg");
    FILE *f = fopen(p, "r");
    if (f) {
        if (fgets(etag, len, f) == NULL) {
            etag[0] = 0;
        }
        fclose(f);
    }
}

// Returns false when the fetch failed and should be retried soon.
static bool refresh_one(prompt_id_t id)
{
    char etag[48], new_etag[48] = { 0 }, tmp[48], wav[48], etg[48];
    read_etag(id, etag, sizeof(etag));
    path_of(tmp, sizeof(tmp), id, "tmp");
    path_of(wav, sizeof(wav), id, "wav");
    path_of(etg, sizeof(etg), id, "etg");

    int status = 0;
    esp_err_t err = voice_http_prompt(PROMPTS[id].name, etag, tmp, new_etag, sizeof(new_etag), &status);
    if (err == ESP_OK && status == 304) {
        ESP_LOGI(TAG, "%s up to date", PROMPTS[id].name);
        return true;
    }
    if (err != ESP_OK || status != 200) {
        ESP_LOGW(TAG, "%s: fetch failed (%s, HTTP %d)", PROMPTS[id].name, esp_err_to_name(err), status);
        unlink(tmp);
        return false;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    unlink(wav);
    bool ok = rename(tmp, wav) == 0;
    if (ok) {
        FILE *f = fopen(etg, "w");
        if (f) {
            fputs(new_etag, f);
            fclose(f);
        }
    }
    xSemaphoreGive(s_lock);
    ESP_LOGI(TAG, "%s %s (ETag %s)", PROMPTS[id].name, ok ? "cached" : "rename failed", new_etag);
    return ok;
}

static void prompts_task(void *arg)
{
    const esp_vfs_fat_mount_config_t mount = {
        .format_if_mount_failed = true,   // first boot: blank partition
        .max_files = 3,
        .allocation_unit_size = 4096,
    };
    wl_handle_t wl;
    esp_err_t err = esp_vfs_fat_spiflash_mount_rw_wl(MOUNT, "storage", &mount, &wl);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "mount 'storage' failed (%s) - prompts off", esp_err_to_name(err));
        vTaskDelete(NULL);
        return;
    }
    mkdir(PROMPT_DIR, 0775);
    s_mounted = true;
    ESP_LOGI(TAG, "prompt cache at " PROMPT_DIR);

    for (;;) {
        while (!voice_net_ready()) {
            vTaskDelay(pdMS_TO_TICKS(5000));
        }
        bool all_ok = true;
        for (int i = 0; i < PROMPT_COUNT; i++) {
            all_ok &= refresh_one((prompt_id_t)i);
        }
        if (all_ok) {
            for (int h = 0; h < CONFIG_BINDU_PROMPTS_REFRESH_H; h++) {
                vTaskDelay(pdMS_TO_TICKS(3600u * 1000u));   // hour by hour: ms * tick rate fits 32 bits
            }
        } else {
            vTaskDelay(pdMS_TO_TICKS(RETRY_MS));
        }
    }
}

esp_err_t prompts_init(void)
{
    s_lock = xSemaphoreCreateMutex();
    if (s_lock == NULL) {
        return ESP_ERR_NO_MEM;
    }
    BaseType_t ok = xTaskCreatePinnedToCore(prompts_task, "prompts", 6144, NULL,
                                            BINDU_PRIO_SYNC, NULL, BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}

bool prompts_play(prompt_id_t id, volatile bool *abort)
{
    if (!s_mounted || id >= PROMPT_COUNT || !audio_available()) {
        return false;
    }
    char p[48];
    path_of(p, sizeof(p), id, "wav");

    uint8_t *buf = NULL;
    size_t len = 0;
    xSemaphoreTake(s_lock, portMAX_DELAY);
    FILE *f = fopen(p, "rb");
    if (f) {
        struct stat st;
        if (fstat(fileno(f), &st) == 0 && st.st_size > 44) {
            len = st.st_size;
            buf = heap_caps_malloc(len, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
            if (buf && fread(buf, 1, len, f) != len) {
                free(buf);
                buf = NULL;
            }
        }
        fclose(f);
    }
    xSemaphoreGive(s_lock);
    if (buf == NULL) {
        ESP_LOGI(TAG, "%s not cached - buzzer/haptic only", PROMPTS[id].name);
        return false;
    }
    ESP_LOGI(TAG, "playing %s", PROMPTS[id].name);
    bool ok = audio_play_wav(buf, len, abort) == ESP_OK;
    free(buf);
    return ok;
}

#else  // prompts disabled

esp_err_t prompts_init(void)
{
    return ESP_OK;
}

bool prompts_play(prompt_id_t id, volatile bool *abort)
{
    return false;
}

#endif
