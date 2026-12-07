#pragma once

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

// MPU-6050 at 0x68, accelerometer +/-8 g, gyro +/-500 dps, ~44 Hz DLPF, 100 Hz sample rate.
esp_err_t mpu6050_init(void);
esp_err_t mpu6050_read_accel_g(float *x, float *y, float *z);
// Accel (g) and gyro (deg/s) in one burst read.
// Motion-detect interrupt on INT (active high, latched) for NIGHT-mode wake.
// thr_mg is rounded to the 32 mg register step. Threshold behaviour is untested on hardware.
esp_err_t mpu6050_motion_wake(bool on, int thr_mg, int dur_ms);
// Reads INT_STATUS, which releases the latched INT line.
esp_err_t mpu6050_motion_wake_clear(uint8_t *status);
esp_err_t mpu6050_read_motion(float a[3], float g[3]);
