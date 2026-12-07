#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "i2c_bus.h"
#include "mpu6050.h"

static const char *TAG = "mpu6050";

#define MPU_ADDR          0x68
#define REG_SMPLRT_DIV    0x19
#define REG_CONFIG        0x1A
#define REG_GYRO_CONFIG   0x1B
#define REG_ACCEL_CONFIG  0x1C
#define REG_MOT_THR       0x1F
#define REG_MOT_DUR       0x20
#define REG_INT_PIN_CFG   0x37
#define REG_INT_ENABLE    0x38
#define REG_INT_STATUS    0x3A
#define REG_ACCEL_XOUT_H  0x3B
#define REG_PWR_MGMT_1    0x6B
#define REG_WHO_AM_I      0x75

#define ACCEL_LSB_PER_G   4096.0f   // +/-8 g
#define GYRO_LSB_PER_DPS  65.5f     // +/-500 dps

static i2c_master_dev_handle_t s_dev;

esp_err_t mpu6050_init(void)
{
    esp_err_t err = i2c_bus_probe(MPU_ADDR);
    if (err != ESP_OK) {
        return err;
    }
    err = i2c_bus_add_device(MPU_ADDR, &s_dev);
    if (err != ESP_OK) {
        return err;
    }

    uint8_t who = 0;
    err = i2c_bus_read_regs(s_dev, REG_WHO_AM_I, &who, 1);
    if (err != ESP_OK) {
        return err;
    }
    if (who == 0x68 || who == 0x70 || who == 0x72 || who == 0x74) {
        ESP_LOGI(TAG, "WHO_AM_I = 0x%02X (MPU-6050 or compatible)", who);
    } else {
        ESP_LOGW(TAG, "unexpected WHO_AM_I 0x%02X - continuing anyway", who);
    }

    err = i2c_bus_write_reg(s_dev, REG_PWR_MGMT_1, 0x00);       // wake from sleep
    if (err != ESP_OK) {
        return err;
    }
    vTaskDelay(pdMS_TO_TICKS(10));
    if ((err = i2c_bus_write_reg(s_dev, REG_SMPLRT_DIV, 9)) != ESP_OK ||        // 1 kHz/(1+9) = 100 Hz
        (err = i2c_bus_write_reg(s_dev, REG_CONFIG, 0x03)) != ESP_OK ||         // DLPF ~44 Hz
        (err = i2c_bus_write_reg(s_dev, REG_GYRO_CONFIG, 0x08)) != ESP_OK ||    // +/-500 dps
        (err = i2c_bus_write_reg(s_dev, REG_ACCEL_CONFIG, 0x10)) != ESP_OK) {   // +/-8 g
        return err;
    }
    ESP_LOGI(TAG, "ready: accel +/-8 g, gyro +/-500 dps, DLPF 44 Hz");
    return ESP_OK;
}

esp_err_t mpu6050_read_motion(float a[3], float g[3])
{
    uint8_t raw[14];   // ACCEL(6) TEMP(2) GYRO(6)
    esp_err_t err = i2c_bus_read_regs(s_dev, REG_ACCEL_XOUT_H, raw, sizeof(raw));
    if (err != ESP_OK) {
        return err;
    }
    for (int i = 0; i < 3; i++) {
        a[i] = (int16_t)((raw[2 * i] << 8) | raw[2 * i + 1]) / ACCEL_LSB_PER_G;
        g[i] = (int16_t)((raw[8 + 2 * i] << 8) | raw[9 + 2 * i]) / GYRO_LSB_PER_DPS;
    }
    return ESP_OK;
}

esp_err_t mpu6050_read_accel_g(float *x, float *y, float *z)
{
    uint8_t raw[6];
    esp_err_t err = i2c_bus_read_regs(s_dev, REG_ACCEL_XOUT_H, raw, sizeof(raw));
    if (err != ESP_OK) {
        return err;
    }
    *x = (int16_t)((raw[0] << 8) | raw[1]) / ACCEL_LSB_PER_G;
    *y = (int16_t)((raw[2] << 8) | raw[3]) / ACCEL_LSB_PER_G;
    *z = (int16_t)((raw[4] << 8) | raw[5]) / ACCEL_LSB_PER_G;
    return ESP_OK;
}

// Note: the sample path (ACCEL_CONFIG) is left untouched so fall detection data is unchanged;
// whether motion detect fires without the MPU high-pass filter is untested on hardware.
esp_err_t mpu6050_motion_wake(bool on, int thr_mg, int dur_ms)
{
    if (s_dev == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    esp_err_t err;
    if (on) {
        int thr = thr_mg / 32, dur = dur_ms;
        if (thr < 1) thr = 1;
        if (thr > 255) thr = 255;
        if (dur < 1) dur = 1;
        if (dur > 255) dur = 255;
        if ((err = i2c_bus_write_reg(s_dev, REG_MOT_THR, (uint8_t)thr)) != ESP_OK ||
            (err = i2c_bus_write_reg(s_dev, REG_MOT_DUR, (uint8_t)dur)) != ESP_OK ||
            (err = i2c_bus_write_reg(s_dev, REG_INT_PIN_CFG, 0x20)) != ESP_OK) {   // active high, push-pull, latched
            return err;
        }
        return i2c_bus_write_reg(s_dev, REG_INT_ENABLE, 0x40);                     // bit6 = motion
    }
    err = i2c_bus_write_reg(s_dev, REG_INT_ENABLE, 0x00);
    uint8_t st;
    mpu6050_motion_wake_clear(&st);
    return err;
}

esp_err_t mpu6050_motion_wake_clear(uint8_t *status)
{
    if (s_dev == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    return i2c_bus_read_regs(s_dev, REG_INT_STATUS, status, 1);
}
