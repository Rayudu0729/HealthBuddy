#include "adc1.h"

#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

static adc_oneshot_unit_handle_t s_unit;
static SemaphoreHandle_t s_lock;
static portMUX_TYPE s_init_mux = portMUX_INITIALIZER_UNLOCKED;

static esp_err_t ensure_unit(void)
{
    if (s_lock == NULL) {
        SemaphoreHandle_t m = xSemaphoreCreateMutex();
        if (m == NULL) {
            return ESP_ERR_NO_MEM;
        }
        portENTER_CRITICAL(&s_init_mux);
        if (s_lock == NULL) {
            s_lock = m;
            m = NULL;
        }
        portEXIT_CRITICAL(&s_init_mux);
        if (m != NULL) {
            vSemaphoreDelete(m);   // another task won the race
        }
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    esp_err_t err = ESP_OK;
    if (s_unit == NULL) {
        adc_oneshot_unit_init_cfg_t ucfg = { .unit_id = ADC_UNIT_1 };
        err = adc_oneshot_new_unit(&ucfg, &s_unit);
    }
    xSemaphoreGive(s_lock);
    return err;
}

esp_err_t adc1_add_channel(int gpio, adc_atten_t atten, adc_channel_t *chan)
{
    adc_unit_t unit;
    if (adc_oneshot_io_to_channel(gpio, &unit, chan) != ESP_OK || unit != ADC_UNIT_1) {
        return ESP_ERR_INVALID_ARG;
    }
    esp_err_t err = ensure_unit();
    if (err != ESP_OK) {
        return err;
    }
    adc_oneshot_chan_cfg_t ccfg = { .atten = atten, .bitwidth = ADC_BITWIDTH_DEFAULT };
    xSemaphoreTake(s_lock, portMAX_DELAY);
    err = adc_oneshot_config_channel(s_unit, *chan, &ccfg);
    xSemaphoreGive(s_lock);
    return err;
}

esp_err_t adc1_read(adc_channel_t chan, int *raw)
{
    if (s_unit == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    esp_err_t err = adc_oneshot_read(s_unit, chan, raw);
    xSemaphoreGive(s_lock);
    return err;
}
