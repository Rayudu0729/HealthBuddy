#pragma once

// User feedback: active buzzer (D0 = GPIO1) + DRV2605L haptic motor driver.
// Patterns play from a small queue-fed task, so callers never block.

#include "esp_err.h"
#include "bindu_pins.h"

#ifdef __cplusplus
extern "C" {
#endif

#ifndef BUZZER_GPIO
#define BUZZER_GPIO          BINDU_PIN_BUZZER   // default GPIO1 / D0
#endif
#ifndef BUZZER_ACTIVE_LEVEL
#define BUZZER_ACTIVE_LEVEL  1   // 1 = buzzer sounds when pin is high
#endif

typedef enum {
    FEEDBACK_BOOT_READY,
    FEEDBACK_SOS_CONFIRMED,
    FEEDBACK_FALL_COUNTDOWN_TICK,
    FEEDBACK_ALERT_CANCELLED,
    FEEDBACK_ALERT_SENT,
    FEEDBACK_OBSTACLE_ON,           // obstacle warning switched on (two rising clicks)
    FEEDBACK_OBSTACLE_OFF,          // obstacle warning switched off (one long soft buzz)
    FEEDBACK_OBSTACLE_PULSE_NEAR,   // parking-sensor pulses by distance
    FEEDBACK_OBSTACLE_PULSE_MID,
    FEEDBACK_OBSTACLE_PULSE_FAR,
    FEEDBACK_STANDUP_WARNING,       // gentle "sit down" nudge
    FEEDBACK_VOICE_LISTEN,          // call button held: short haptic click (no buzzer, the mic is open)
    FEEDBACK_CALL_RING,             // incoming call: haptic buzz (the speaker plays the ringtone)
    FEEDBACK_MISSED_CALL,           // incoming call stopped ringing unanswered: two short beeps + soft double buzz
    FEEDBACK_PATTERN_COUNT
} feedback_pattern_t;

esp_err_t feedback_init(void);
void feedback_play(feedback_pattern_t pattern);   // non-blocking

#ifdef __cplusplus
}
#endif
