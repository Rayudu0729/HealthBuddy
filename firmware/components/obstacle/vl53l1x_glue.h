#pragma once

#include "esp_err.h"
#include "driver/i2c_master.h"

void vl53l1x_glue_set_device(i2c_master_dev_handle_t dev);
esp_err_t vl53l1x_glue_last_error(void);
