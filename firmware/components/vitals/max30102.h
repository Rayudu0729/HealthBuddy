#pragma once

// MAX30102 pulse oximeter driver (I2C 0x57, shared bus).

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

#define MAX30102_SAMPLE_RATE_HZ 100

typedef struct {
    uint32_t red;
    uint32_t ir;
} max30102_sample_t;

esp_err_t max30102_init(void);       // probe + part id; ESP_ERR_NOT_FOUND if absent
esp_err_t max30102_start(void);      // configure, clear FIFO, LEDs on
esp_err_t max30102_shutdown(void);   // LEDs off, low-power
// Reads up to max queued samples; *n_read gets the count.
esp_err_t max30102_read(max30102_sample_t *out, int max, int *n_read);
