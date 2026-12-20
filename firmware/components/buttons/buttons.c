// Polled buttons: 10 ms poll, 3 stable samples (30 ms) to debounce.
// CANCEL held BINDU_REPAIR_HOLD_S (not in ALERT mode) publishes BINDU_EVT_REPAIR_REQUEST.

#include <stdbool.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "sdkconfig.h"
#include "binduos.h"
#include "buttons.h"
#include "feedback.h"
#include "obstacle.h"

static const char *TAG = "buttons";

#define POLL_MS          10
#define DEBOUNCE_SAMPLES 3
#define SOS_CLICK_MAX_MS 750
#define REPAIR_HOLD_MS   (CONFIG_BINDU_REPAIR_HOLD_S * 1000)

typedef struct {
    int gpio;
    bool pressed;       // debounced state
    bool raw_last;
    int stable;         // consecutive samples equal to raw_last
} button_t;

// Returns true when the debounced state changed this call.
static bool button_update(button_t *b)
{
    bool raw = (gpio_get_level(b->gpio) == 0);   // active low
    if (raw == b->raw_last) {
        if (b->stable < DEBOUNCE_SAMPLES) {
            b->stable++;
        }
    } else {
        b->raw_last = raw;
        b->stable = 1;
    }
    if (b->stable >= DEBOUNCE_SAMPLES && b->pressed != raw) {
        b->pressed = raw;
        return true;
    }
    return false;
}

static void buttons_task(void *arg)
{
    button_t sos = { .gpio = BUTTON_SOS_GPIO };
    button_t cancel = { .gpio = BUTTON_CANCEL_GPIO };
    button_t call = { .gpio = BUTTON_CALL_GPIO };
    int sos_held_ms = 0;
    bool sos_sent = false;
    int cancel_held_ms = 0;
    bool repair_done = true;   // armed by a press edge
    TickType_t last_wake = xTaskGetTickCount();

    for (;;) {
        if (button_update(&sos)) {
            if (sos.pressed) {
                ESP_LOGI(TAG, "SOS pressed - hold %d ms", SOS_HOLD_MS);
                sos_held_ms = 0;
                sos_sent = false;
            } else if (!sos_sent && sos_held_ms <= SOS_CLICK_MAX_MS) {
                ESP_LOGI(TAG, "short SOS press - obstacle toggle requested");
                obstacle_request_toggle();
            } else if (!sos_sent) {
                ESP_LOGI(TAG, "SOS released early - ignored");
            }
        }
        if (sos.pressed && !sos_sent) {
            sos_held_ms += POLL_MS;
            if (sos_held_ms >= SOS_HOLD_MS) {
                sos_sent = true;
                ESP_LOGW(TAG, "SOS held %d ms - triggering", SOS_HOLD_MS);
                bindu_publish(BINDU_EVT_SOS_BUTTON, 0);
            }
        }

        if (button_update(&cancel) && cancel.pressed) {
            ESP_LOGI(TAG, "CANCEL pressed");
            bindu_publish(BINDU_EVT_CANCEL, 0);   // press edge as before (no-op when idle)
            cancel_held_ms = 0;
            repair_done = false;
        }
        // Re-pair gesture: hold CANCEL >= BINDU_REPAIR_HOLD_S, never during an alert.
        if (cancel.pressed && !repair_done) {
            cancel_held_ms += POLL_MS;
            if (cancel_held_ms >= REPAIR_HOLD_MS) {
                repair_done = true;
                if (bindu_get_mode() == BINDU_MODE_ALERT) {
                    ESP_LOGW(TAG, "CANCEL held - re-pair ignored in ALERT mode");
                } else {
                    ESP_LOGW(TAG, "CANCEL held %d s - re-pair requested", CONFIG_BINDU_REPAIR_HOLD_S);
                    feedback_play(FEEDBACK_OBSTACLE_OFF);   // one long buzz
                    bindu_publish(BINDU_EVT_REPAIR_REQUEST, 0);
                }
            }
        }

        if (button_update(&call)) {
            ESP_LOGD(TAG, "call button %s", call.pressed ? "pressed" : "released");
            bindu_publish(BINDU_EVT_CALL_BUTTON, call.pressed ? 1.0f : 0.0f);
        }

        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(POLL_MS));
    }
}

esp_err_t buttons_init(void)
{
    gpio_config_t io = {
        .pin_bit_mask = (1ULL << BUTTON_SOS_GPIO) | (1ULL << BUTTON_CANCEL_GPIO) | (1ULL << BUTTON_CALL_GPIO),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    esp_err_t err = gpio_config(&io);
    if (err != ESP_OK) {
        return err;
    }
    BaseType_t ok = xTaskCreatePinnedToCore(buttons_task, "buttons", 3072, NULL,
                                            BINDU_PRIO_SOS, NULL, BINDU_CORE_SAFETY);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
