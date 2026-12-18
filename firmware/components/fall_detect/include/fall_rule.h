#pragma once

// The original threshold rule: impact > 2.5 g, then 2 s with |a| within 1 g +/- 0.15.
// Plain C (no ESP-IDF) so ml/fall scores exactly this code as the baseline.

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

#define FALL_RULE_IMPACT_G    2.5f
#define FALL_RULE_STILL_TOL_G 0.15f
#define FALL_RULE_STILL_MS    2000

typedef struct {
    bool impact_seen;
    float impact_g;
    int still_ms;
} fall_rule_t;

// One sample of |a|. Returns true when a fall is detected (r->impact_g = largest impact).
bool fall_rule_step(fall_rule_t *r, float mag_g, int dt_ms);

#ifdef __cplusplus
}
#endif
