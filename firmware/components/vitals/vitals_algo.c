#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "vitals_algo.h"

#define CONTACT_IR_MIN     20000.0f   // 18-bit counts; a bare sensor reads far lower
#define CONTACT_SETTLE     (3 * VALGO_RATE_HZ)   // contact must hold 3 s before judging
#define MIN_PERFUSION      0.0005f    // AC/DC below this = noise only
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

static float median_f(const float *v, int n)
{
    float t[5];
    memcpy(t, v, n * sizeof(float));
    for (int i = 1; i < n; i++) {
        float x = t[i];
        int j = i - 1;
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
    if (a->contact_samples < CONTACT_SETTLE || a->n_ibi < MIN_BEATS || a->n_r < 3) {
        return;
    }
    int med = median_int(a->ibi, a->n_ibi);
    int good = 0;
    for (int i = 0; i < a->n_ibi; i++) {
        if (abs(a->ibi[i] - med) * 5 <= med) {   // within +/-20 % of the median
            good++;
        }
    }
    float r = median_f(a->r_hist, a->n_r);
    if (good < a->n_ibi - 1 || r < 0.2f || r > 2.0f) {
        return;   // irregular intervals or implausible ratio: unstable, report nothing
    }
    // Uncalibrated linear approximation, demo only (not medical): SpO2 ~ 110 - 25*R.
    int spo2 = (int)lroundf(110.0f - 25.0f * r);
    if (spo2 > 100) spo2 = 100;
    if (spo2 < 70) spo2 = 70;
    a->hr = 60 * VALGO_RATE_HZ / med;
    a->spo2 = spo2;
    a->valid = true;
}

void valgo_feed(valgo_t *a, uint32_t red_u, uint32_t ir_u)
{
    float red = (float)red_u, ir = (float)ir_u;

    if (ir < CONTACT_IR_MIN) {   // no finger / skin: drop all state
        valgo_reset(a);
        return;
    }
    a->contact_samples++;
    if (a->contact_samples == 1) {
        a->dc_ir = ir;
        a->dc_red = red;
    }
    // DC removal: slow EMA (~0.3 Hz corner).
    a->dc_ir += 0.02f * (ir - a->dc_ir);
    a->dc_red += 0.02f * (red - a->dc_red);
    float ac_ir = ir - a->dc_ir, ac_red = red - a->dc_red;

    // Low-pass: 4-sample moving average (~12 Hz); together with the DC removal a band-pass.
    a->lp_ir[a->lp_i] = ac_ir;
    a->lp_red[a->lp_i] = ac_red;
    a->lp_i = (a->lp_i + 1) & 3;
    float f_ir = (a->lp_ir[0] + a->lp_ir[1] + a->lp_ir[2] + a->lp_ir[3]) * 0.25f;
    float f_red = (a->lp_red[0] + a->lp_red[1] + a->lp_red[2] + a->lp_red[3]) * 0.25f;

    // Peak detection on filtered IR: local max above 40 % of the decaying envelope.
    a->env = fmaxf(fabsf(f_ir), a->env * 0.995f);
    if (a->since_peak >= 0) {
        a->since_peak++;
    }
    bool enough_ac = a->env / a->dc_ir > MIN_PERFUSION && a->contact_samples > 2 * VALGO_RATE_HZ;
    if (enough_ac && a->f_prev1 > a->f_prev2 && a->f_prev1 >= f_ir && a->f_prev1 > 0.4f * a->env &&
        (a->since_peak < 0 || a->since_peak >= MIN_PEAK_GAP)) {
        on_peak(a);
    }
    a->f_prev2 = a->f_prev1;
    a->f_prev1 = f_ir;
    if (a->since_peak > 2 * VALGO_RATE_HZ + 50) {   // > 2.5 s without a beat (< 24 bpm)
        a->n_ibi = 0;
        a->since_peak = -1;
    }

    // SpO2: per-second R = (rms(AC_red)/DC_red) / (rms(AC_ir)/DC_ir).
    a->ss_ir += (double)f_ir * f_ir;
    a->ss_red += (double)f_red * f_red;
    a->sum_ir += ir;
    a->sum_red += red;
    if (++a->win_n >= VALGO_RATE_HZ) {
        double dc_i = a->sum_ir / a->win_n, dc_r = a->sum_red / a->win_n;
        double rms_i = sqrt(a->ss_ir / a->win_n), rms_r = sqrt(a->ss_red / a->win_n);
        if (enough_ac && rms_i > 0 && dc_r > 0) {
            float r = (float)((rms_r / dc_r) / (rms_i / dc_i));
            if (a->n_r == 5) {
                memmove(a->r_hist, a->r_hist + 1, 4 * sizeof(float));
                a->n_r--;
            }
            a->r_hist[a->n_r++] = r;
        }
        a->ss_ir = a->ss_red = a->sum_ir = a->sum_red = 0;
        a->win_n = 0;
        update_result(a);
    }
}
