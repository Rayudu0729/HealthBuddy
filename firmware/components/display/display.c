// Display task + screens. Callers only set the requested screen (under a spinlock) and
// notify the task; the task renders into the framebuffer and flushes only what changed.

#include <stdio.h>
#include <time.h>
#include "sdkconfig.h"
#include "esp_log.h"
#include "display.h"

static const char *TAG = "display";

#ifdef CONFIG_BINDU_DISPLAY_ENABLE

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "binduos.h"
#include "power.h"
#include "sync.h"
#include "vitals.h"
#include "gfx.h"
#include "i2c_bus.h"
#include "oled1bit.h"

#define DISPLAY_PRIO        5      // between GPS and vitals; not safety-critical
#define CANCELLED_SHOW_US   (3 * 1000000LL)
#define VALID_EPOCH_S       1735689600   // 2025-01-01: earlier = clock not synced yet

#define C_ON    1
#define C_OFF   0

typedef enum { SCR_CLOCK, SCR_ALERT, SCR_VITALS, SCR_CALL } screen_t;

typedef struct {
    screen_t screen;
    screen_t before_call;      // restored when the call ends
    display_alert_t alert;
    int alert_value;
    display_call_t call;
    int64_t call_start_us;
    int64_t cancelled_at_us;
    int sleep_req;             // -1 none, 0 wake, 1 sleep
    int contrast_req;          // -1 none
} state_t;

static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static state_t s_st = { .screen = SCR_CLOCK, .sleep_req = -1, .contrast_req = -1 };
static TaskHandle_t s_task;
static bool s_ok;

static bool countdown_locked(void)
{
    return s_st.screen == SCR_ALERT && s_st.alert == DISPLAY_ALERT_FALL_COUNTDOWN;
}

static void kick(void)
{
    if (s_task) {
        xTaskNotifyGive(s_task);
    }
}

// ---------------------------------------------------------------- screens
// 128x64 monochrome: emphasis is size, inversion and outline instead of gray levels.

static void draw_status_bar(void)
{
#ifdef CONFIG_BINDU_UPLINK_LTE
    const char *link = "LTE";
#else
    const char *link = "WiFi";
#endif
    bool up = sync_link_up();
    int x = 2 + gfx_text(0, 1, link, 1, C_ON);
    // Four signal bars: solid when the uplink is connected, outline + "off" when not.
    for (int i = 0; i < 4; i++) {
        int h = 2 + 2 * i;
        if (up) {
            gfx_fill_rect(x + i * 3, 8 - h, 2, h, C_ON);
        } else {
            gfx_rect(x + i * 3, 8 - h, 2, h, C_ON);
        }
    }
    if (!up) {
        gfx_text(x + 14, 1, "off", 1, C_ON);
    }

    int pct = power_get_battery_pct();
    char buf[16];
    if (pct >= 0) {
        snprintf(buf, sizeof(buf), "%d%%", pct);
    } else {
        snprintf(buf, sizeof(buf), "--%%");   // unknown, never a made-up level
    }
    int bx = 106;
    gfx_rect(bx, 0, 18, 9, C_ON);
    gfx_fill_rect(bx + 18, 2, 2, 5, C_ON);
    if (pct > 0) {
        gfx_fill_rect(bx + 2, 2, (14 * pct + 99) / 100, 5, C_ON);
    }
    gfx_text(bx - 3 - gfx_text_width(buf, 1), 1, buf, 1, C_ON);
}

// Returns ms until the next minute boundary (or 1 s when the clock is not set).
static uint32_t draw_clock(void)
{
    static const char *const WD[] = { "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" };
    static const char *const MO[] = { "Jan", "Feb", "Mar", "Apr", "May", "Jun",
                                      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
    draw_status_bar();
    time_t now = time(NULL);
    char buf[16];
    const int dw = 20, dh = 32, t = 4, y = 13;   // "88:88" = 100 px wide
    if (now < VALID_EPOCH_S) {
        const char *s = "--:--";
        gfx_big_text((GFX_W - gfx_big_text_width(s, dw, t)) / 2, y, s, dw, dh, t, C_ON);
        gfx_text_center(53, "Time not set", 1, C_ON);
        return 1000;
    }
    struct tm tm;
    localtime_r(&now, &tm);
    snprintf(buf, sizeof(buf), "%02d:%02d", tm.tm_hour, tm.tm_min);
    gfx_big_text((GFX_W - gfx_big_text_width(buf, dw, t)) / 2, y, buf, dw, dh, t, C_ON);
    snprintf(buf, sizeof(buf), "%s %d %s", WD[tm.tm_wday % 7], tm.tm_mday, MO[tm.tm_mon % 12]);
    gfx_text_center(50, buf, 2, C_ON);   // <= 10 chars = 118 px
    return (uint32_t)(60 - tm.tm_sec) * 1000;
}

// Inverted bar across the top (rows 0..10).
static void title_bar(const char *title)
{
    gfx_fill_rect(0, 0, GFX_W, 11, C_ON);
    gfx_text_center(2, title, 1, C_OFF);
}

static uint32_t draw_home(void)
{
    if (sync_is_paired()) {
        return draw_clock();
    }

    char code[9];
    if (sync_get_pairing_code(code)) {
        title_bar("Pairing code");
        gfx_text_center(21, code, 3, C_ON);
        gfx_text_center(53, "Enter in Bindu app", 1, C_ON);
    } else if (!sync_link_up() && sync_get_setup_code(code)) {
        title_bar("Setup code");
        gfx_text_center(23, code, 2, C_ON);
        gfx_text_center(53, "Bindu app: Add watch", 1, C_ON);
    } else {
        draw_clock();
    }
    // Check for a new, expired or claimed code even between clock minute boundaries.
    return 1000;
}

static uint32_t draw_alert(display_alert_t kind, int value)
{
    char buf[16];
    switch (kind) {
    case DISPLAY_ALERT_FALL_COUNTDOWN: {
        title_bar("FALL? Alert in");
        snprintf(buf, sizeof(buf), "%d", value < 0 ? 0 : value);
        const int dw = 20, dh = 34, t = 5;
        int w = gfx_big_text_width(buf, dw, t);
        int x = (GFX_W - w) / 2;
        gfx_big_text(x, 14, buf, dw, dh, t, C_ON);
        gfx_text(x + w + 4, 40, "sec", 1, C_ON);
        gfx_text_center(55, "Press CANCEL to stop", 1, C_ON);
        return 1000;
    }
    case DISPLAY_ALERT_FALL_QUEUED:
    case DISPLAY_ALERT_SOS_QUEUED:
        title_bar(kind == DISPLAY_ALERT_SOS_QUEUED ? "SOS" : "FALL ALERT");
        if (!sync_is_paired()) {
            // Same rule as voice: an unpaired watch must not look like it alerted anyone.
            gfx_text_center(14, "NOT PAIRED", 2, C_ON);
            gfx_text_center(31, "Alert NOT sent", 1, C_ON);
            gfx_text_center(41, "to a caregiver", 1, C_ON);
        } else if (sync_alerts_delivered() > (uint32_t)value && !sync_alert_pending()) {
            // value = sync_alerts_delivered() before this alert was queued; with no SOS/FALL
            // left in the queue, this one was accepted by the backend.
            gfx_text_center(20, "Alert sent", 2, C_ON);
            gfx_text_center(38, "to caregiver", 1, C_ON);
        } else {
            gfx_text_center(15, "Alert queued", 1, C_ON);
            if (sync_link_up()) {
                gfx_text_center(28, "Sending...", 2, C_ON);
            } else {
                gfx_text_center(28, "No network,", 1, C_ON);
                gfx_text_center(38, "retrying", 1, C_ON);
            }
        }
        gfx_line(0, 52, GFX_W - 1, 52, C_ON);
        gfx_text_center(55, kind == DISPLAY_ALERT_SOS_QUEUED ? "CANCEL to dismiss"
                                                             : "CANCEL if you are OK", 1, C_ON);
        return 1000;
    case DISPLAY_ALERT_CANCELLED:
    default:
        title_bar("CANCELLED");
        gfx_text_center(30, "Alert cancelled", 1, C_ON);
        return 1000;
    }
}

static uint32_t draw_vitals(void)
{
    char buf[24];
    int hr = 0, spo2 = 0;
    int64_t age_s = 0;
    bool have = vitals_get_latest(&hr, &spo2, &age_s);

    title_bar("Vitals");
    gfx_text(2, 17, "HR", 1, C_ON);
    gfx_text(2, 33, "SpO2", 1, C_ON);
    if (have) {
        snprintf(buf, sizeof(buf), "%d", hr);
        int w = gfx_text(34, 13, buf, 2, C_ON);
        gfx_text(36 + w, 20, "bpm", 1, C_ON);
        snprintf(buf, sizeof(buf), "%d", spo2);
        w = gfx_text(34, 29, buf, 2, C_ON);
        gfx_text(36 + w, 36, "%", 1, C_ON);
        if (age_s < 60) {
            snprintf(buf, sizeof(buf), "just now");
        } else if (age_s < 3600) {
            snprintf(buf, sizeof(buf), "%d min ago", (int)(age_s / 60));
        } else {
            snprintf(buf, sizeof(buf), "%d h ago", (int)(age_s / 3600));
        }
        gfx_text(GFX_W - gfx_text_width(buf, 1), 17, buf, 1, C_ON);
    } else {
        // Never a placeholder number: an absent reading is shown as absent.
        gfx_text(34, 13, "--", 2, C_ON);
        gfx_text(34, 29, "--", 2, C_ON);
        gfx_text(GFX_W - gfx_text_width("No reading", 1), 17, "No reading", 1, C_ON);
    }
    gfx_line(0, 52, GFX_W - 1, 52, C_ON);
    gfx_text_center(55, "Not a medical device", 1, C_ON);
    return 30000;
}

static uint32_t draw_call(display_call_t call, int64_t start_us)
{
    char buf[16];
    switch (call) {
    case DISPLAY_CALL_INCOMING:
        title_bar("Incoming call");
        gfx_text_center(18, "Caregiver", 2, C_ON);
        gfx_text_center(42, "Press call button", 1, C_ON);
        gfx_text_center(53, "to answer", 1, C_ON);
        return 1000;
    case DISPLAY_CALL_DIALING:
        title_bar("Calling");
        gfx_text_center(18, "Caregiver", 2, C_ON);
        gfx_text_center(42, "Press call button", 1, C_ON);
        gfx_text_center(53, "to hang up", 1, C_ON);
        return 1000;
    case DISPLAY_CALL_ACTIVE:
    default: {
        int s = (int)((esp_timer_get_time() - start_us) / 1000000);
        snprintf(buf, sizeof(buf), "%02d:%02d", (s / 60) % 100, s % 60);
        title_bar("In call: Caregiver");
        const int dw = 14, dh = 26, t = 3;
        gfx_big_text((GFX_W - gfx_big_text_width(buf, dw, t)) / 2, 16, buf, dw, dh, t, C_ON);
        gfx_text_center(55, "Press to hang up", 1, C_ON);
        return 1000;
    }
    }
}

// ---------------------------------------------------------------- task

static void display_task(void *arg)
{
    bool asleep = false;
    uint32_t wait_ms = 0;   // UINT32_MAX = until notified
    for (;;) {
        ulTaskNotifyTake(pdTRUE, wait_ms == UINT32_MAX ? portMAX_DELAY : pdMS_TO_TICKS(wait_ms));

        taskENTER_CRITICAL(&s_lock);
        if (s_st.screen == SCR_ALERT && s_st.alert == DISPLAY_ALERT_CANCELLED &&
            esp_timer_get_time() - s_st.cancelled_at_us > CANCELLED_SHOW_US) {
            s_st.screen = SCR_CLOCK;
        }
        state_t st = s_st;
        s_st.sleep_req = -1;
        s_st.contrast_req = -1;
        taskEXIT_CRITICAL(&s_lock);

        if (st.contrast_req >= 0) {
            oled_contrast((uint8_t)st.contrast_req);
        }
        if (st.sleep_req >= 0 && (st.sleep_req == 1) != asleep) {
            asleep = st.sleep_req == 1;
            oled_sleep(asleep);
        }
        if (asleep) {
            wait_ms = UINT32_MAX;
            continue;
        }

        gfx_clear();
        switch (st.screen) {
        case SCR_ALERT:  wait_ms = draw_alert(st.alert, st.alert_value); break;
        case SCR_VITALS: wait_ms = draw_vitals(); break;
        case SCR_CALL:   wait_ms = draw_call(st.call, st.call_start_us); break;
        case SCR_CLOCK:
        default:         wait_ms = draw_home(); break;
        }
        esp_err_t err = oled_flush(gfx_fb(), false);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "flush failed (%s)", esp_err_to_name(err));
        }
    }
}

esp_err_t display_init(void)
{
    // Runs once at boot from app_main; afterwards only the display task touches the panel.
    if (i2c_bus_init() != ESP_OK) {
        ESP_LOGW(TAG, "I2C bus not available - display off");
        return ESP_OK;
    }
    esp_err_t err = oled_init(CONFIG_BINDU_DISPLAY_I2C_ADDR, CONFIG_BINDU_DISPLAY_I2C_HZ,
                              CONFIG_BINDU_DISPLAY_CONTRAST);
    if (err != ESP_OK) {
        // Not fatal: the watch keeps working without a screen.
        ESP_LOGW(TAG, "OLED at 0x%02X not ready (%s) - display off",
                 CONFIG_BINDU_DISPLAY_I2C_ADDR, esp_err_to_name(err));
        oled_power_off();
        return ESP_OK;
    }
    BaseType_t ok = xTaskCreatePinnedToCore(display_task, "display", 4096, NULL, DISPLAY_PRIO,
                                            &s_task, BINDU_CORE_NET);
    if (ok != pdPASS) {
        // Not fatal either: SOS and fall alerts must not depend on the screen.
        ESP_LOGE(TAG, "display task not created - display off");
        oled_power_off();
        return ESP_OK;
    }
    s_ok = true;
    ESP_LOGI(TAG, "display ready (I2C 0x%02X, untested on hardware)", CONFIG_BINDU_DISPLAY_I2C_ADDR);
    return ESP_OK;
}

bool display_available(void)
{
    return s_ok;
}

void display_show_clock(void)
{
    taskENTER_CRITICAL(&s_lock);
    s_st.screen = SCR_CLOCK;   // also ends a countdown: callers use it when the alert is over
    taskEXIT_CRITICAL(&s_lock);
    kick();
}

void display_show_alert(display_alert_t kind, int value)
{
    taskENTER_CRITICAL(&s_lock);
    s_st.screen = SCR_ALERT;
    s_st.alert = kind;
    s_st.alert_value = value;
    if (kind == DISPLAY_ALERT_CANCELLED) {
        s_st.cancelled_at_us = esp_timer_get_time();
    }
    taskEXIT_CRITICAL(&s_lock);
    kick();
}

void display_show_vitals(void)
{
    taskENTER_CRITICAL(&s_lock);
    if (!countdown_locked()) {
        s_st.screen = SCR_VITALS;
    }
    taskEXIT_CRITICAL(&s_lock);
    kick();
}

void display_show_call(display_call_t state)
{
    taskENTER_CRITICAL(&s_lock);
    if (state == DISPLAY_CALL_NONE) {
        if (s_st.screen == SCR_CALL) {
            s_st.screen = s_st.before_call;
        }
    } else if (!countdown_locked()) {
        if (s_st.screen != SCR_CALL) {
            s_st.before_call = s_st.screen;
        }
        if (state == DISPLAY_CALL_ACTIVE && s_st.call != DISPLAY_CALL_ACTIVE) {
            s_st.call_start_us = esp_timer_get_time();
        }
        s_st.screen = SCR_CALL;
    }
    s_st.call = state;
    taskEXIT_CRITICAL(&s_lock);
    kick();
}

void display_sleep(bool sleep)
{
    taskENTER_CRITICAL(&s_lock);
    s_st.sleep_req = sleep ? 1 : 0;
    taskEXIT_CRITICAL(&s_lock);
    kick();
}

void display_set_contrast(uint8_t contrast)
{
    taskENTER_CRITICAL(&s_lock);
    s_st.contrast_req = contrast;
    taskEXIT_CRITICAL(&s_lock);
    kick();
}

#else  // !CONFIG_BINDU_DISPLAY_ENABLE: no-op API

esp_err_t display_init(void)
{
    ESP_LOGD(TAG, "display disabled in menuconfig");
    return ESP_OK;
}
bool display_available(void) { return false; }
void display_show_clock(void) {}
void display_show_alert(display_alert_t kind, int value) { (void)kind; (void)value; }
void display_show_vitals(void) {}
void display_show_call(display_call_t state) { (void)state; }
void display_sleep(bool sleep) { (void)sleep; }
void display_set_contrast(uint8_t contrast) { (void)contrast; }

#endif
