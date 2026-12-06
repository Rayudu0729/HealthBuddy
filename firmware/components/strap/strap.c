// Strap reed switch. 10 ms poll; a change must hold 200 ms. At boot the first
// state is reported once, only after it has been stable for 3 s (an unwired
// pin floats high with the pull-up and reads "open").

#include <stdbool.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "sync.h"
#include "strap.h"

static const char *TAG = "strap";

#define POLL_MS         10
#define DEBOUNCE_MS     200
#define BOOT_STABLE_MS  3000

#ifdef CONFIG_BINDU_STRAP_ENABLE

static volatile bool s_open;
static volatile bool s_known;

bool strap_is_open(void)
{
    return s_known && s_open;
}

static void report(bool open)
{
    s_open = open;
    s_known = true;
    ESP_LOGW(TAG, "strap %s", open ? "OPEN" : "CLOSED");
    esp_err_t err = sync_report_event(open ? SYNC_EVT_STRAP_OPEN : SYNC_EVT_STRAP_CLOSED, 0.0f, false);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "not queued (%s)", esp_err_to_name(err));
    }
}

static void strap_task(void *arg)
{
    bool raw_open = gpio_get_level(CONFIG_BINDU_STRAP_GPIO) != 0;
    bool reported_open = raw_open;
    bool have_report = false;            // first state not reported yet
    int64_t stable_since = esp_timer_get_time();

    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(POLL_MS));
        bool now_open = gpio_get_level(CONFIG_BINDU_STRAP_GPIO) != 0;
        int64_t now = esp_timer_get_time();
        if (now_open != raw_open) {
            raw_open = now_open;
            stable_since = now;
            continue;
        }
        int64_t stable_ms = (now - stable_since) / 1000;
        if (!have_report) {
            if (stable_ms >= BOOT_STABLE_MS) {
                have_report = true;
                reported_open = raw_open;
                report(reported_open);
            }
        } else if (raw_open != reported_open && stable_ms >= DEBOUNCE_MS) {
            reported_open = raw_open;
            report(reported_open);
        }
    }
}

esp_err_t strap_init(void)
{
    gpio_config_t cfg = {
        .pin_bit_mask = 1ULL << CONFIG_BINDU_STRAP_GPIO,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    esp_err_t err = gpio_config(&cfg);
    if (err != ESP_OK) {
        return err;
    }
    BaseType_t ok = xTaskCreatePinnedToCore(strap_task, "strap", 3072, NULL,
                                            BINDU_PRIO_VITALS, NULL, BINDU_CORE_NET);
    if (ok != pdPASS) {
        return ESP_ERR_NO_MEM;
    }
    ESP_LOGI(TAG, "strap reed on GPIO%d (LOW = closed)", CONFIG_BINDU_STRAP_GPIO);
    return ESP_OK;
}

#else

bool strap_is_open(void)
{
    return false;
}

esp_err_t strap_init(void)
{
    ESP_LOGI(TAG, "strap sensor disabled in menuconfig");
    return ESP_OK;
}

#endif
