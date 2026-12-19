#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "vitals_algo.h"

#define RAIL_LO            40         // raw counts: pinned to GND / VCC = unwired or saturated
#define RAIL_HI            4055
#define SETTLE             (3 * VALGO_RATE_HZ)   // usable signal must hold 3 s before judging
#define MIN_AMP            12.0f      // filtered envelope below this = no pulse (counts)
#define MAX_AMP            1400.0f    // above this = motion or light, not a pulse
#define MIN_PEAK_GAP       30         // 300 ms = 200 bpm ceiling
#define MIN_BEATS          5
#define HR_MIN             40
#define HR_MAX             180

void valgo_reset(valgo_t *a)
{
    memset(a, 0, sizeof(*a));
    a->since_peak = -1;
}

static int median_int(const int *v, int n)
{
    int t[VALGO_BEATS];
    memcpy(t, v, n * sizeof(int));
    for (int i = 1; i < n; i++) {
        int x = t[i], j = i - 1;
        while (j >= 0 && t[j] > x) {
            t[j + 1] = t[j];
            j--;
        }
        t[j + 1] = x;
    }
    return t[n / 2];
}

static void on_peak(valgo_t *a)
{
    if (a->since_peak >= 0) {
        int bpm = 60 * VALGO_RATE_HZ / a->since_peak;
        if (bpm >= HR_MIN && bpm <= HR_MAX) {
            if (a->n_ibi == VALGO_BEATS) {
                memmove(a->ibi, a->ibi + 1, (VALGO_BEATS - 1) * sizeof(int));
                a->n_ibi--;
            }
            a->ibi[a->n_ibi++] = a->since_peak;
        } else {
            a->n_ibi = 0;   // implausible interval: start the beat history over
        }
    }
    a->since_peak = 0;
}

static void update_result(valgo_t *a)
{
    a->valid = false;
    if (a->contact_samples < SETTLE || a->n_ibi < MIN_BEATS) {
        return;
    }
    int med = median_int(a->ibi, a->n_ibi);
    int good = 0;
    for (int i = 0; i < a->n_ibi; i++) {
        if (abs(a->ibi[i] - med) * 5 <= med) {   // within +/-20 % of the median
            good++;
        }
    }
    if (good < a->n_ibi - 1) {
        return;   // irregular intervals: unstable, report nothing
    }
    a->hr = 60 * VALGO_RATE_HZ / med;
    a->valid = true;
}

void valgo_feed(valgo_t *a, int raw)
{
    if (raw < RAIL_LO || raw > RAIL_HI) {   // unwired or saturated: drop all state
        valgo_reset(a);
        return;
    }
    a->contact_samples++;
    if (a->contact_samples == 1) {
        a->dc = (float)raw;
    }
    // DC removal: slow EMA (~0.3 Hz corner).
    a->dc += 0.02f * ((float)raw - a->dc);
    float ac = (float)raw - a->dc;

    // Low-pass: 4-sample moving average (~12 Hz); together with the DC removal a band-pass.
    a->lp[a->lp_i] = ac;
    a->lp_i = (a->lp_i + 1) & 3;
    float f = (a->lp[0] + a->lp[1] + a->lp[2] + a->lp[3]) * 0.25f;

    // Peak detection: local max above 40 % of the decaying envelope.
    a->env = fmaxf(fabsf(f), a->env * 0.995f);
    if (a->env > MAX_AMP) {             // motion / light burst: not a pulse, start over
        valgo_reset(a);
        return;
    }
    if (a->since_peak >= 0) {
        a->since_peak++;
    }
    bool pulse = a->env >= MIN_AMP && a->contact_samples > 2 * VALGO_RATE_HZ;
    if (pulse && a->f_prev1 > a->f_prev2 && a->f_prev1 >= f && a->f_prev1 > 0.4f * a->env &&
        (a->since_peak < 0 || a->since_peak >= MIN_PEAK_GAP)) {
        on_peak(a);
    }
    a->f_prev2 = a->f_prev1;
    a->f_prev1 = f;
    if (a->since_peak > 2 * VALGO_RATE_HZ + 50) {   // > 2.5 s without a beat (< 24 bpm)
        a->n_ibi = 0;
        a->since_peak = -1;
    }
    if (++a->tick >= VALGO_RATE_HZ) {   // re-judge once a second
        a->tick = 0;
        update_result(a);
    }
}
