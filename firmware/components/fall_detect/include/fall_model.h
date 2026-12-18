#pragma once

// Fall classifier: features of the 3.5 s around an impact -> random forest -> fall probability.
// Plain C with no ESP-IDF dependency: ml/fall compiles these same files on the PC for training and
// evaluation, so the watch and the reported numbers share one implementation.
// Trained on the public WEDA-FALL wrist dataset. NOT validated on this watch (see ml/fall/README.md).

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define FM_RATE_HZ     50
#define FM_PRE         75      // samples before the peak (1.5 s)
#define FM_POST        100     // samples after the peak (2 s): an alarm comes 2 s after the impact
#define FM_WIN         (FM_PRE + 1 + FM_POST)
#define FM_PEAK_HALF   50      // a candidate is the largest |a| within +/- 1 s
#define FM_TRIGGER_G   2.0f    // smaller peaks are never classified
#define FM_ACC_CLIP_G  4.0f    // per axis: the training sensor saturates here
#define FM_GYR_CLIP_DPS 2000.0f
#define FM_N_FEATURES  24

typedef struct {
    float a[FM_WIN][3];        // ring, g
    float g[FM_WIN][3];        // ring, deg/s
    float mag[FM_WIN];
    int head;                  // next write = oldest sample
    int count;
    float half_a[3], half_g[3]; // first sample of a 100 Hz pair
    bool have_half;
} fall_model_t;

typedef struct {
    float prob;                // 0..1
    float peak_g;              // |a| of the peak, on the clipped signal
    bool fall;                 // prob >= the trained threshold
} fall_model_result_t;

void fall_model_reset(fall_model_t *m);

// One 50 Hz sample. Returns true when an impact was just classified (*out filled).
bool fall_model_push(fall_model_t *m, const float a_g[3], const float g_dps[3], fall_model_result_t *out);

// One 100 Hz sample (pairs are averaged to 50 Hz).
bool fall_model_push_100hz(fall_model_t *m, const float a_g[3], const float g_dps[3], fall_model_result_t *out);

// Like fall_model_push but returns the features instead of classifying (training).
bool fall_model_push_features(fall_model_t *m, const float a_g[3], const float g_dps[3],
                              float feat[FM_N_FEATURES]);

float fall_model_predict(const float feat[FM_N_FEATURES]);
float fall_model_threshold(void);

#ifdef __cplusplus
}
#endif
