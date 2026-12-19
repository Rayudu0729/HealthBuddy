// Vitals scheduler: heart rate from an HW-827 analog pulse sensor on an ADC1 pin
// (BINDU_PIN_PULSE_ADC). A ~20 s spot measurement runs every BINDU_VITALS_INTERVAL_S and on
// demand, sampled at 100 Hz. The HW-827 has no SpO2. Skipped in SAFETY mode, like the other
// non-essential sensors. Untested on hardware.

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "sync.h"
#include "vitals.h"

#ifdef CONFIG_BINDU_VITALS_ENABLE

#include "adc1.h"
#include "bindu_pins.h"
#include "vitals_algo.h"

static const char *TAG = "vitals";

#define MEASURE_MS      20000
#define SAMPLE_MS       (1000 / VALGO_RATE_HZ)
#define BOOT_DELAY_MS   30000        // first spot measurement after boot

static TaskHandle_t s_task;
static bool s_ready;
static adc_channel_t s_chan;
static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static bool s_have;
static int s_hr;
static int64_t s_when_us;
static valgo_t s_algo;               // kept off the task stack

static void measure(void)
{
    valgo_reset(&s_algo);
    ESP_LOGI(TAG, "measuring (%d s)...", MEASURE_MS / 1000);
    int64_t end = esp_timer_get_time() + (int64_t)MEASURE_MS * 1000;
    bool signal_seen = false;
    int errors = 0;
    TickType_t wake = xTaskGetTickCount();
    while (esp_timer_get_time() < end) {
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(SAMPLE_MS));
        if (bindu_get_mode() == BINDU_MODE_SAFETY) {
            ESP_LOGI(TAG, "SAFETY mode - measurement aborted");
            break;
        }
        int raw = 0;
        if (adc1_read(s_chan, &raw) != ESP_OK) {
            if (++errors > 20) {
                ESP_LOGW(TAG, "ADC read errors - measurement aborted");
                break;
            }
            continue;
        }
        valgo_feed(&s_algo, raw);
        if (s_algo.contact_samples > 0) {
            signal_seen = true;
        }
    }

    if (s_algo.valid) {
        int hr = s_algo.hr;
        ESP_LOGI(TAG, "HR %d bpm (uncalibrated)", hr);
        portENTER_CRITICAL(&s_mux);
        s_hr = hr;
        s_when_us = esp_timer_get_time();
        s_have = true;
        portEXIT_CRITICAL(&s_mux);
        esp_err_t err = sync_report_vitals(hr);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "VITALS not queued (%s)", esp_err_to_name(err));
        }
    } else {
        ESP_LOGI(TAG, "no reliable reading (%s)", signal_seen ? "no steady pulse" : "pin railed - sensor unwired?");
    }
}

static void vitals_task(void *arg)
{
    vTaskDelay(pdMS_TO_TICKS(2000));    // let the other modules settle
    esp_err_t err = adc1_add_channel(BINDU_PIN_PULSE_ADC, ADC_ATTEN_DB_12, &s_chan);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "HW-827 ADC on GPIO%d failed (%s) - vitals disabled", BINDU_PIN_PULSE_ADC,
                 esp_err_to_name(err));
        s_task = NULL;
        vTaskDelete(NULL);
        return;
    }
    s_ready = true;
    ESP_LOGI(TAG, "HW-827 on GPIO%d, spot measurement every %d s", BINDU_PIN_PULSE_ADC,
             CONFIG_BINDU_VITALS_INTERVAL_S);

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
    if (BINDU_PIN_PULSE_ADC < 0) {
        ESP_LOGI(TAG, "no pulse sensor pin - vitals off");
        return ESP_OK;
    }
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

bool vitals_get_latest(int *hr, int64_t *age_s)
{
    portENTER_CRITICAL(&s_mux);
    bool have = s_have;
    int h = s_hr;
    int64_t when = s_when_us;
    portEXIT_CRITICAL(&s_mux);
    if (!have) {
        return false;
    }
    if (hr) *hr = h;
    if (age_s) *age_s = (esp_timer_get_time() - when) / 1000000;
    return true;
}

#else   // vitals disabled

esp_err_t vitals_init(void) { return ESP_OK; }
esp_err_t vitals_measure_now(void) { return ESP_ERR_INVALID_STATE; }
bool vitals_get_latest(int *hr, int64_t *age_s) { return false; }

#endif
