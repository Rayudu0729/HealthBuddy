#pragma once

// Central GPIO allocation. Values come from menuconfig (Kconfig menu "Bindu pin
// allocation"; board choice BINDU_BOARD_XIAO_CARRIER (default) or BINDU_BOARD_WATCH_V1
// picks the defaults). The strap reed (CONFIG_BINDU_STRAP_GPIO) and modem pins
// (CONFIG_BINDU_LTE_*_GPIO) are configured in their own menus. -1 = not wired.

#include "sdkconfig.h"

#define BINDU_PIN_I2C_SDA        CONFIG_BINDU_PIN_I2C_SDA
#define BINDU_PIN_I2C_SCL        CONFIG_BINDU_PIN_I2C_SCL
#define BINDU_PIN_BUZZER         CONFIG_BINDU_PIN_BUZZER
#define BINDU_PIN_SOS            CONFIG_BINDU_PIN_SOS
#define BINDU_PIN_CANCEL         CONFIG_BINDU_PIN_CANCEL
#define BINDU_PIN_I2S_BCLK       CONFIG_BINDU_PIN_I2S_BCLK
#define BINDU_PIN_I2S_WS         CONFIG_BINDU_PIN_I2S_WS
#define BINDU_PIN_I2S_MIC_DIN    CONFIG_BINDU_PIN_I2S_MIC_DIN
#define BINDU_PIN_I2S_AMP_DOUT   CONFIG_BINDU_PIN_I2S_AMP_DOUT
#define BINDU_PIN_CALL_BUTTON    CONFIG_BINDU_PIN_CALL_BUTTON
#define BINDU_PIN_MPU_INT        CONFIG_BINDU_PIN_MPU_INT
#define BINDU_PIN_BATTERY_ADC    CONFIG_BINDU_PIN_BATTERY_ADC
#define BINDU_PIN_PULSE_ADC      CONFIG_BINDU_PIN_PULSE_ADC   // HW-827 signal, -1 = not wired
// OLED is on the shared I2C bus (no own pins); watch v1 GPIO14..18 are free.
#define BINDU_PIN_AMP_SD         CONFIG_BINDU_PIN_AMP_SD
#define BINDU_PIN_PWR_HOLD       CONFIG_BINDU_PIN_PWR_HOLD
#define BINDU_PIN_PWR_BTN        CONFIG_BINDU_PIN_PWR_BTN
#ifdef CONFIG_BINDU_GPS_SOURCE_NEO6M
#define BINDU_PIN_GPS_RX         CONFIG_BINDU_PIN_GPS_RX
#define BINDU_PIN_GPS_TX         CONFIG_BINDU_PIN_GPS_TX   // -1 = not wired
#endif
#ifdef CONFIG_BINDU_CALL_BRIDGE
#define BINDU_PIN_CALL_ADC       CONFIG_BINDU_PIN_CALL_ADC
#define BINDU_PIN_CALL_DAC       CONFIG_BINDU_PIN_CALL_DAC
#endif
#if defined(CONFIG_BINDU_UPLINK_LTE) || defined(CONFIG_BINDU_GPS_SOURCE_MODEM)
#define BINDU_PIN_LTE_TX        CONFIG_BINDU_LTE_TX_GPIO
#define BINDU_PIN_LTE_RX         CONFIG_BINDU_LTE_RX_GPIO
#endif
#ifdef CONFIG_BINDU_UPLINK_LTE
#define BINDU_PIN_LTE_EN         CONFIG_BINDU_LTE_EN_GPIO
#define BINDU_PIN_LTE_PWRKEY     CONFIG_BINDU_LTE_PWRKEY_GPIO
#define BINDU_PIN_LTE_DTR        CONFIG_BINDU_LTE_DTR_GPIO
#define BINDU_PIN_LTE_RI         CONFIG_BINDU_LTE_RI_GPIO
#endif

// Logs an error for every GPIO that is assigned twice (pins set to -1 are skipped).
// Call once at boot.
void pins_check(void);
