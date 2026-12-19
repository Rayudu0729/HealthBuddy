#pragma once

// Shared ADC1 oneshot unit. ESP-IDF allows one oneshot handle per unit, and the battery
// monitor and the HW-827 pulse sensor both sit on ADC1, so they share it through here.
// Reads are serialised with a mutex.

#include "esp_err.h"
#include "esp_adc/adc_oneshot.h"

// Maps gpio to its ADC1 channel and configures it (12-bit default width).
// ESP_ERR_INVALID_ARG if gpio is not an ADC1 pin (GPIO1..10).
esp_err_t adc1_add_channel(int gpio, adc_atten_t atten, adc_channel_t *chan);

// One raw conversion on a channel added above.
esp_err_t adc1_read(adc_channel_t chan, int *raw);
