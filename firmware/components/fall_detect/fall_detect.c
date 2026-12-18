// Fall detection: fall_model.c (trained random forest) classifies every impact >= 2 g.
// The original rule (impact, then stillness; fall_rule.c) runs alongside and is logged for comparison;
// BINDU_FALL_USE_OLD_RULE makes it raise the event instead.
// Stand-up guard: a rise from a still seated/lying posture (gravity direction changes,
// short |a| burst) that then holds steady upright for 2 s = STAND_UP.
// Untested on this hardware: the model saw public data only (ml/fall), stand-up thresholds are guesses.

#include <math.h>
#include <stdbool.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "fall_detect.h"
#include "fall_model.h"
#include "fall_rule.h"
#include "mpu6050.h"

static const char *TAG = "fall_detect";

#define SAMPLE_PERIOD_MS     10      // 100 Hz
#define MAX_GAP_US           100000  // longer read gaps restart the model window
#define ERR_LOG_PERIOD_US    5000000 // rate-limit for read-error logs
#define MAG_LOG_PERIOD_MS    1000    // demo log of |a| while waiting for stillness

// Stand-up guard (wrist-worn, so it keys on the gravity direction + a rise burst).
#define SEAT_STILL_MS        3000    // still this long = "seated / lying" reference captured
#define SEAT_STILL_TOL_G     0.10f
#define RISE_WINDOW_MS       3000    // give up this long (+ hold time) after the rise burst
#define RISE_BURST_G         0.25f   // |a|-1 excursion that starts a rise
#define RISE_TILT_DEG        25.0f   // gravity direction change vs the seated reference
#define UPRIGHT_HOLD_MS      2000    // steady after the rise before STAND_UP is raised
#define UPRIGHT_TILT_DEG     15.0f   // allowed drift while "held"
#define GRAV_ALPHA           0.05f   // gravity low-pass at 100 Hz

static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static motion_sample_t s_sample;
static volatile bool s_have_sample;
static fall_model_t s_model;   // ~5 KB, too big for the task stack

#if CONFIG_BINDU_FALL_USE_OLD_RULE
#define USE_OLD_RULE 1
#else
#define USE_OLD_RULE 0
#endif

bool fall_detect_get_sample(motion_sample_t *out)
{
    if (!s_have_sample) {
        return false;
    }
    portENTER_CRITICAL(&s_mux);
    *out = s_sample;
    portEXIT_CRITICAL(&s_mux);
    return esp_timer_get_time() - out->t_us < 300000;
}

static float angle_deg(const float a[3], const float b[3])
{
    float da = sqrtf(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    float db = sqrtf(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]);
    if (da < 0.1f || db < 0.1f) {
        return 0.0f;
    }
    float c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (da * db);
    c = fmaxf(-1.0f, fminf(1.0f, c));
    return acosf(c) * (180.0f / 3.14159265f);
}

static void fall_task(void *arg)
{
    fall_rule_t rule = { 0 };
    int mag_log_ms = 0;
    int64_t last_sample_us = 0;
    int64_t last_err_log_us = -ERR_LOG_PERIOD_US;
    TickType_t last_wake = xTaskGetTickCount();
    fall_model_reset(&s_model);

    // stand-up: NEED_STILL -> SEATED (reference known) -> RISING (hold upright) -> NEED_STILL
    enum { SU_NEED_STILL, SU_SEATED, SU_RISING } su = SU_NEED_STILL;
    float grav[3] = { 0, 0, 1 }, ref[3] = { 0, 0, 1 }, held[3] = { 0, 0, 1 };
    bool grav_init = false;
    int su_still_ms = 0, su_rise_ms = 0, su_hold_ms = 0;
    float su_burst = 0.0f;

    for (;;) {
        float am[3], gm[3];
        esp_err_t err = mpu6050_read_motion(am, gm);
        if (err != ESP_OK) {
            // No fake data: skip this sample, keep state, log at most every 5 s.
            int64_t now = esp_timer_get_time();
            if (now - last_err_log_us >= ERR_LOG_PERIOD_US) {
                ESP_LOGE(TAG, "accel read failed: %s (sample skipped)", esp_err_to_name(err));
                last_err_log_us = now;
            }
            vTaskDelay(pdMS_TO_TICKS(SAMPLE_PERIOD_MS));
            last_wake = xTaskGetTickCount();
            continue;
        }
        float mag = sqrtf(am[0] * am[0] + am[1] * am[1] + am[2] * am[2]);
        portENTER_CRITICAL(&s_mux);
        s_sample = (motion_sample_t){ am[0], am[1], am[2], gm[0], gm[1], gm[2], esp_timer_get_time() };
        portEXIT_CRITICAL(&s_mux);
        s_have_sample = true;

        int64_t now_us = esp_timer_get_time();
        if (now_us - last_sample_us > MAX_GAP_US) {
            fall_model_reset(&s_model);
        }
        last_sample_us = now_us;

        fall_model_result_t res;
        if (fall_model_push_100hz(&s_model, am, gm, &res)) {
            ESP_LOGW(TAG, "model: %s, p=%.2f (limit %.2f), peak %.1f g", res.fall ? "FALL" : "no fall",
                     res.prob, fall_model_threshold(), res.peak_g);
            if (res.fall && !USE_OLD_RULE) {
                bindu_publish(BINDU_EVT_FALL, res.peak_g);
            }
        }

        bool was_impact = rule.impact_seen;
        bool rule_fall = fall_rule_step(&rule, mag, SAMPLE_PERIOD_MS);
        if (rule_fall) {
            ESP_LOGW(TAG, "old rule: FALL, impact %.1f g", rule.impact_g);
            if (USE_OLD_RULE) {
                bindu_publish(BINDU_EVT_FALL, rule.impact_g);
            }
        } else if (rule.impact_seen && !was_impact) {
            ESP_LOGI(TAG, "impact %.2f g - old rule waits for %d ms stillness", mag, FALL_RULE_STILL_MS);
            mag_log_ms = 0;
        } else if (rule.impact_seen) {
            mag_log_ms += SAMPLE_PERIOD_MS;
            if (mag_log_ms >= MAG_LOG_PERIOD_MS) {
                mag_log_ms = 0;
                ESP_LOGI(TAG, "|a| = %.2f g", mag);
            }
        }

        // ---- Stand-up detection; stays out of the way while a fall is being evaluated ----
        if (!grav_init) {
            memcpy(grav, am, sizeof(grav));
            grav_init = true;
        } else {
            for (int i = 0; i < 3; i++) {
                grav[i] += GRAV_ALPHA * (am[i] - grav[i]);
            }
        }
        if (rule.impact_seen || mag > FALL_RULE_IMPACT_G) {
            su = SU_NEED_STILL;
            su_still_ms = 0;
        } else {
            bool still = fabsf(mag - 1.0f) < SEAT_STILL_TOL_G;
            switch (su) {
            case SU_NEED_STILL:
                su_still_ms = still ? su_still_ms + SAMPLE_PERIOD_MS : 0;
                if (su_still_ms >= SEAT_STILL_MS) {
                    memcpy(ref, grav, sizeof(ref));
                    su = SU_SEATED;
                    ESP_LOGD(TAG, "stand-up: reference posture captured");
                }
                break;
            case SU_SEATED: {
                float dev = fabsf(mag - 1.0f);
                if (dev >= RISE_BURST_G) {
                    su = SU_RISING;
                    su_rise_ms = 0;
                    su_hold_ms = 0;
                    su_burst = dev;
                    memcpy(held, grav, sizeof(held));
                } else if (still) {
                    memcpy(ref, grav, sizeof(ref));   // follow slow posture drift while still
                }
                break;
            }
            case SU_RISING: {
                su_rise_ms += SAMPLE_PERIOD_MS;
                su_burst = fmaxf(su_burst, fabsf(mag - 1.0f));
                float tilt = angle_deg(grav, ref);
                float drift = angle_deg(grav, held);
                if (tilt >= RISE_TILT_DEG && fabsf(mag - 1.0f) < 0.2f && drift < UPRIGHT_TILT_DEG) {
                    su_hold_ms += SAMPLE_PERIOD_MS;
                } else {
                    su_hold_ms = 0;
                    memcpy(held, grav, sizeof(held));
                }
                if (su_hold_ms >= UPRIGHT_HOLD_MS) {
                    ESP_LOGW(TAG, "stand-up detected (burst %.2f g, tilt %.0f deg)", su_burst, tilt);
                    bindu_publish(BINDU_EVT_STAND_UP, tilt);
                    su = SU_NEED_STILL;
                    su_still_ms = 0;
                } else if (su_rise_ms >= RISE_WINDOW_MS + UPRIGHT_HOLD_MS) {
                    su = SU_NEED_STILL;
                    su_still_ms = 0;
                }
                break;
            }
            }
        }

        vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(SAMPLE_PERIOD_MS));
    }
}

esp_err_t fall_detect_init(void)
{
    esp_err_t err = mpu6050_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "MPU-6050 not found at 0x68 (%s) - fall detection DISABLED, SOS still works",
                 esp_err_to_name(err));
        return ESP_OK;
    }
    BaseType_t ok = xTaskCreatePinnedToCore(fall_task, "fall_detect", 4096, NULL,
                                            BINDU_PRIO_FALL, NULL, BINDU_CORE_SAFETY);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
