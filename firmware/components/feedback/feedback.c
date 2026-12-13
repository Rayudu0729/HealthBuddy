// Buzzer + haptic patterns. feedback_play() only queues; the feedback task plays.

#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "driver/ledc.h"
#include "esp_log.h"
#include "binduos.h"
#include "feedback.h"
#include "drv2605.h"

static const char *TAG = "feedback";

#define MAX_STEPS   12
#ifdef CONFIG_BINDU_OBST_BUZZER
#define OBST_BUZZ_MS 40
#else
#define OBST_BUZZ_MS 0   // 0 terminates the step list: haptic only
#endif
#define MAX_EFFECTS 4

// Buzzer steps alternate on/off durations in ms, 0-terminated.
typedef struct {
    const char *name;
    uint16_t steps_ms[MAX_STEPS];
    uint8_t effects[MAX_EFFECTS];   // DRV2605 ERM library 1 effect ids, 0-terminated
} pattern_t;

static const pattern_t PATTERNS[FEEDBACK_PATTERN_COUNT] = {
    [FEEDBACK_BOOT_READY]          = { "BOOT_READY",          { 150, 100, 150, 100, 150 },                        { 1 } },
    [FEEDBACK_SOS_CONFIRMED]       = { "SOS_CONFIRMED",       { 300, 150, 300, 150, 300 },             { 14 } },
    [FEEDBACK_FALL_COUNTDOWN_TICK] = { "FALL_COUNTDOWN_TICK", { 80 },                                  { 1 } },
    [FEEDBACK_ALERT_CANCELLED]     = { "ALERT_CANCELLED",     { 600 },                                 { 10 } },
    [FEEDBACK_ALERT_SENT]          = { "ALERT_SENT",          { 60, 60, 60, 60, 60, 60, 60, 60, 60 },  { 52 } },
    // Obstacle warning: distinct from the alert patterns. Pulses only buzz if BINDU_OBST_BUZZER is set.
    [FEEDBACK_OBSTACLE_ON]         = { "OBSTACLE_ON",         { 80, 80, 80 },                          { 1, 7, 1 } },
    [FEEDBACK_OBSTACLE_OFF]        = { "OBSTACLE_OFF",        { 400 },                                 { 47 } },
    [FEEDBACK_OBSTACLE_PULSE_NEAR] = { "OBSTACLE_NEAR",       { OBST_BUZZ_MS },                        { 47 } },
    [FEEDBACK_OBSTACLE_PULSE_MID]  = { "OBSTACLE_MID",        { OBST_BUZZ_MS },                        { 1 } },
    [FEEDBACK_OBSTACLE_PULSE_FAR]  = { "OBSTACLE_FAR",        { OBST_BUZZ_MS },                        { 7 } },
    [FEEDBACK_STANDUP_WARNING]     = { "STANDUP_WARNING",     { 0 },                                   { 7, 7 } },
    [FEEDBACK_VOICE_LISTEN]        = { "VOICE_LISTEN",        { 0 },                                   { 1 } },
    [FEEDBACK_CALL_RING]           = { "CALL_RING",           { 0 },                                   { 47, 47 } },
    [FEEDBACK_MISSED_CALL]         = { "MISSED_CALL",         { 120, 120, 120 },                       { 10, 10 } },
    [FEEDBACK_NOT_PAIRED]          = { "NOT_PAIRED",          { 700, 200, 700, 200, 700 },             { 47, 47 } },
    [FEEDBACK_SETUP_MODE]          = { "SETUP_MODE",          { 80, 80, 80, 80, 400 },                 { 1, 1 } },
};

#define DIGITS_MAX     8
#define DIGIT_BEEP_MS  150
#define DIGIT_GAP_MS   700
#define DIGITS_REPEAT_GAP_MS 2000

typedef struct {
    int pattern;                 // feedback_pattern_t, or -1 = digits
    char digits[DIGITS_MAX];
} fb_item_t;

static QueueHandle_t s_queue;

// The buzzer is driven with a square-wave tone, not a steady level: a passive buzzer only
// clicks on a DC level, and an active buzzer still sounds when its supply is chopped.
#define BUZZER_TONE_HZ   2700
#define BUZZER_LEDC_MODE LEDC_LOW_SPEED_MODE
#define BUZZER_LEDC_CH   LEDC_CHANNEL_0
#define BUZZER_DUTY_ON   512   // 50 % of 10-bit

static void buzzer_set(bool on)
{
    ledc_set_duty(BUZZER_LEDC_MODE, BUZZER_LEDC_CH, on ? BUZZER_DUTY_ON : 0);
    ledc_update_duty(BUZZER_LEDC_MODE, BUZZER_LEDC_CH);
}

static esp_err_t buzzer_init(void)
{
    ledc_timer_config_t timer = {
        .speed_mode = BUZZER_LEDC_MODE,
        .duty_resolution = LEDC_TIMER_10_BIT,
        .timer_num = LEDC_TIMER_0,
        .freq_hz = BUZZER_TONE_HZ,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    esp_err_t err = ledc_timer_config(&timer);
    if (err != ESP_OK) {
        return err;
    }
    ledc_channel_config_t ch = {
        .gpio_num = BUZZER_GPIO,
        .speed_mode = BUZZER_LEDC_MODE,
        .channel = BUZZER_LEDC_CH,
        .timer_sel = LEDC_TIMER_0,
        .duty = 0,
        .hpoint = 0,
    };
    return ledc_channel_config(&ch);
}

static void play_pattern(const pattern_t *p)
{
    size_t n = 0;
    while (n < MAX_EFFECTS && p->effects[n] != 0) {
        n++;
    }
    drv2605_play(p->effects, n);   // fails harmlessly if the driver is absent

    bool on = true;
    for (int i = 0; i < MAX_STEPS && p->steps_ms[i] != 0; i++) {
        buzzer_set(on);
        vTaskDelay(pdMS_TO_TICKS(p->steps_ms[i]));
        on = !on;
    }
    buzzer_set(false);
}

// Waits ms with the buzzer in `on` state; false = another item is waiting (stop the digits).
static bool digits_step(bool on, uint32_t ms)
{
    buzzer_set(on);
    vTaskDelay(pdMS_TO_TICKS(ms));
    return uxQueueMessagesWaiting(s_queue) == 0;
}

static void play_digits(const char *code)
{
    for (int rep = 0; rep < 2; rep++) {
        for (int i = 0; code[i] != '\0'; i++) {
            int n = code[i] == '0' ? 10 : code[i] - '0';
            for (int b = 0; b < n; b++) {
                if (!digits_step(true, DIGIT_BEEP_MS) || !digits_step(false, DIGIT_BEEP_MS)) {
                    buzzer_set(false);
                    return;
                }
            }
            if (!digits_step(false, DIGIT_GAP_MS)) {
                return;
            }
        }
        if (rep == 0 && !digits_step(false, DIGITS_REPEAT_GAP_MS)) {
            return;
        }
    }
}

static void feedback_task(void *arg)
{
    fb_item_t it;
    for (;;) {
        if (xQueueReceive(s_queue, &it, portMAX_DELAY) != pdTRUE) {
            continue;
        }
        if (it.pattern < 0) {
            play_digits(it.digits);
        } else if (it.pattern < FEEDBACK_PATTERN_COUNT) {
            ESP_LOGD(TAG, "pattern %s", PATTERNS[it.pattern].name);
            play_pattern(&PATTERNS[it.pattern]);
        }
    }
}

esp_err_t feedback_init(void)
{
    ESP_ERROR_CHECK(buzzer_init());
    buzzer_set(false);

    esp_err_t err = drv2605_init();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "DRV2605L not found at 0x5A (%s) - haptics off, buzzer only", esp_err_to_name(err));
    } else {
        ESP_LOGI(TAG, "DRV2605L ready (ERM, library 1)");
    }

    s_queue = xQueueCreate(8, sizeof(fb_item_t));
    if (s_queue == NULL) {
        return ESP_ERR_NO_MEM;
    }
    BaseType_t ok = xTaskCreatePinnedToCore(feedback_task, "feedback", 3072, NULL,
                                            BINDU_PRIO_VOICE, NULL, BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}

void feedback_play(feedback_pattern_t pattern)
{
    if (s_queue == NULL || pattern >= FEEDBACK_PATTERN_COUNT) {
        return;
    }
    fb_item_t it = { .pattern = (int)pattern };
    if (xQueueSend(s_queue, &it, 0) != pdTRUE) {
        ESP_LOGW(TAG, "queue full - dropped pattern %s", PATTERNS[pattern].name);
    }
}

void feedback_play_digits(const char *code)
{
    if (s_queue == NULL || code == NULL) {
        return;
    }
    fb_item_t it = { .pattern = -1 };
    size_t n = 0;
    for (const char *c = code; *c && n < DIGITS_MAX - 1; c++) {
        if (*c >= '0' && *c <= '9') {
            it.digits[n++] = *c;
        }
    }
    if (n == 0) {
        return;
    }
    if (xQueueSend(s_queue, &it, 0) != pdTRUE) {
        ESP_LOGW(TAG, "queue full - dropped pairing code beeps");
    }
}
