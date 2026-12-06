// Battery monitor and mode switching: DAY / NIGHT / SAFETY.
// ALERT is set by the alerts module and cleared here once things are calm.
// Battery: LiPo voltage through a divider on an ADC1 pin (oneshot + calibration),
// averaged, mapped to % with a coarse curve and smoothed.

#include <stdbool.h>
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "binduos.h"
#include "power.h"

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

// TODO (Member 2): use RTC time (synced over Wi-Fi) to decide sleeping hours.
static bool is_night(void)
{
    return false;
}

int power_get_battery_pct(void)
{
    return s_battery_pct;
}

static void power_task(void *arg)
{
    bool low = false;   // LOW_BATTERY armed state: true after reporting, cleared above REARM

    battery_init();
    for (;;) {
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
        vTaskDelay(pdMS_TO_TICKS(PERIOD_MS));
    }
}

esp_err_t power_init(void)
{
    // TODO (Member 2): esp_pm_configure() with light sleep, and the MPU6050
    // motion interrupt as a wake source for NIGHT mode.
    BaseType_t ok = xTaskCreatePinnedToCore(power_task, "power", 4096, NULL,
                                            BINDU_PRIO_POWER, NULL, BINDU_CORE_NET);
    return ok == pdPASS ? ESP_OK : ESP_ERR_NO_MEM;
}
