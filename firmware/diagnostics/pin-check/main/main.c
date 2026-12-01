// Bench pin check for the HealthBuddy breadboard (XIAO ESP32-S3).
// - Beeps the buzzer on D0 three times at boot.
// - Every 100 ms: prints when D1 (SOS) or D2 (CANCEL) changes level (touch the wire to GND -> LOW).
// - Every 1 s: checks the SDA (D4) and SCL (D5) wires for an external pull-up (= a powered module is
//   connected) or a short to GND, then scans every I2C address.
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "esp_log.h"

#define PIN_D0_BUZZER 1
#define PIN_D1_SOS 2
#define PIN_D2_CANCEL 3
#define PIN_SDA 5
#define PIN_SCL 6

static const char *TAG = "pincheck";

static void beep_d0(void)
{
    gpio_reset_pin(PIN_D0_BUZZER);
    gpio_set_direction(PIN_D0_BUZZER, GPIO_MODE_OUTPUT);
    ESP_LOGI(TAG, "D0: beeping the buzzer 3 times now");
    for (int i = 0; i < 3; i++) {
        gpio_set_level(PIN_D0_BUZZER, 1);
        vTaskDelay(pdMS_TO_TICKS(150));
        gpio_set_level(PIN_D0_BUZZER, 0);
        vTaskDelay(pdMS_TO_TICKS(150));
    }
}

static void input_pullup(int pin)
{
    gpio_reset_pin(pin);
    gpio_set_direction(pin, GPIO_MODE_INPUT);
    gpio_set_pull_mode(pin, GPIO_PULLUP_ONLY);
}

// Classify an I2C line while no driver owns it.
static const char *line_state(int pin)
{
    gpio_reset_pin(pin);
    gpio_set_direction(pin, GPIO_MODE_INPUT);
    gpio_set_pull_mode(pin, GPIO_PULLDOWN_ONLY);
    vTaskDelay(pdMS_TO_TICKS(2));
    int with_pulldown = gpio_get_level(pin);
    gpio_set_pull_mode(pin, GPIO_PULLUP_ONLY);
    vTaskDelay(pdMS_TO_TICKS(2));
    int with_pullup = gpio_get_level(pin);
    gpio_set_pull_mode(pin, GPIO_FLOATING);
    if (with_pullup == 0) return "SHORT to GND (stuck low)";
    if (with_pulldown == 1) return "OK - module pull-up seen";
    return "NO module seen (wire not reaching a powered module)";
}

static void i2c_scan(void)
{
    i2c_master_bus_config_t cfg = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = PIN_SDA,
        .scl_io_num = PIN_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    i2c_master_bus_handle_t bus;
    if (i2c_new_master_bus(&cfg, &bus) != ESP_OK) {
        ESP_LOGE(TAG, "I2C bus init failed");
        return;
    }
    char found[160] = "";
    int n = 0, timeouts = 0;
    for (int addr = 0x08; addr <= 0x77; addr++) {
        esp_err_t err = i2c_master_probe(bus, addr, 20);
        if (err == ESP_OK) {
            n += snprintf(found + n, sizeof(found) - n, " 0x%02X", addr);
        } else if (err == ESP_ERR_TIMEOUT) {
            timeouts++;
        }
    }
    i2c_del_master_bus(bus);
    if (found[0]) {
        ESP_LOGI(TAG, "I2C found:%s   (MPU-6050=0x68, VL53L1X=0x29, DRV2605L=0x5A)", found);
    } else {
        ESP_LOGW(TAG, "I2C found: nothing%s", timeouts ? " (bus timeouts: lines held low?)" : "");
    }
}

void app_main(void)
{
    vTaskDelay(pdMS_TO_TICKS(1500)); // give the USB serial monitor time to attach
    ESP_LOGI(TAG, "HealthBuddy pin check: D0 buzzer, D1 SOS, D2 CANCEL, D4 SDA, D5 SCL");
    beep_d0();
    input_pullup(PIN_D1_SOS);
    input_pullup(PIN_D2_CANCEL);
    int last_d1 = -1, last_d2 = -1;
    for (int tick = 0;; tick++) {
        int d1 = gpio_get_level(PIN_D1_SOS);
        int d2 = gpio_get_level(PIN_D2_CANCEL);
        if (d1 != last_d1) {
            ESP_LOGI(TAG, "D1 (SOS)    = %s", d1 ? "HIGH (released)" : "LOW  (pressed / touched to GND)");
            last_d1 = d1;
        }
        if (d2 != last_d2) {
            ESP_LOGI(TAG, "D2 (CANCEL) = %s", d2 ? "HIGH (released)" : "LOW  (pressed / touched to GND)");
            last_d2 = d2;
        }
        if (tick % 10 == 0) {
            ESP_LOGI(TAG, "SDA (D4): %s", line_state(PIN_SDA));
            ESP_LOGI(TAG, "SCL (D5): %s", line_state(PIN_SCL));
            i2c_scan();
        }
        vTaskDelay(pdMS_TO_TICKS(100));
    }
}
