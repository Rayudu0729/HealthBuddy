#pragma once

#include "esp_err.h"

// MPU-6050 at 0x68, accelerometer +/-8 g, gyro +/-500 dps, ~44 Hz DLPF, 100 Hz sample rate.
esp_err_t mpu6050_init(void);
esp_err_t mpu6050_read_accel_g(float *x, float *y, float *z);
// Accel (g) and gyro (deg/s) in one burst read.
esp_err_t mpu6050_read_motion(float a[3], float g[3]);
