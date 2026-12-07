#pragma once

// Fall alert with 10 s cancel window, SOS alert, buzzer/haptic feedback.
// Alerts go through the sync uplink (Wi-Fi/LTE) to the backend, which sends httpSMS.
// Owner: Member 1 (logic).

#include "esp_err.h"

esp_err_t alerts_init(void);
