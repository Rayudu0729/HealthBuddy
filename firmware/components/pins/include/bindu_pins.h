#pragma once

// Central GPIO allocation for the XIAO ESP32-S3 Plus. Values come from menuconfig
// (Kconfig menu "Bindu pin allocation"); the strap reed (CONFIG_BINDU_STRAP_GPIO)
// and modem UART (CONFIG_BINDU_LTE_TX_GPIO / _RX_GPIO) are configured in their own menus.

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
#ifdef CONFIG_BINDU_GPS_ENABLE
#define BINDU_PIN_GPS_RX         CONFIG_BINDU_PIN_GPS_RX
#define BINDU_PIN_GPS_TX         CONFIG_BINDU_PIN_GPS_TX   // -1 = not wired
#endif

// Logs an error for every GPIO that is assigned twice. Call once at boot.
void pins_check(void);
