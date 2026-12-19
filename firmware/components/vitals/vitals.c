// Vitals scheduler: probes the MAX30102 in its own task (boot never waits for it),
// then runs a ~20 s spot measurement every BINDU_VITALS_INTERVAL_S and on demand.
// LEDs are in shutdown mode between measurements. Skipped in SAFETY mode, like the
// other non-essential sensors.

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "sync.h"
#include "vitals.h"

#ifdef CONFIG_BINDU_VITALS_ENABLE

#include "max30102.h"
#include "vitals_algo.h"

static const char *TAG = "vitals";

#define MEASURE_MS      20000
#define POLL_MS         100          // ~10 samples per read at 100 Hz (FIFO holds 32)
#define BOOT_DELAY_MS   30000        // first spot measurement after boot

static TaskHandle_t s_task;
static bool s_ready;
static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static bool s_have;
static int s_hr, s_spo2;
static int64_t s_when_us;
static valgo_t s_algo;               // kept off the task stack

static void measure(void)
{
    if (max30102_start() != ESP_OK) {
        ESP_LOGW(TAG, "sensor start failed");
        return;
    }
    valgo_reset(&s_algo);
    ESP_LOGI(TAG, "measuring (%d s)...", MEASURE_MS / 1000);
    int64_t end = esp_timer_get_time() + (int64_t)MEASURE_MS * 1000;
    bool contact_seen = false;
    int errors = 0;
    while (esp_timer_get_time() < end) {
        vTaskDelay(pdMS_TO_TICKS(POLL_MS));
        if (bindu_get_mode() == BINDU_MODE_SAFETY) {
            ESP_LOGI(TAG, "SAFETY mode - measurement aborted");
            break;
        }
        max30102_sample_t smp[16];
        int n = 0;
        if (max30102_read(smp, 16, &n) != ESP_OK) {
            if (++errors > 5) {
                ESP_LOGW(TAG, "I2C read errors - measurement aborted");
                break;
            }
            continue;
        }
        for (int i = 0; i < n; i++) {
            valgo_feed(&s_algo, smp[i].red, smp[i].ir);
            if (s_algo.contact_samples > 0) {
                contact_seen = true;
            }
        }
    }
    max30102_shutdown();

    if (s_algo.valid) {
        int hr = s_algo.hr, spo2 = s_algo.spo2;
        ESP_LOGI(TAG, "HR %d bpm, SpO2 %d %% (uncalibrated)", hr, spo2);
        portENTER_CRITICAL(&s_mux);
        s_hr = hr;
        s_spo2 = spo2;
        s_when_us = esp_timer_get_time();
        s_have = true;
        portEXIT_CRITICAL(&s_mux);
        esp_err_t err = sync_report_vitals(hr, spo2);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "VITALS not queued (%s)", esp_err_to_name(err));
        }
    } else {
        ESP_LOGI(TAG, "no reliable reading (%s)", contact_seen ? "unstable signal" : "no contact");
    }
}

static void vitals_task(void *arg)
{
    vTaskDelay(pdMS_TO_TICKS(2000));    // let the bus and other modules settle
    esp_err_t err = max30102_init();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "MAX30102 not found (%s) - vitals disabled", esp_err_to_name(err));
        s_task = NULL;
        vTaskDelete(NULL);
        return;
    }
    s_ready = true;
    ESP_LOGI(TAG, "MAX30102 ready, spot measurement every %d s", CONFIG_BINDU_VITALS_INTERVAL_S);

    uint32_t wait_ms = BOOT_DELAY_MS;
    for (;;) {
        bool on_demand = ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(wait_ms)) > 0;
        wait_ms = (uint32_t)CONFIG_BINDU_VITALS_INTERVAL_S * 1000;
        if (bindu_get_mode() == BINDU_MODE_SAFETY) {
            ESP_LOGD(TAG, "SAFETY mode - skipping%s", on_demand ? " on-demand request" : "");
            continue;
        }
        measure();
    }
}

esp_err_t vitals_init(void)
{
    BaseType_t ok = xTaskCreatePinnedToCore(vitals_task, "vitals", 4096, NULL,
                                            BINDU_PRIO_VITALS, &s_task, BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}

esp_err_t vitals_measure_now(void)
{
    if (!s_ready || s_task == NULL || bindu_get_mode() == BINDU_MODE_SAFETY) {
        return ESP_ERR_INVALID_STATE;
    }
    xTaskNotifyGive(s_task);
    return ESP_OK;
}

bool vitals_get_latest(int *hr, int *spo2, int64_t *age_s)
{
    portENTER_CRITICAL(&s_mux);
    bool have = s_have;
    int h = s_hr, s = s_spo2;
    int64_t when = s_when_us;
    portEXIT_CRITICAL(&s_mux);
    if (!have) {
        return false;
    }
    if (hr) *hr = h;
    if (spo2) *spo2 = s;
    if (age_s) *age_s = (esp_timer_get_time() - when) / 1000000;
    return true;
}

#else   // vitals disabled

esp_err_t vitals_init(void) { return ESP_OK; }
esp_err_t vitals_measure_now(void) { return ESP_ERR_INVALID_STATE; }
bool vitals_get_latest(int *hr, int *spo2, int64_t *age_s) { return false; }

#endif
