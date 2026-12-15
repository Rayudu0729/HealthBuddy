// Analog call-audio bridge (LTE builds with BINDU_CALL_BRIDGE). UNTESTED on hardware.
//
// The A7672S has no PCM/I2S interface, only an analog MIC input and SPK output. During a modem
// call the watch carries the audio between those and its own I2S mic/amp:
//   caregiver -> modem SPK+ -> 1 uF + 100k/100k bias -> BINDU_PIN_CALL_ADC (ADC1, 16 kHz DMA)
//               -> DC removed, gain -> MAX98357A (call_pop_frame)
//   wearer    -> INMP441 -> gain -> sigma-delta on BINDU_PIN_CALL_DAC (16 kHz from a gptimer)
//               -> RC low-pass + attenuator + 1 uF -> modem MIC+ (call_send_audio)
// While a call runs ADC1 is in continuous mode, so the battery one-shot read fails (skipped).

#include <string.h>
#include "driver/gptimer.h"
#include "driver/sdm.h"
#include "esp_adc/adc_continuous.h"
#include "esp_log.h"
#include "soc/soc_caps.h"
#include "audio.h"
#include "bindu_pins.h"
#include "voice_internal.h"

static const char *TAG = "call_bridge";

#define FRAME        AUDIO_FRAME_SAMPLES
#define RESULT_BYTES SOC_ADC_DIGI_RESULT_BYTES
#define TX_RING      2048                    // int8 samples, power of two (128 ms)
#define TIMER_HZ     16000000                // 1000 counts per 16 kHz sample

static adc_continuous_handle_t s_adc;
static adc_channel_t s_chan;
static sdm_channel_handle_t s_sdm;
static gptimer_handle_t s_timer;
static bool s_ready, s_on;
static uint8_t s_raw[FRAME * RESULT_BYTES];
static int32_t s_dc;                         // ADC DC level << 8

static int8_t s_tx[TX_RING];
static volatile uint32_t s_tx_w, s_tx_r;     // single producer (voice task), single consumer (ISR)

static bool on_tick(gptimer_handle_t timer, const gptimer_alarm_event_data_t *ev, void *ctx)
{
    int8_t v = 0;
    uint32_t r = s_tx_r;
    if (r != s_tx_w) {
        v = s_tx[r & (TX_RING - 1)];
        s_tx_r = r + 1;
    }
    sdm_channel_set_pulse_density(s_sdm, v);
    return false;
}

esp_err_t bridge_init(void)
{
    adc_unit_t unit;
    esp_err_t err = adc_continuous_io_to_channel(BINDU_PIN_CALL_ADC, &unit, &s_chan);
    if (err != ESP_OK || unit != ADC_UNIT_1) {
        ESP_LOGE(TAG, "GPIO%d is not an ADC1 pin", BINDU_PIN_CALL_ADC);
        return ESP_ERR_INVALID_ARG;
    }
    adc_continuous_handle_cfg_t hcfg = {
        .max_store_buf_size = sizeof(s_raw) * 4,
        .conv_frame_size = sizeof(s_raw),
        .flags.flush_pool = 1,               // full: drop old audio, keep latency bounded
    };
    err = adc_continuous_new_handle(&hcfg, &s_adc);
    if (err != ESP_OK) {
        return err;
    }
    adc_digi_pattern_config_t pat = {
        .atten = ADC_ATTEN_DB_12,
        .channel = s_chan,
        .unit = ADC_UNIT_1,
        .bit_width = SOC_ADC_DIGI_MAX_BITWIDTH,
    };
    adc_continuous_config_t ccfg = {
        .pattern_num = 1,
        .adc_pattern = &pat,
        .sample_freq_hz = AUDIO_SAMPLE_RATE,
        .conv_mode = ADC_CONV_SINGLE_UNIT_1,
        .format = ADC_DIGI_OUTPUT_FORMAT_TYPE2,
    };
    err = adc_continuous_config(s_adc, &ccfg);
    if (err != ESP_OK) {
        return err;
    }

    sdm_config_t scfg = {
        .gpio_num = BINDU_PIN_CALL_DAC,
        .sample_rate_hz = 1000000,           // modulator clock; the RC filter removes it
        .clk_src = SDM_CLK_SRC_DEFAULT,
    };
    err = sdm_new_channel(&scfg, &s_sdm);
    if (err == ESP_OK) {
        err = sdm_channel_enable(s_sdm);     // density 0 = mid level, silent after the DC block
    }
    if (err != ESP_OK) {
        return err;
    }

    gptimer_config_t tcfg = {
        .clk_src = GPTIMER_CLK_SRC_DEFAULT,
        .direction = GPTIMER_COUNT_UP,
        .resolution_hz = TIMER_HZ,
    };
    err = gptimer_new_timer(&tcfg, &s_timer);
    if (err != ESP_OK) {
        return err;
    }
    gptimer_event_callbacks_t cbs = { .on_alarm = on_tick };
    gptimer_alarm_config_t alarm = {
        .alarm_count = TIMER_HZ / AUDIO_SAMPLE_RATE,
        .reload_count = 0,
        .flags.auto_reload_on_alarm = true,
    };
    err = gptimer_register_event_callbacks(s_timer, &cbs, NULL);
    if (err == ESP_OK) {
        err = gptimer_set_alarm_action(s_timer, &alarm);
    }
    if (err == ESP_OK) {
        err = gptimer_enable(s_timer);
    }
    if (err == ESP_OK) {
        s_ready = true;
        ESP_LOGI(TAG, "modem audio: SPK -> GPIO%d (ADC), GPIO%d (sigma-delta) -> MIC",
                 BINDU_PIN_CALL_ADC, BINDU_PIN_CALL_DAC);
    }
    return err;
}

void bridge_start(void)
{
    if (!s_ready || s_on) {
        return;
    }
    s_tx_r = s_tx_w = 0;
    s_dc = 2048 << 8;                        // mid scale until the filter settles
    esp_err_t err = adc_continuous_start(s_adc);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "ADC start failed: %s", esp_err_to_name(err));
        return;
    }
    gptimer_set_raw_count(s_timer, 0);
    gptimer_start(s_timer);
    s_on = true;
    ESP_LOGI(TAG, "bridge on");
}

void bridge_stop(void)
{
    if (!s_on) {
        return;
    }
    gptimer_stop(s_timer);
    adc_continuous_stop(s_adc);
    sdm_channel_set_pulse_density(s_sdm, 0);
    s_on = false;
    ESP_LOGI(TAG, "bridge off");
}

bool bridge_rx_frame(int16_t *out)
{
    uint32_t got = 0;
    if (!s_on || adc_continuous_read(s_adc, s_raw, sizeof(s_raw), &got, 0) != ESP_OK) {
        return false;
    }
    size_t n = got / RESULT_BYTES;
    if (n == 0) {
        return false;
    }
    int16_t last = 0;
    for (size_t i = 0; i < FRAME; i++) {
        if (i < n) {
            const adc_digi_output_data_t *d = (const adc_digi_output_data_t *)&s_raw[i * RESULT_BYTES];
            int32_t x = (int32_t)d->type2.data << 8;
            s_dc += (x - s_dc) >> 10;        // ~40 ms DC tracker (bias drift, modem offset)
            int32_t v = ((x - s_dc) >> 4) * CONFIG_BINDU_CALL_BRIDGE_RX_GAIN_PCT / 100;
            last = (int16_t)(v > 32767 ? 32767 : v < -32768 ? -32768 : v);
        }
        out[i] = last;                       // short read: hold the last sample
    }
    return true;
}

void bridge_tx_frame(const int16_t *pcm, size_t samples)
{
    if (!s_on) {
        return;
    }
    for (size_t i = 0; i < samples; i++) {
        uint32_t w = s_tx_w;
        if (w - s_tx_r >= TX_RING) {
            return;                          // timer stalled: drop instead of adding delay
        }
        int32_t v = ((int32_t)pcm[i] * CONFIG_BINDU_CALL_BRIDGE_TX_GAIN_PCT / 100) >> 8;
        s_tx[w & (TX_RING - 1)] = (int8_t)(v > 127 ? 127 : v < -128 ? -128 : v);
        s_tx_w = w + 1;
    }
}
