#pragma once

// Heart-rate spot measurements from an HW-827 analog pulse sensor on an ADC1 pin.
// A ~20 s measurement runs every CONFIG_BINDU_VITALS_INTERVAL_S and on demand;
// a good result is uploaded as a VITALS event and kept as the latest reading.
// Uncalibrated (demo only, not a medical device). No SpO2.

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// Never fails because the sensor is absent: the task just logs and ends.
esp_err_t vitals_init(void);

// Non-blocking: asks the vitals task to start a measurement now (e.g. from voice).
// ESP_ERR_INVALID_STATE when vitals are disabled / the pin is unset / SAFETY mode.
esp_err_t vitals_measure_now(void);

// Latest good heart rate. Returns false if there is none yet.
bool vitals_get_latest(int *hr, int64_t *age_s);
