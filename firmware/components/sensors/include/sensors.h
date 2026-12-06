#pragma once

// Sensor start-up: starts the NEO-6M GPS reader when enabled (see gps.h).
// Vitals are in components/vitals.

#include "esp_err.h"

esp_err_t sensors_init(void);
