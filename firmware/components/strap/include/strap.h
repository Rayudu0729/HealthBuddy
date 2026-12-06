#pragma once

// Strap-open sensor: reed switch (normally open) to GND, closed by a magnet when
// the strap is fastened. Internal pull-up: LOW = closed, HIGH = open.
// Changes go to the alert uplink as STRAP_OPEN / STRAP_CLOSED.
// Disabled by CONFIG_BINDU_STRAP_ENABLE=n (strap_init() then does nothing).

#include "esp_err.h"

#include <stdbool.h>

esp_err_t strap_init(void);

// true only when the strap state is known and open (false when disabled / not yet reported).
bool strap_is_open(void);
