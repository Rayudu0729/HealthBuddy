#include "esp_log.h"
#include "bindu_pins.h"

static const char *TAG = "pins";

typedef struct {
    const char *name;
    int gpio;
} pin_t;

static const pin_t PINS[] = {
    { "I2C SDA", BINDU_PIN_I2C_SDA },
    { "I2C SCL", BINDU_PIN_I2C_SCL },
    { "buzzer", BINDU_PIN_BUZZER },
    { "SOS", BINDU_PIN_SOS },
    { "CANCEL", BINDU_PIN_CANCEL },
    { "I2S BCLK", BINDU_PIN_I2S_BCLK },
    { "I2S WS", BINDU_PIN_I2S_WS },
    { "I2S mic DIN", BINDU_PIN_I2S_MIC_DIN },
    { "I2S amp DOUT", BINDU_PIN_I2S_AMP_DOUT },
    { "call button", BINDU_PIN_CALL_BUTTON },
    { "MPU INT", BINDU_PIN_MPU_INT },
    { "battery ADC", BINDU_PIN_BATTERY_ADC },
#ifdef CONFIG_BINDU_VITALS_ENABLE
    { "HW-827 pulse", BINDU_PIN_PULSE_ADC },
#endif
    { "amp SD", BINDU_PIN_AMP_SD },
    { "power hold", BINDU_PIN_PWR_HOLD },
    { "power button", BINDU_PIN_PWR_BTN },
#ifdef CONFIG_BINDU_STRAP_ENABLE
    { "strap reed", CONFIG_BINDU_STRAP_GPIO },
#endif
#ifdef CONFIG_BINDU_GPS_SOURCE_NEO6M
    { "GPS RX", BINDU_PIN_GPS_RX },
#if CONFIG_BINDU_PIN_GPS_TX >= 0
    { "GPS TX", BINDU_PIN_GPS_TX },
#endif
#endif
#if defined(CONFIG_BINDU_UPLINK_LTE) || defined(CONFIG_BINDU_GPS_SOURCE_MODEM)
    { "modem TX", BINDU_PIN_LTE_TX },
    { "modem RX", BINDU_PIN_LTE_RX },
#endif
#ifdef CONFIG_BINDU_UPLINK_LTE
    { "modem EN", BINDU_PIN_LTE_EN },
    { "modem PWRKEY", BINDU_PIN_LTE_PWRKEY },
    { "modem DTR", BINDU_PIN_LTE_DTR },
    { "modem RI", BINDU_PIN_LTE_RI },
#endif
#ifdef CONFIG_BINDU_CALL_BRIDGE
    { "call bridge ADC", BINDU_PIN_CALL_ADC },
    { "call bridge DAC", BINDU_PIN_CALL_DAC },
#endif
};

void pins_check(void)
{
    const int n = sizeof(PINS) / sizeof(PINS[0]);
    int clashes = 0;
    int used = 0;
    for (int i = 0; i < n; i++) {
        if (PINS[i].gpio < 0) {
            continue;  // not wired on this board
        }
        used++;
        for (int j = i + 1; j < n; j++) {
            if (PINS[i].gpio == PINS[j].gpio) {
                ESP_LOGE(TAG, "GPIO%d assigned twice: %s and %s", PINS[i].gpio, PINS[i].name, PINS[j].name);
                clashes++;
            }
        }
    }
    if (clashes == 0) {
        ESP_LOGI(TAG, "pin allocation ok (%d pins)", used);
    }
}
