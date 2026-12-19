#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "i2c_bus.h"
#include "max30102.h"

static const char *TAG = "max30102";

#define MAX_ADDR        0x57
#define REG_INT_EN1     0x02
#define REG_INT_EN2     0x03
#define REG_FIFO_WR     0x04
#define REG_FIFO_OVF    0x05
#define REG_FIFO_RD     0x06
#define REG_FIFO_DATA   0x07
#define REG_FIFO_CFG    0x08
#define REG_MODE        0x09
#define REG_SPO2_CFG    0x0A
#define REG_LED1_PA     0x0C   // red
#define REG_LED2_PA     0x0D   // IR
#define REG_PART_ID     0xFF

#define PART_ID         0x15
#define MODE_SHDN       0x80
#define MODE_RESET      0x40
#define MODE_SPO2       0x03
// Sample rate 400 Hz averaged x4 = 100 Hz out; 411 us pulse = 18-bit ADC.
#define FIFO_CFG_VAL    ((2 << 5) | (1 << 4) | 0x0F)   // avg x4, rollover on
#define SPO2_CFG_VAL    ((2 << 5) | (3 << 2) | 3)       // 8192 nA range, 400 sps, 411 us
#define LED_PA          0x3F                            // ~12.6 mA

static i2c_master_dev_handle_t s_dev;

esp_err_t max30102_init(void)
{
    esp_err_t err = i2c_bus_probe(MAX_ADDR);
    if (err != ESP_OK) {
        return ESP_ERR_NOT_FOUND;
    }
    if (s_dev == NULL && (err = i2c_bus_add_device(MAX_ADDR, &s_dev)) != ESP_OK) {
        return err;
    }
    uint8_t id = 0;
    err = i2c_bus_read_regs(s_dev, REG_PART_ID, &id, 1);
    if (err != ESP_OK) {
        return err;
    }
    if (id != PART_ID) {
        ESP_LOGW(TAG, "unexpected part id 0x%02X (expected 0x%02X) - continuing", id, PART_ID);
    }
    return max30102_shutdown();
}

esp_err_t max30102_start(void)
{
    esp_err_t err = i2c_bus_write_reg(s_dev, REG_MODE, MODE_RESET);
    if (err != ESP_OK) {
        return err;
    }
    vTaskDelay(pdMS_TO_TICKS(10));
    if ((err = i2c_bus_write_reg(s_dev, REG_INT_EN1, 0)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_INT_EN2, 0)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_FIFO_CFG, FIFO_CFG_VAL)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_SPO2_CFG, SPO2_CFG_VAL)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_LED1_PA, LED_PA)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_LED2_PA, LED_PA)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_FIFO_WR, 0)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_FIFO_OVF, 0)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_FIFO_RD, 0)) != ESP_OK ||
        (err = i2c_bus_write_reg(s_dev, REG_MODE, MODE_SPO2)) != ESP_OK) {
        return err;
    }
    return ESP_OK;
}

esp_err_t max30102_shutdown(void)
{
    return i2c_bus_write_reg(s_dev, REG_MODE, MODE_SHDN);
}

esp_err_t max30102_read(max30102_sample_t *out, int max, int *n_read)
{
    *n_read = 0;
    uint8_t ptr[3];   // write ptr, overflow counter, read ptr
    esp_err_t err = i2c_bus_read_regs(s_dev, REG_FIFO_WR, ptr, sizeof(ptr));
    if (err != ESP_OK) {
        return err;
    }
    int avail = (ptr[0] - ptr[2]) & 0x1F;
    if (avail == 0 && ptr[1] != 0) {
        avail = 32;   // FIFO overran and wrapped onto the read pointer
    }
    while (avail > 0 && *n_read < max) {
        int chunk = avail < 5 ? avail : 5;
        if (chunk > max - *n_read) {
            chunk = max - *n_read;
        }
        uint8_t raw[30];
        err = i2c_bus_read_regs(s_dev, REG_FIFO_DATA, raw, chunk * 6);
        if (err != ESP_OK) {
            return err;
        }
        for (int i = 0; i < chunk; i++) {
            const uint8_t *r = &raw[i * 6];
            out[*n_read].red = (((uint32_t)r[0] << 16) | (r[1] << 8) | r[2]) & 0x3FFFF;
            out[*n_read].ir = (((uint32_t)r[3] << 16) | (r[4] << 8) | r[5]) & 0x3FFFF;
            (*n_read)++;
        }
        avail -= chunk;
    }
    return ESP_OK;
}
