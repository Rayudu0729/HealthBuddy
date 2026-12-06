// Platform glue for the ST VL53L1X ULD: 16-bit register access over the shared i2c_bus
// device (100 kHz). Adapted from diagnostics/tof-check/main/main.c.

#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/i2c_master.h"
#include "esp_log.h"
#include "vl53l1_platform.h"
#include "vl53l1x_glue.h"

static i2c_master_dev_handle_t s_dev;
static esp_err_t s_last_err = ESP_OK;

void vl53l1x_glue_set_device(i2c_master_dev_handle_t dev)
{
    s_dev = dev;
    s_last_err = ESP_OK;
}

esp_err_t vl53l1x_glue_last_error(void)
{
    return s_last_err;
}

static int8_t io(esp_err_t err)
{
    if (err == ESP_OK) {
        return 0;
    }
    s_last_err = err;
    return -1;
}

int8_t VL53L1_WriteMulti(uint16_t dev, uint16_t index, uint8_t *data, uint32_t count)
{
    (void)dev;
    if (!s_dev || !data || count == 0 || count > 256) {
        return io(ESP_ERR_INVALID_ARG);
    }
    uint8_t tx[258];
    tx[0] = index >> 8;
    tx[1] = index & 0xff;
    memcpy(tx + 2, data, count);
    return io(i2c_master_transmit(s_dev, tx, count + 2, 200));
}

int8_t VL53L1_ReadMulti(uint16_t dev, uint16_t index, uint8_t *data, uint32_t count)
{
    (void)dev;
    if (!s_dev || !data || count == 0 || count > 256) {
        return io(ESP_ERR_INVALID_ARG);
    }
    uint8_t reg[2] = { index >> 8, index & 0xff };
    memset(data, 0, count);
    return io(i2c_master_transmit_receive(s_dev, reg, 2, data, count, 200));
}

int8_t VL53L1_WrByte(uint16_t dev, uint16_t reg, uint8_t data)
{
    return VL53L1_WriteMulti(dev, reg, &data, 1);
}

int8_t VL53L1_WrWord(uint16_t dev, uint16_t reg, uint16_t data)
{
    uint8_t b[2] = { data >> 8, data & 0xff };
    return VL53L1_WriteMulti(dev, reg, b, 2);
}

int8_t VL53L1_WrDWord(uint16_t dev, uint16_t reg, uint32_t data)
{
    uint8_t b[4] = { data >> 24, data >> 16, data >> 8, data };
    return VL53L1_WriteMulti(dev, reg, b, 4);
}

int8_t VL53L1_RdByte(uint16_t dev, uint16_t reg, uint8_t *data)
{
    return VL53L1_ReadMulti(dev, reg, data, 1);
}

int8_t VL53L1_RdWord(uint16_t dev, uint16_t reg, uint16_t *data)
{
    if (!data) {
        return -1;
    }
    uint8_t b[2] = { 0 };
    int8_t st = VL53L1_ReadMulti(dev, reg, b, 2);
    *data = ((uint16_t)b[0] << 8) | b[1];
    return st;
}

int8_t VL53L1_RdDWord(uint16_t dev, uint16_t reg, uint32_t *data)
{
    if (!data) {
        return -1;
    }
    uint8_t b[4] = { 0 };
    int8_t st = VL53L1_ReadMulti(dev, reg, b, 4);
    *data = ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3];
    return st;
}

int8_t VL53L1_WaitMs(uint16_t dev, int32_t ms)
{
    (void)dev;
    if (ms < 0) {
        return -1;
    }
    if (ms) {
        TickType_t t = pdMS_TO_TICKS(ms);
        vTaskDelay(t ? t : 1);
    }
    return 0;
}
