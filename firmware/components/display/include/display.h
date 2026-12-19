#pragma once

// 0.96"/1.3" 128x64 mono OLED module (SSD1306 or SH1106) on the shared I2C bus. One display
// task owns the panel; the display_show_*() calls only store the request and wake that task,
// so they never block and are safe from any task (not from ISR). Everything is a no-op when
// CONFIG_BINDU_DISPLAY_ENABLE is off or nothing ACKs at the configured address.
// Priority: a running fall countdown is never covered by another screen.
// Untested on hardware.

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

typedef enum {
    DISPLAY_ALERT_FALL_COUNTDOWN,  // value = seconds left in the cancel window
    DISPLAY_ALERT_FALL_QUEUED,     // fall alert handed to the uplink; value = sync_alerts_delivered() before queuing
    DISPLAY_ALERT_SOS_QUEUED,      // SOS handed to the uplink; same value as FALL_QUEUED
    DISPLAY_ALERT_CANCELLED,       // shown ~3 s, then the clock
} display_alert_t;

typedef enum {
    DISPLAY_CALL_NONE,       // call over: back to the clock if the call screen is up
    DISPLAY_CALL_INCOMING,
    DISPLAY_CALL_DIALING,
    DISPLAY_CALL_ACTIVE,     // shows the call duration
} display_call_t;

esp_err_t display_init(void);
bool display_available(void);

// Clock: local time (CONFIG_BINDU_TZ), date, battery %, uplink status. Refreshes itself.
void display_show_clock(void);
void display_show_alert(display_alert_t kind, int value);
// Latest vitals_get_latest() reading; "--" / "No reading" when there is none.
void display_show_vitals(void);
void display_show_call(display_call_t state);

void display_sleep(bool sleep);        // panel off (controller sleep, charge pump off) / back on
void display_set_contrast(uint8_t contrast);
