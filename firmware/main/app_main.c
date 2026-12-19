#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <stdio.h>

#include "binduos.h"
#include "i2c_bus.h"
#include "feedback.h"
#include "buttons.h"
#include "sensors.h"
#include "fall_detect.h"
#include "voice.h"
#include "alerts.h"
#include "sync.h"
#include "strap.h"
#include "vitals.h"
#include "power.h"
#include "obstacle.h"
#include "display.h"
#include "bindu_pins.h"

static const char *TAG = "main";

#define MEM_LOG_PERIOD_US (60LL * 1000000)
#define MEM_LOW_KB        20   // a TLS connection or task start can fail below this (first guess)

// Internal RAM is what runs out first (stacks, DMA, radio). "lowest" is the worst since boot.
static void log_memory(void *arg)
{
    const uint32_t in = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT;
    unsigned lowest = (unsigned)(heap_caps_get_minimum_free_size(in) / 1024);
    ESP_LOGI(TAG, "memory: internal %u KB free, lowest %u, largest block %u; PSRAM %u KB free",
             (unsigned)(heap_caps_get_free_size(in) / 1024), lowest,
             (unsigned)(heap_caps_get_largest_free_block(in) / 1024),
             (unsigned)(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
    if (lowest < MEM_LOW_KB) {
        ESP_LOGW(TAG, "internal RAM was nearly full");
    }

    // Least free stack each task has had since boot (bytes). A task near 0 is about to overflow.
    static const char *const tasks[] = { "alerts", "bindu_bus", "buttons", "fall_detect", "voice", "wakeword",
                                         "call_tx", "prompts", "sync", "gps", "display", "feedback",
                                         "power", "strap", "vitals", "obstacle", "blesetup" };
    char line[256];
    int len = 0;
    for (size_t i = 0; i < sizeof(tasks) / sizeof(tasks[0]) && len < (int)sizeof(line); i++) {
        TaskHandle_t h = xTaskGetHandle(tasks[i]);
        if (h != NULL) {
            len += snprintf(line + len, sizeof(line) - len, " %s=%u", tasks[i],
                            (unsigned)uxTaskGetStackHighWaterMark(h));
        }
    }
    ESP_LOGI(TAG, "stack free min:%s", len > 0 ? line : " none");
}

void app_main(void)
{
    pins_check();
    ESP_ERROR_CHECK(bindu_init());

    // Shared I2C bus first; a failure only disables MPU/haptics, buttons + buzzer still work.
    esp_err_t err = i2c_bus_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "I2C bus failed (%s) - fall detection and haptics unavailable", esp_err_to_name(err));
    }

    // Safety-critical modules first, so they are subscribed before anything publishes.
    ESP_ERROR_CHECK(feedback_init());
    ESP_ERROR_CHECK(alerts_init());
    ESP_ERROR_CHECK(fall_detect_init());
    ESP_ERROR_CHECK(buttons_init());
    ESP_ERROR_CHECK(sensors_init());
    ESP_ERROR_CHECK(power_init());
    ESP_ERROR_CHECK(voice_init());
    ESP_ERROR_CHECK(sync_init());
    ESP_ERROR_CHECK(display_init()); // after sync/power: the clock reads link + battery; non-fatal; display stays off if no OLED ACKs
    ESP_ERROR_CHECK(strap_init());   // after sync: it reports through the uplink
    ESP_ERROR_CHECK(vitals_init());  // probes the MAX30102 in its own task; absent sensor is not an error
    ESP_ERROR_CHECK(obstacle_init()); // probes the VL53L1X in its own task; absent sensor is not an error

    // Fail-safe OTA: reaching here means this firmware boots fine, so keep it.
    // If a new image crashes before this line, the bootloader rolls back.
    esp_ota_mark_app_valid_cancel_rollback();

    ESP_LOGI(TAG, "Bindu ready");
    log_memory(NULL);
    esp_timer_handle_t mem_timer;
    const esp_timer_create_args_t mem_args = { .callback = log_memory, .name = "mem_log", .skip_unhandled_events = true };
    if (esp_timer_create(&mem_args, &mem_timer) == ESP_OK) {
        esp_timer_start_periodic(mem_timer, MEM_LOG_PERIOD_US);
    }
    feedback_play(FEEDBACK_BOOT_READY);
}
