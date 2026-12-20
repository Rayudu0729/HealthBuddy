// Obstacle warning.
//
// Gesture (MPU6050 via fall_detect_get_sample): forearm roughly horizontal and steady for
// BINDU_OBST_STEADY_MS arms the gesture; a deliberate wrist bend (gyro spike) while armed
// toggles the warning. OFF also after the arm stays lowered for BINDU_OBST_LOWERED_OFF_S or
// after BINDU_OBST_TIMEOUT_S. While ON the VL53L1X ranges at ~14 Hz and the DRV2605L pulses
// like a parking sensor. Suspended (switched off silently) during ALERT or when the strap is open.

#include <math.h>
#include <stdbool.h>
#include <stdatomic.h>
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "feedback.h"
#include "fall_detect.h"
#include "i2c_bus.h"
#include "strap.h"
#include "obstacle.h"

#ifdef CONFIG_BINDU_OBST_ENABLE

#include "VL53L1X_api.h"
#include "vl53l1x_glue.h"

static const char *TAG = "obstacle";

#define TOF_ADDR          0x29
#define ST_DEVICE         0x52
#define TOF_ROI_SPADS     8        // narrower cone than the full 16x16 field of view
#define TOF_BUDGET_MS     50
#define TOF_PERIOD_MS     70       // ~14 Hz
#define LOOP_MS           10
#define ARM_WINDOW_MS     4000     // armed gesture expires if no bend comes
#define LOCKOUT_MS        2000     // ignore gestures right after a toggle
#define MAX_READ_ERRORS   5
#define PULSE_NEAR_MS     120      // < NEAR_MM: effectively continuous
#define PULSE_MID_MS      300
#define PULSE_FAR_MS      700

#ifdef CONFIG_BINDU_OBST_DEBUG_LOG
#define DBG(...) ESP_LOGI(TAG, __VA_ARGS__)
#else
#define DBG(...) ((void)0)
#endif

static volatile bool s_active;
static atomic_bool s_request_toggle;

void obstacle_request_toggle(void)
{
    atomic_store(&s_request_toggle, true);
}

bool obstacle_is_active(void)
{
    return s_active;
}

static bool tof_init(void)
{
    if (i2c_bus_init() != ESP_OK || i2c_bus_probe(TOF_ADDR) != ESP_OK) {
        ESP_LOGW(TAG, "VL53L1X not found at 0x%02X - obstacle warning disabled", TOF_ADDR);
        return false;
    }
    i2c_master_dev_handle_t dev;
    if (i2c_bus_add_device(TOF_ADDR, &dev) != ESP_OK) {
        ESP_LOGE(TAG, "VL53L1X: add_device failed - disabled");
        return false;
    }
    vl53l1x_glue_set_device(dev);

    uint16_t id = 0;
    if (VL53L1X_GetSensorId(ST_DEVICE, &id) != 0 || id != 0xEACC) {
        ESP_LOGE(TAG, "VL53L1X: unexpected sensor id 0x%04X (%s) - disabled", id,
                 esp_err_to_name(vl53l1x_glue_last_error()));
        return false;
    }
    uint8_t booted = 0;
    for (int i = 0; i < 100 && !booted; i++) {
        if (VL53L1X_BootState(ST_DEVICE, &booted) != 0) {
            break;
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    if (!booted) {
        ESP_LOGE(TAG, "VL53L1X boot timeout - disabled");
        return false;
    }
    if (VL53L1X_SensorInit(ST_DEVICE) != 0 ||
        VL53L1X_SetDistanceMode(ST_DEVICE, 2) != 0 ||            // long
        VL53L1X_SetTimingBudgetInMs(ST_DEVICE, TOF_BUDGET_MS) != 0 ||
        VL53L1X_SetInterMeasurementInMs(ST_DEVICE, TOF_PERIOD_MS) != 0 ||
        VL53L1X_SetROI(ST_DEVICE, TOF_ROI_SPADS, TOF_ROI_SPADS) != 0 ||
        vl53l1x_glue_last_error() != ESP_OK) {
        ESP_LOGE(TAG, "VL53L1X init failed (%s) - disabled", esp_err_to_name(vl53l1x_glue_last_error()));
        return false;
    }
    ESP_LOGI(TAG, "VL53L1X ready: long mode, ROI %dx%d, %d ms budget, ~%d Hz", TOF_ROI_SPADS, TOF_ROI_SPADS,
             TOF_BUDGET_MS, 1000 / TOF_PERIOD_MS);
    return true;
}

static bool suspended(void)
{
    return bindu_get_mode() == BINDU_MODE_ALERT || strap_is_open();
}

static float axis_of(const motion_sample_t *s, int axis, bool gyro)
{
    const float a[3] = { gyro ? s->gx : s->ax, gyro ? s->gy : s->ay, gyro ? s->gz : s->az };
    return a[axis];
}

static void obstacle_task(void *arg)
{
    if (!tof_init()) {
        vTaskDelete(NULL);
        return;
    }

    const float horiz_g = CONFIG_BINDU_OBST_HORIZ_TOL_MG / 1000.0f;
    const float lowered_g = CONFIG_BINDU_OBST_LOWERED_MG / 1000.0f;

    int64_t last_us = esp_timer_get_time();
    int steady_ms = 0, armed_ms = 0, lowered_ms = 0, lockout_ms = 0, dbg_ms = 0;
    bool armed = false;
    int64_t on_since_us = 0, last_pulse_us = 0;
    int read_errors = 0;
    bool was_suspended = false;

    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(LOOP_MS));
        int64_t now_us = esp_timer_get_time();
        int dt = (int)((now_us - last_us) / 1000);
        last_us = now_us;
        dbg_ms += dt;
        if (lockout_ms > 0) {
            lockout_ms -= dt;
        }

        bool request_toggle = atomic_exchange(&s_request_toggle, false);

        // --- suspension: ALERT / strap open ---
        if (suspended()) {
            if (request_toggle) {
                ESP_LOGI(TAG, "obstacle toggle request ignored (%s)", strap_is_open() ? "strap open" : "ALERT");
            }
            if (s_active) {
                ESP_LOGW(TAG, "suspended (%s) - warning OFF", strap_is_open() ? "strap open" : "ALERT");
                VL53L1X_StopRanging(ST_DEVICE);
                s_active = false;
            }
            steady_ms = armed_ms = lowered_ms = 0;
            armed = false;
            was_suspended = true;
            continue;
        }
        if (was_suspended) {
            was_suspended = false;
            lockout_ms = LOCKOUT_MS;
        }

        motion_sample_t s;
        bool have = fall_detect_get_sample(&s);

        // --- gesture ---
        bool toggle = false;
        if (have) {
            float fa = fabsf(axis_of(&s, CONFIG_BINDU_OBST_FOREARM_AXIS, false));
            float bend = fabsf(axis_of(&s, CONFIG_BINDU_OBST_BEND_GYRO_AXIS, true));
            float gmag = sqrtf(s.gx * s.gx + s.gy * s.gy + s.gz * s.gz);
            bool horizontal = fa < horiz_g;

            if (!horizontal) {
                if (armed) {
                    DBG("gesture disarmed: forearm not horizontal (%.2f g on axis)", fa);
                }
                armed = false;
                steady_ms = armed_ms = 0;
            } else if (!armed) {
                steady_ms = (gmag < CONFIG_BINDU_OBST_STEADY_DPS) ? steady_ms + dt : 0;
                if (steady_ms >= CONFIG_BINDU_OBST_STEADY_MS) {
                    armed = true;
                    armed_ms = 0;
                    DBG("gesture ARMED (horizontal + steady %d ms) - bend wrist to toggle", steady_ms);
                }
            } else {
                armed_ms += dt;
                if (bend >= CONFIG_BINDU_OBST_BEND_DPS && lockout_ms <= 0) {
                    DBG("wrist bend %.0f dps while armed -> toggle", bend);
                    toggle = true;
                } else if (armed_ms >= ARM_WINDOW_MS) {
                    armed = false;
                    steady_ms = 0;
                    DBG("gesture disarmed: no bend within %d ms", ARM_WINDOW_MS);
                }
            }
            if (!armed && bend >= CONFIG_BINDU_OBST_BEND_DPS && dbg_ms >= 500) {
                dbg_ms = 0;
                DBG("bend %.0f dps ignored (not armed: steady %d/%d ms, horizontal %d)", bend, steady_ms,
                    CONFIG_BINDU_OBST_STEADY_MS, horizontal);
            }

            // arm lowered -> OFF
            if (s_active) {
                lowered_ms = (fa > lowered_g) ? lowered_ms + dt : 0;
                if (lowered_ms >= CONFIG_BINDU_OBST_LOWERED_OFF_S * 1000) {
                    ESP_LOGI(TAG, "arm lowered for %d s - warning OFF", CONFIG_BINDU_OBST_LOWERED_OFF_S);
                    toggle = true;
                }
            }
        }

        if (s_active && (now_us - on_since_us) >= (int64_t)CONFIG_BINDU_OBST_TIMEOUT_S * 1000000) {
            ESP_LOGI(TAG, "%d s timeout - warning OFF", CONFIG_BINDU_OBST_TIMEOUT_S);
            toggle = true;
        }

        if (toggle || request_toggle) {
            armed = false;
            steady_ms = armed_ms = lowered_ms = 0;
            lockout_ms = LOCKOUT_MS;
            if (!s_active) {
                if (VL53L1X_StartRanging(ST_DEVICE) == 0) {
                    s_active = true;
                    on_since_us = now_us;
                    last_pulse_us = 0;
                    read_errors = 0;
                    ESP_LOGW(TAG, "obstacle warning ON");
                    feedback_play(FEEDBACK_OBSTACLE_ON);
                } else {
                    ESP_LOGE(TAG, "StartRanging failed (%s)", esp_err_to_name(vl53l1x_glue_last_error()));
                }
            } else {
                VL53L1X_StopRanging(ST_DEVICE);
                s_active = false;
                ESP_LOGW(TAG, "obstacle warning OFF");
                feedback_play(FEEDBACK_OBSTACLE_OFF);
            }
            continue;
        }

        // --- ranging + haptics ---
        if (!s_active) {
            continue;
        }
        uint8_t ready = 0;
        if (VL53L1X_CheckForDataReady(ST_DEVICE, &ready) != 0) {
            if (++read_errors >= MAX_READ_ERRORS) {
                ESP_LOGE(TAG, "VL53L1X read errors - warning OFF (%s)", esp_err_to_name(vl53l1x_glue_last_error()));
                VL53L1X_StopRanging(ST_DEVICE);
                s_active = false;
            }
            continue;
        }
        if (!ready) {
            continue;
        }
        VL53L1X_Result_t r = { 0 };
        if (VL53L1X_GetResult(ST_DEVICE, &r) != 0 || VL53L1X_ClearInterrupt(ST_DEVICE) != 0) {
            read_errors++;
            continue;
        }
        read_errors = 0;
        if (r.Status != 0) {
            continue;   // no valid target: stay silent
        }
        int mm = r.Distance;
        int interval_ms;
        feedback_pattern_t pat;
        if (mm < CONFIG_BINDU_OBST_NEAR_MM) {
            interval_ms = PULSE_NEAR_MS;
            pat = FEEDBACK_OBSTACLE_PULSE_NEAR;
        } else if (mm < CONFIG_BINDU_OBST_MID_MM) {
            interval_ms = PULSE_MID_MS;
            pat = FEEDBACK_OBSTACLE_PULSE_MID;
        } else if (mm < CONFIG_BINDU_OBST_FAR_MM) {
            interval_ms = PULSE_FAR_MS;
            pat = FEEDBACK_OBSTACLE_PULSE_FAR;
        } else {
            continue;   // > far threshold: silent
        }
        if (now_us - last_pulse_us >= (int64_t)interval_ms * 1000) {
            last_pulse_us = now_us;
            feedback_play(pat);
        }
    }
}

esp_err_t obstacle_init(void)
{
    BaseType_t ok = xTaskCreatePinnedToCore(obstacle_task, "obstacle", 4096, NULL,
                                            BINDU_PRIO_VITALS, NULL, BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}

#else

void obstacle_request_toggle(void) {}

bool obstacle_is_active(void)
{
    return false;
}

esp_err_t obstacle_init(void)
{
    return ESP_OK;
}

#endif
