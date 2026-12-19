// Battery monitor and mode switching: DAY / NIGHT / SAFETY.
// ALERT is set by the alerts module and cleared here once things are calm.
// Battery: LiPo voltage through a divider on an ADC1 pin (oneshot + calibration),
// averaged, mapped to % with a coarse curve and smoothed.

#include <stdbool.h>
#include <stdlib.h>
#include <time.h>
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "binduos.h"
#include "power.h"

#ifdef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
#include "esp_pm.h"
#include "esp_sleep.h"
#include "esp_wifi.h"
#include "driver/gpio.h"
#include "bindu_pins.h"
#include "mpu6050.h"
#endif

#ifdef CONFIG_BINDU_BATTERY_ENABLE
#include "esp_adc/adc_oneshot.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
#include "bindu_pins.h"
#endif

static const char *TAG = "power";

#define LOW_BATTERY_PCT   15    // below this: SAFETY mode + LOW_BATTERY event
#define REARM_BATTERY_PCT 20    // above this: re-arm
#define PERIOD_MS         60000
#define MIN_VALID_MV      2500  // below this the pin is unwired / not a LiPo

static volatile int s_battery_pct = -1;   // -1 = unknown / not wired

#ifdef CONFIG_BINDU_BATTERY_ENABLE

static adc_oneshot_unit_handle_t s_adc;
static adc_cali_handle_t s_cali;
static adc_channel_t s_chan;
static float s_smooth_mv;
static bool s_adc_ok;

typedef struct { int mv; int pct; } curve_t;
// Typical 1S LiPo, resting. Charging voltage reads high; expect +10..20 % while plugged in.
static const curve_t CURVE[] = {
    { 3300, 0 }, { 3500, 5 }, { 3600, 15 }, { 3700, 35 }, { 3750, 50 },
    { 3800, 60 }, { 3900, 75 }, { 4000, 87 }, { 4100, 95 }, { 4200, 100 },
};

static int mv_to_pct(float mv)
{
    const int n = sizeof(CURVE) / sizeof(CURVE[0]);
    if (mv <= CURVE[0].mv) return 0;
    if (mv >= CURVE[n - 1].mv) return 100;
    for (int i = 1; i < n; i++) {
        if (mv <= CURVE[i].mv) {
            float t = (mv - CURVE[i - 1].mv) / (float)(CURVE[i].mv - CURVE[i - 1].mv);
            return (int)(CURVE[i - 1].pct + t * (CURVE[i].pct - CURVE[i - 1].pct) + 0.5f);
        }
    }
    return 100;
}

static void battery_init(void)
{
    adc_unit_t unit;
    esp_err_t err = adc_oneshot_io_to_channel(BINDU_PIN_BATTERY_ADC, &unit, &s_chan);
    if (err != ESP_OK || unit != ADC_UNIT_1) {
        ESP_LOGE(TAG, "GPIO%d is not an ADC1 pin - battery monitor off", BINDU_PIN_BATTERY_ADC);
        return;
    }
    adc_oneshot_unit_init_cfg_t ucfg = { .unit_id = ADC_UNIT_1 };
    adc_oneshot_chan_cfg_t ccfg = { .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT };
    if (adc_oneshot_new_unit(&ucfg, &s_adc) != ESP_OK ||
        adc_oneshot_config_channel(s_adc, s_chan, &ccfg) != ESP_OK) {
        ESP_LOGE(TAG, "ADC init failed - battery monitor off");
        return;
    }
    adc_cali_curve_fitting_config_t cal = {
        .unit_id = ADC_UNIT_1, .chan = s_chan, .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT,
    };
    if (adc_cali_create_scheme_curve_fitting(&cal, &s_cali) != ESP_OK) {
        ESP_LOGW(TAG, "ADC calibration unavailable - readings are approximate");
        s_cali = NULL;
    }
    s_adc_ok = true;
}

// Battery voltage in mV, or -1 on failure.
static int read_battery_mv(void)
{
    if (!s_adc_ok) return -1;
    int sum = 0, n = 0;
    for (int i = 0; i < 16; i++) {
        int raw = 0;
        if (adc_oneshot_read(s_adc, s_chan, &raw) == ESP_OK) {
            sum += raw;
            n++;
        }
    }
    if (n == 0) return -1;
    int raw = sum / n, pin_mv = 0;
    if (s_cali) {
        if (adc_cali_raw_to_voltage(s_cali, raw, &pin_mv) != ESP_OK) return -1;
    } else {
        pin_mv = raw * 3100 / 4095;
    }
    return pin_mv * CONFIG_BINDU_BATTERY_DIVIDER_X1000 / 1000;
}

// Updates s_battery_pct; leaves it -1 when the pin looks unwired.
static void battery_update(void)
{
    int mv = read_battery_mv();
    if (mv < MIN_VALID_MV) {
        s_battery_pct = -1;
        s_smooth_mv = 0;
        return;
    }
    s_smooth_mv = (s_smooth_mv == 0) ? (float)mv : s_smooth_mv + 0.2f * (mv - s_smooth_mv);
    s_battery_pct = mv_to_pct(s_smooth_mv);
    ESP_LOGD(TAG, "battery %d mV (smoothed %.0f) = %d%%", mv, s_smooth_mv, s_battery_pct);
}

#else
static void battery_init(void) {}
static void battery_update(void) {}
#endif

#define VALID_EPOCH_S 1735689600   // 2025-01-01: anything earlier means the clock is not synced

// Night window from CONFIG_BINDU_NIGHT_START_HOUR..END_HOUR in local time (CONFIG_BINDU_TZ).
// The clock is set by SNTP (Wi-Fi transport) or the modem (LTE transport); until then it is DAY.
static bool is_night(void)
{
#ifdef CONFIG_BINDU_NIGHT_MODE_ENABLE
    static bool logged;
    time_t now = time(NULL);
    if (now < VALID_EPOCH_S) {
        return false;
    }
    struct tm tm;
    localtime_r(&now, &tm);
    if (!logged) {
        logged = true;
        ESP_LOGI(TAG, "clock synced: local %04d-%02d-%02d %02d:%02d (%s), night %02d:00-%02d:00",
                 tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min,
                 CONFIG_BINDU_TZ, CONFIG_BINDU_NIGHT_START_HOUR, CONFIG_BINDU_NIGHT_END_HOUR);
    }
    const int h = tm.tm_hour, start = CONFIG_BINDU_NIGHT_START_HOUR, end = CONFIG_BINDU_NIGHT_END_HOUR;
    if (start == end) {
        return false;
    }
    return start < end ? (h >= start && h < end) : (h >= start || h < end);   // wraps past midnight
#else
    return false;
#endif
}

#ifdef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
// All thresholds below are untested on hardware.
#define MOTION_THR_MG   200   // MPU6050 motion threshold
#define MOTION_DUR_MS   2

static esp_pm_lock_handle_t s_lock;       // ESP_PM_NO_LIGHT_SLEEP, counted
static TaskHandle_t s_task;
static bool s_motion_on;

void power_hold(void)
{
    if (s_lock) esp_pm_lock_acquire(s_lock);
}

void power_release(void)
{
    if (s_lock) esp_pm_lock_release(s_lock);
}

// MPU INT is level-high and latched until INT_STATUS is read: mask it in the ISR, clear it in the task.
static void IRAM_ATTR mpu_int_isr(void *arg)
{
    gpio_intr_disable(BINDU_PIN_MPU_INT);
    BaseType_t woken = pdFALSE;
    if (s_task) vTaskNotifyGiveFromISR(s_task, &woken);
    if (woken) portYIELD_FROM_ISR();
}

static void motion_wake_set(bool on)
{
    if (on == s_motion_on) return;
    if (mpu6050_motion_wake(on, MOTION_THR_MG, MOTION_DUR_MS) != ESP_OK) {
        ESP_LOGW(TAG, "MPU motion interrupt %s failed (MPU absent?)", on ? "enable" : "disable");
        return;
    }
    if (on) gpio_intr_enable(BINDU_PIN_MPU_INT); else gpio_intr_disable(BINDU_PIN_MPU_INT);
    s_motion_on = on;
    ESP_LOGI(TAG, "MPU motion wake %s", on ? "on" : "off");
}

static void sleep_init(void)
{
    esp_pm_config_t pm = {
        .max_freq_mhz = CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ,
        .min_freq_mhz = 40,                 // XTAL; untested on hardware
        .light_sleep_enable = true,
    };
    if (esp_pm_configure(&pm) != ESP_OK) {
        ESP_LOGE(TAG, "esp_pm_configure failed - light sleep off");
        return;
    }
    esp_pm_lock_create(ESP_PM_NO_LIGHT_SLEEP, 0, "bindu", &s_lock);

    // Wake sources: buttons (active low) and the MPU INT pin (active high).
    const int btn[] = { BINDU_PIN_SOS, BINDU_PIN_CANCEL, BINDU_PIN_CALL_BUTTON };
    for (size_t i = 0; i < sizeof(btn) / sizeof(btn[0]); i++) {
        gpio_wakeup_enable(btn[i], GPIO_INTR_LOW_LEVEL);
    }
    gpio_config_t io = {
        .pin_bit_mask = 1ULL << BINDU_PIN_MPU_INT,
        .mode = GPIO_MODE_INPUT,
        .pull_down_en = GPIO_PULLDOWN_ENABLE,
    };
    gpio_config(&io);
    gpio_wakeup_enable(BINDU_PIN_MPU_INT, GPIO_INTR_HIGH_LEVEL);
    esp_sleep_enable_gpio_wakeup();
    esp_err_t e = gpio_install_isr_service(0);
    if (e == ESP_OK || e == ESP_ERR_INVALID_STATE) {
        gpio_isr_handler_add(BINDU_PIN_MPU_INT, mpu_int_isr, NULL);
        gpio_intr_disable(BINDU_PIN_MPU_INT);
    }
    ESP_LOGI(TAG, "light sleep enabled (untested on hardware)");
}
#else
void power_hold(void) {}
void power_release(void) {}
#endif

int power_get_battery_pct(void)
{
    return s_battery_pct;
}

static void power_task(void *arg)
{
    bool low = false;   // LOW_BATTERY armed state: true after reporting, cleared above REARM

    battery_init();
#ifdef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
    bool alert_held = false;
#ifndef CONFIG_BINDU_UPLINK_LTE
    bool ps_done = false;   // Wi-Fi starts later (sync_init), so retry until it accepts
#endif
    int64_t next_battery_us = 0;
#endif
    for (;;) {
#ifdef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
        // Block light sleep while an alert is in progress; poll the mode every second.
        bool in_alert = bindu_get_mode() == BINDU_MODE_ALERT;
        if (in_alert && !alert_held) { power_hold(); alert_held = true; }
        if (!in_alert && alert_held) { power_release(); alert_held = false; }
#ifndef CONFIG_BINDU_UPLINK_LTE
        if (!ps_done) ps_done = esp_wifi_set_ps(WIFI_PS_MIN_MODEM) == ESP_OK;
#endif
        motion_wake_set(bindu_get_mode() == BINDU_MODE_NIGHT);
        if (s_motion_on) {
            uint8_t st;
            mpu6050_motion_wake_clear(&st);   // read INT_STATUS to release the latched line
            gpio_intr_enable(BINDU_PIN_MPU_INT);
        }
        if (esp_timer_get_time() < next_battery_us) {
            ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(1000));
            continue;
        }
        next_battery_us = esp_timer_get_time() + (int64_t)PERIOD_MS * 1000;
#endif
        battery_update();
        int pct = s_battery_pct;

        if (pct >= 0 && pct < LOW_BATTERY_PCT) {
            bindu_set_mode(BINDU_MODE_SAFETY);
            if (!low) {
                bindu_publish(BINDU_EVT_LOW_BATTERY, (float)pct);
                low = true;
            }
        } else if (pct < 0 || pct > REARM_BATTERY_PCT || !low) {
            // Unknown battery or healthy: normal modes. Hysteresis keeps SAFETY until > 20 %.
            low = low && pct >= 0 && pct <= REARM_BATTERY_PCT;
            if (!low && bindu_get_mode() != BINDU_MODE_ALERT) {
                bindu_set_mode(is_night() ? BINDU_MODE_NIGHT : BINDU_MODE_DAY);
            }
        }

        ESP_LOGD(TAG, "battery %d%%, mode %s", pct, bindu_mode_name(bindu_get_mode()));
#ifndef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
        vTaskDelay(pdMS_TO_TICKS(PERIOD_MS));
#endif
    }
}

esp_err_t power_init(void)
{
    setenv("TZ", CONFIG_BINDU_TZ, 1);   // event timestamps use gmtime, so this only affects is_night()
    tzset();
#ifdef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
    sleep_init();
#endif
    BaseType_t ok = xTaskCreatePinnedToCore(power_task, "power", 4096, NULL,
                                            BINDU_PRIO_POWER,
#ifdef CONFIG_BINDU_LIGHT_SLEEP_ENABLE
                                            &s_task,
#else
                                            NULL,
#endif
                                            BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
