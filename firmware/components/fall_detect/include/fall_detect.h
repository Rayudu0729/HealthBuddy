#pragma once

// Fall and stand-up detection from the MPU6050 at 100 Hz.
// The fall task is the only MPU reader; other modules (obstacle gesture) get the
// latest sample through fall_detect_get_sample().
// Owner: Member 2.

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

typedef struct {
    float ax, ay, az;   // g
    float gx, gy, gz;   // deg/s
    int64_t t_us;       // esp_timer time of the sample
} motion_sample_t;

esp_err_t fall_detect_init(void);

// Latest MPU sample. false when the MPU is absent or the sample is older than 300 ms.
bool fall_detect_get_sample(motion_sample_t *out);
