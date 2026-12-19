#pragma once

// Pure signal processing for an HW-827 analog pulse sensor sampled at 100 Hz on a 12-bit
// ADC (no hardware access). Signal check (not railed, pulse amplitude in range), DC removal
// + moving-average band-pass, peak detection, median inter-beat interval for heart rate.
// Thresholds are first guesses, untested on hardware.

#include <stdbool.h>

#define VALGO_RATE_HZ   100
#define VALGO_BEATS     7     // beats kept for the median

typedef struct {
    float dc;
    float lp[4];
    int lp_i;
    float f_prev2, f_prev1;
    float env;
    int contact_samples;       // consecutive samples with a usable signal
    int since_peak;            // samples since last accepted peak, -1 = none
    int ibi[VALGO_BEATS];      // inter-beat intervals in samples
    int n_ibi;
    int tick;                  // samples since the last result update
    bool valid;                // stable reading available
    int hr;                    // 40..180 bpm when valid
} valgo_t;

void valgo_reset(valgo_t *a);
void valgo_feed(valgo_t *a, int raw);   // one 12-bit ADC sample (0..4095)
