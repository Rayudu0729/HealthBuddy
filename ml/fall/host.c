// PC wrapper around the watch's own C code (called from common.py through ctypes).
#include "fall_model.h"
#include "fall_rule.h"

// Features of every impact in a 50 Hz recording. idx = sample number of each peak. Returns the count.
int host_candidates(const float *a, const float *g, int n, float *feat, int *idx, int max)
{
    static fall_model_t m;
    int c = 0;
    fall_model_reset(&m);
    for (int i = 0; i < n && c < max; i++) {
        if (fall_model_push_features(&m, a + 3 * i, g + 3 * i, feat + c * FM_N_FEATURES)) {
            idx[c++] = i - FM_POST;
        }
    }
    return c;
}

// The whole watch path at 100 Hz: alarms only. Returns the count.
int host_model_100hz(const float *a, const float *g, int n, int *idx, float *prob, int max)
{
    static fall_model_t m;
    fall_model_result_t r;
    int c = 0;
    fall_model_reset(&m);
    for (int i = 0; i < n && c < max; i++) {
        if (fall_model_push_100hz(&m, a + 3 * i, g + 3 * i, &r) && r.fall) {
            prob[c] = r.prob;
            idx[c++] = i - 2 * FM_POST;
        }
    }
    return c;
}

// Old rule on |a|. idx = sample at which it fires.
int host_rule(const float *mag, int n, int dt_ms, int *idx, int max)
{
    fall_rule_t r = { 0 };
    int c = 0;
    for (int i = 0; i < n && c < max; i++) {
        if (fall_rule_step(&r, mag[i], dt_ms)) {
            idx[c++] = i;
        }
    }
    return c;
}

float host_predict(const float *f) { return fall_model_predict(f); }
int host_n_features(void) { return FM_N_FEATURES; }
float host_threshold(void) { return fall_model_threshold(); }
