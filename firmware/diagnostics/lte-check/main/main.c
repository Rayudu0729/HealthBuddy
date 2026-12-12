#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#define MODEM_UART UART_NUM_1

static const char *TAG = "lte_check";

static bool command(const char *cmd, int timeout_ms, const char *required_line)
{
    ESP_ERROR_CHECK(uart_flush_input(MODEM_UART));
    ESP_LOGI(TAG, "TX %s\\r", cmd);
    uart_write_bytes(MODEM_UART, cmd, strlen(cmd));
    uart_write_bytes(MODEM_UART, "\r", 1);

    int64_t deadline = esp_timer_get_time() + timeout_ms * 1000LL;
    uint8_t bytes[64];
    char line[128];
    size_t length = 0;
    bool overflow = false;
    bool matched = required_line == NULL;
    bool received = false;
    while (esp_timer_get_time() < deadline) {
        int count = uart_read_bytes(MODEM_UART, bytes, sizeof(bytes), pdMS_TO_TICKS(50));
        if (count <= 0) {
            continue;
        }
        received = true;
        ESP_LOG_BUFFER_HEXDUMP(TAG, bytes, count, ESP_LOG_INFO);
        for (int i = 0; i < count; ++i) {
            uint8_t byte = bytes[i];
            if (byte != '\r' && byte != '\n') {
                if (byte == 0 || length == sizeof(line) - 1) {
                    overflow = true;
                } else if (!overflow) {
                    line[length++] = byte;
                }
                continue;
            }
            if (length > 0 && !overflow) {
                line[length] = '\0';
                if (required_line && strcmp(line, required_line) == 0) {
                    matched = true;
                }
                if (strcmp(line, "OK") == 0) {
                    return matched;
                }
                if (strcmp(line, "ERROR") == 0 || strncmp(line, "+CME ERROR:", 11) == 0) {
                    ESP_LOGW(TAG, "%s returned %s", cmd, line);
                    return false;
                }
            }
            length = 0;
            overflow = false;
        }
    }
    ESP_LOGW(TAG, "%s timed out (%s)", cmd, received ? "no final result" : "zero RX bytes");
    return false;
}

void app_main(void)
{
    static const int baud_rates[] = { 115200, 9600, 57600, 921600 };
    const int tx = CONFIG_LTE_CHECK_TX_GPIO;
    const int rx = CONFIG_LTE_CHECK_RX_GPIO;
    const uart_config_t config = {
        .baud_rate = baud_rates[0],
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    ESP_ERROR_CHECK(uart_driver_install(MODEM_UART, 2048, 0, 0, NULL, 0));
    ESP_ERROR_CHECK(uart_param_config(MODEM_UART, &config));
    ESP_ERROR_CHECK(uart_set_pin(MODEM_UART, tx, rx, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    vTaskDelay(pdMS_TO_TICKS(5000));

    const gpio_num_t sos = CONFIG_LTE_CHECK_SOS_GPIO;
    const gpio_config_t sos_config = {
        .pin_bit_mask = 1ULL << sos,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&sos_config));
    int low_samples = 0;
    for (int i = 0; i < 20; ++i) {
        vTaskDelay(pdMS_TO_TICKS(50));
        low_samples += gpio_get_level(sos) == 0;
    }
    ESP_LOGI(TAG, "SOS idle GPIO%d with pull-up: %d LOW, %d HIGH out of 20 samples",
             sos, low_samples, 20 - low_samples);

    for (;;) {
        for (size_t i = 0; i < sizeof(baud_rates) / sizeof(baud_rates[0]); ++i) {
            ESP_ERROR_CHECK(uart_set_baudrate(MODEM_UART, baud_rates[i]));
            ESP_LOGI(TAG, "Probing UART1 TX GPIO%d RX GPIO%d at %d baud", tx, rx, baud_rates[i]);
            for (int attempt = 0; attempt < 3; ++attempt) {
                if (!command("AT", 750, NULL)) {
                    continue;
                }
                ESP_LOGI(TAG, "AT OK on UART1 TX GPIO%d RX GPIO%d at %d baud", tx, rx, baud_rates[i]);
                command("ATI", 2000, NULL);
                command("AT+CPIN?", 5000, NULL);
                command("AT+CSQ", 2000, NULL);
                command("AT+CEREG?", 2000, NULL);
                command("AT+COPS?", 5000, NULL);
                bool apn_set = command("AT+CGDCONT=1,\"IP\",\"jionet\"", 3000, NULL);
                command("AT+CGACT=1,1", 30000, NULL);
                bool active = command("AT+CGACT?", 3000, "+CGACT: 1,1");
                if (apn_set && active) {
                    ESP_LOGI(TAG, "PDP context 1 active (APN jionet)");
                } else {
                    ESP_LOGW(TAG, "Could not verify active PDP context with APN jionet");
                }
                return;
            }
        }
        ESP_LOGW(TAG, "No AT response at any tested baud");
        vTaskDelay(pdMS_TO_TICKS(2000));
    }
}
