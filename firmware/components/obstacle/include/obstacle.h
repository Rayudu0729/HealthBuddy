#pragma once

// Obstacle warning: VL53L1X time-of-flight ranging on the shared I2C bus, switched
// on/off by a wrist gesture or short SOS press, with haptics from the DRV2605L.
// Disabled by CONFIG_BINDU_OBST_ENABLE=n; absent sensor = logged and skipped.

#include <stdbool.h>
#include "esp_err.h"

esp_err_t obstacle_init(void);
void obstacle_request_toggle(void);

// true while the warning is switched on.
bool obstacle_is_active(void);
