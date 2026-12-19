#pragma once

// Pure signal processing for MAX30102 samples at 100 Hz (no hardware access).
// Contact detect from IR DC, DC removal + moving-average band-pass, peak
// detection for HR, ratio-of-ratios for SpO2.

#include <stdbool.h>
#include <stdint.h>

#define VALGO_RATE_HZ   100
#define VALGO_BEATS     7     // beats kept for the median

typedef struct {
    float dc_ir, dc_red;
    float lp_ir[4], lp_red[4];
    int lp_i;
    float f_prev2, f_prev1;
    float env;
    int contact_samples;       // consecutive samples with finger/skin present
    int since_peak;            // samples since last accepted peak, -1 = none
    int ibi[VALGO_BEATS];      // inter-beat intervals in samples
    int n_ibi;
    double ss_ir, ss_red, sum_ir, sum_red;   // per-second SpO2 window sums
    int win_n;
    float r_hist[5];           // last per-second R values
    int n_r;
    bool valid;                // stable reading available
    int hr, spo2;              // hr 40..180 bpm, spo2 70..100 %
} valgo_t;

void valgo_reset(valgo_t *a);
void valgo_feed(valgo_t *a, uint32_t red, uint32_t ir);   // one sample
