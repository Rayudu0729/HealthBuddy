#pragma once

// SOS (hold 1.5 s) and CANCEL (short press) buttons, wired to GND, internal pull-ups.
// Call / AI button: every debounced edge is published as BINDU_EVT_CALL_BUTTON
// (value 1 pressed / 0 released); the voice module turns edges into gestures.

#include "esp_err.h"
#include "bindu_pins.h"

#define BUTTON_SOS_GPIO     BINDU_PIN_SOS      // default GPIO2 / D1
#define BUTTON_CANCEL_GPIO  BINDU_PIN_CANCEL   // default GPIO3 / D2
#define BUTTON_CALL_GPIO    BINDU_PIN_CALL_BUTTON // default GPIO11 (back pad)
#define SOS_HOLD_MS         1500

esp_err_t buttons_init(void);
