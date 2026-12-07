#pragma once

// Battery monitor and power-mode switching.
// Owner: Member 2.

#include "esp_err.h"

esp_err_t power_init(void);

// Smoothed battery charge 0..100, or -1 when unknown (monitor disabled or ADC pin unwired).
int power_get_battery_pct(void);

// Block light sleep (counted). No-ops unless CONFIG_BINDU_LIGHT_SLEEP_ENABLE. Held by the
// audio component while I2S is in use (voice, calls) and by the power task during ALERT.
void power_hold(void);
void power_release(void);
