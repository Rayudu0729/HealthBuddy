// Alert flow:
//   FALL -> ALERT mode, 15 s cancel window with a countdown tick each second.
//           CANCEL inside the window = nothing sent; window expiry = send.
//   SOS (already held 3 s by the buttons module) -> confirm pattern, send now.
//   CANCEL after a FALL was sent (still in ALERT mode) -> FALL_CANCELLED, so the
//           backend closes the open fall alert.
//   CANCEL after an SOS -> back to DAY locally, nothing sent (SOS is deliberate;
//           the caregiver acknowledges on the dashboard).
//   ALERT mode also ends by itself after ALERT_MAX_S (safety net).
// Sending hands the event to the sync uplink (queued, retried until delivered).

#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "feedback.h"
#include "display.h"
#include "alerts.h"
#include "sync.h"
#include "vitals.h"
#include "sdkconfig.h"

static const char *TAG = "alerts";

#define FALL_CANCEL_WINDOW_S 15
#define TICK_PERIOD_MS       1000
#define ALERT_MAX_S          600   // auto-return to DAY after 10 min in ALERT

static QueueHandle_t s_alert_queue;

// Stand-up guard policy. Returns true (and why) when this stand-up deserves a warning.
static bool standup_risky(char *why, size_t len)
{
    int hr = 0, spo2 = 0;
    int64_t age_s = 0;
    bool have = vitals_get_latest(&hr, &spo2, &age_s);
    bool fresh = have && age_s < CONFIG_BINDU_STANDUP_VITALS_MAX_AGE_S;
    if (fresh && (hr > CONFIG_BINDU_STANDUP_HR_MAX || spo2 < CONFIG_BINDU_STANDUP_SPO2_MIN)) {
        snprintf(why, len, "vitals HR %d SpO2 %d", hr, spo2);
        return true;
    }
#ifdef CONFIG_BINDU_STANDUP_DEMO_ALWAYS
    snprintf(why, len, "demo mode (vitals %s)", fresh ? "ok" : "stale/none");
    return true;
#else
    snprintf(why, len, "vitals %s", fresh ? "ok" : "stale/none");
    return false;
#endif
}

static void on_event(const bindu_event_t *evt, void *ctx)
{
    xQueueSend(s_alert_queue, evt, 0);
}

// Backend stores the event, pushes it to the dashboard and sends the SMS.
static void send_alert(const char *what, sync_event_type_t type, float value, bool has_value)
{
    esp_err_t err = sync_report_event(type, value, has_value);
    if (err == ESP_OK) {
        ESP_LOGW(TAG, "ALERT SENT: %s (queued for uplink)", what);
    } else {
        ESP_LOGE(TAG, "ALERT %s not queued (%s)", what, esp_err_to_name(err));
    }
    feedback_play(FEEDBACK_ALERT_SENT);
}

static void alert_task(void *arg)
{
    bindu_event_t evt;
    char msg[48];
    int countdown_s = 0;          // 0 = no fall window running
    float pending_fall_g = 0.0f;
    bool fall_sent = false;       // a FALL went out and can still be cancelled
    bool sos_sent = false;        // an SOS went out; CANCEL only leaves ALERT locally
    int64_t alert_deadline_us = 0; // 0 = no ALERT timeout armed
    TickType_t next_tick = 0;
    int64_t last_standup_us = -((int64_t)CONFIG_BINDU_STANDUP_COOLDOWN_S * 1000000);

    for (;;) {
        TickType_t wait = portMAX_DELAY;
        if (countdown_s > 0) {
            TickType_t now = xTaskGetTickCount();
            wait = ((int32_t)(next_tick - now) > 0) ? (next_tick - now) : 0;
        }
        if (alert_deadline_us != 0) {
            int64_t left_us = alert_deadline_us - esp_timer_get_time();
            TickType_t t = left_us > 0 ? pdMS_TO_TICKS(left_us / 1000) + 1 : 0;
            if (t < wait) {
                wait = t;
            }
        }

        if (xQueueReceive(s_alert_queue, &evt, wait) != pdTRUE) {
            if (alert_deadline_us != 0 && esp_timer_get_time() >= alert_deadline_us) {
                alert_deadline_us = 0;
                fall_sent = false;
                sos_sent = false;
                if (bindu_get_mode() == BINDU_MODE_ALERT) {
                    ESP_LOGW(TAG, "ALERT mode timed out after %d s - back to DAY", ALERT_MAX_S);
                    bindu_set_mode(BINDU_MODE_DAY);
                    display_show_clock();
                }
            }
            // Timeout: one second of the cancel window has passed.
            if (countdown_s > 0 && (int32_t)(next_tick - xTaskGetTickCount()) <= 0) {
                countdown_s--;
                next_tick += pdMS_TO_TICKS(TICK_PERIOD_MS);
                if (countdown_s == 0) {
                    snprintf(msg, sizeof(msg), "FALL %.1f g", pending_fall_g);
                    uint32_t delivered = sync_alerts_delivered();   // screen shows "Alert sent" once it grows
                    send_alert(msg, SYNC_EVT_FALL, pending_fall_g, true);
                    fall_sent = true;
                    display_show_alert(DISPLAY_ALERT_FALL_QUEUED, (int)delivered);
                } else {
                    ESP_LOGW(TAG, "Fall alert in %d s - press CANCEL", countdown_s);
                    feedback_play(FEEDBACK_FALL_COUNTDOWN_TICK);
                    display_show_alert(DISPLAY_ALERT_FALL_COUNTDOWN, countdown_s);
                }
            }
            continue;
        }

        switch (evt.id) {
        case BINDU_EVT_FALL:
            if (countdown_s > 0) {
                ESP_LOGI(TAG, "FALL ignored - cancel window already running");
                break;
            }
            bindu_set_mode(BINDU_MODE_ALERT);
            alert_deadline_us = esp_timer_get_time() + (int64_t)ALERT_MAX_S * 1000000;
            pending_fall_g = evt.value;
            countdown_s = FALL_CANCEL_WINDOW_S;
            ESP_LOGW(TAG, "Fall alert in %d s - press CANCEL", countdown_s);
            feedback_play(FEEDBACK_FALL_COUNTDOWN_TICK);
            display_show_alert(DISPLAY_ALERT_FALL_COUNTDOWN, countdown_s);
            next_tick = xTaskGetTickCount() + pdMS_TO_TICKS(TICK_PERIOD_MS);
            break;
        case BINDU_EVT_CANCEL:
            if (countdown_s > 0) {
                countdown_s = 0;
                ESP_LOGW(TAG, "Fall alert CANCELLED by user - nothing sent");
                feedback_play(FEEDBACK_ALERT_CANCELLED);
                bindu_set_mode(BINDU_MODE_DAY);
                alert_deadline_us = 0;
            } else if (fall_sent && bindu_get_mode() == BINDU_MODE_ALERT) {
                fall_sent = false;
                ESP_LOGW(TAG, "Sent fall alert CANCELLED by user");
                sync_report_event(SYNC_EVT_FALL_CANCELLED, 0.0f, false);
                feedback_play(FEEDBACK_ALERT_CANCELLED);
                bindu_set_mode(BINDU_MODE_DAY);
                alert_deadline_us = 0;
            } else if (sos_sent && bindu_get_mode() == BINDU_MODE_ALERT) {
                sos_sent = false;
                alert_deadline_us = 0;
                ESP_LOGW(TAG, "SOS alert mode left by user (local only, nothing sent)");
                feedback_play(FEEDBACK_ALERT_CANCELLED);
                bindu_set_mode(BINDU_MODE_DAY);
            } else {
                ESP_LOGD(TAG, "CANCEL ignored - no alert pending");
            }
            break;
        case BINDU_EVT_SOS_BUTTON: {
            if (countdown_s > 0) {
                ESP_LOGW(TAG, "SOS overrides pending fall countdown");
                countdown_s = 0;
            }
            fall_sent = false;    // SOS is deliberate: CANCEL no longer withdraws anything
            sos_sent = true;
            bindu_set_mode(BINDU_MODE_ALERT);
            alert_deadline_us = esp_timer_get_time() + (int64_t)ALERT_MAX_S * 1000000;
            feedback_play(FEEDBACK_SOS_CONFIRMED);
            uint32_t delivered = sync_alerts_delivered();   // screen shows "Alert sent" once it grows
            send_alert("SOS", SYNC_EVT_SOS, 0.0f, false);
            display_show_alert(DISPLAY_ALERT_SOS_QUEUED, (int)delivered);
            bindu_publish(BINDU_EVT_SOS_SENT, 0.0f);   // voice: "help is on the way"
            break;
        }
        case BINDU_EVT_MISSED_CALL:
            // Incoming caregiver call stopped ringing unanswered; the backend logs it.
            // voice.c plays the cached "missed call" prompt.
            ESP_LOGW(TAG, "missed call from caregiver");
            feedback_play(FEEDBACK_MISSED_CALL);
            break;
        case BINDU_EVT_LOW_BATTERY:
            ESP_LOGW(TAG, "battery low (%.0f%%)", evt.value);
            sync_report_event(SYNC_EVT_BATTERY_LOW, evt.value, true);
            break;
        case BINDU_EVT_STAND_UP: {
            int64_t now_us = esp_timer_get_time();
            char why[48];
            if (bindu_get_mode() == BINDU_MODE_ALERT || countdown_s > 0) {
                ESP_LOGD(TAG, "stand-up ignored during ALERT / fall window");
            } else if (now_us - last_standup_us < (int64_t)CONFIG_BINDU_STANDUP_COOLDOWN_S * 1000000) {
                ESP_LOGD(TAG, "stand-up warning in cooldown");
            } else if (standup_risky(why, sizeof(why))) {
                last_standup_us = now_us;
                ESP_LOGW(TAG, "STAND-UP WARNING: %s", why);
                feedback_play(FEEDBACK_STANDUP_WARNING);
                sync_report_event(SYNC_EVT_STANDUP_WARNING, 0.0f, false);
                bindu_publish(BINDU_EVT_STANDUP_WARNING, 0.0f);
            } else {
                ESP_LOGI(TAG, "stand-up, no warning (%s)", why);
            }
            break;
        }
        default:
            break;
        }
    }
}

esp_err_t alerts_init(void)
{
    s_alert_queue = xQueueCreate(8, sizeof(bindu_event_t));
    if (s_alert_queue == NULL) {
        return ESP_ERR_NO_MEM;
    }

    bindu_subscribe(BINDU_EVT_FALL, on_event, NULL);
    bindu_subscribe(BINDU_EVT_SOS_BUTTON, on_event, NULL);
    bindu_subscribe(BINDU_EVT_CANCEL, on_event, NULL);
    bindu_subscribe(BINDU_EVT_MISSED_CALL, on_event, NULL);
    bindu_subscribe(BINDU_EVT_LOW_BATTERY, on_event, NULL);
    bindu_subscribe(BINDU_EVT_STAND_UP, on_event, NULL);

    BaseType_t ok = xTaskCreatePinnedToCore(alert_task, "alerts", 4096, NULL,
                                            BINDU_PRIO_SOS, NULL, BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
