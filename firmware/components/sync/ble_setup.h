#pragma once

// Private to the sync component: BLE setup (ble_setup.c, CONFIG_BINDU_BLE_SETUP only).
// Wi-Fi provisioning over BLE + "bindu-pair" endpoint. UNTESTED on hardware.

#include <stdbool.h>
#include "esp_err.h"

// Copies the eight-character setup code only while BLE provisioning is active.
bool ble_setup_get_code(char code[9]);

// Loads (or creates) the setup code and logs it with the BLE name. Needs NVS. Every boot.
void ble_setup_log_code(void);

// Starts BLE setup (Wi-Fi must be initialised and started). Already running: restarts the
// timeout. Returns ESP_ERR_NOT_SUPPORTED once the BT memory was freed (needs a reboot).
esp_err_t ble_setup_start(void);

// While BLE setup is active, the provisioning manager owns Wi-Fi connection attempts.
bool ble_setup_owns_wifi(void);
