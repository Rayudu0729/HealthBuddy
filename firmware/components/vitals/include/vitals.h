#pragma once

// Heart rate + SpO2 spot measurements from a MAX30102 on the shared I2C bus.
// A ~20 s measurement runs every CONFIG_BINDU_VITALS_INTERVAL_S and on demand;
// a good result is uploaded as a VITALS event and kept as the latest reading.
// SpO2 is uncalibrated (demo only, not a medical device).

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// Never fails because the sensor is absent: the task just logs and ends.
esp_err_t vitals_init(void);

// Non-blocking: asks the vitals task to start a measurement now (e.g. from voice).
// ESP_ERR_INVALID_STATE when vitals are disabled / the sensor is absent / SAFETY mode.
esp_err_t vitals_measure_now(void);

// Latest good reading. Returns false if there is none yet.
bool vitals_get_latest(int *hr, int *spo2, int64_t *age_s);
