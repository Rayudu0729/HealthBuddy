#include <math.h>
#include "fall_rule.h"

bool fall_rule_step(fall_rule_t *r, float mag_g, int dt_ms)
{
    if (mag_g > FALL_RULE_IMPACT_G) {
        r->impact_g = r->impact_seen ? fmaxf(r->impact_g, mag_g) : mag_g;
        r->impact_seen = true;
        r->still_ms = 0;
    } else if (r->impact_seen) {
        if (fabsf(mag_g - 1.0f) < FALL_RULE_STILL_TOL_G) {
            r->still_ms += dt_ms;
            if (r->still_ms >= FALL_RULE_STILL_MS) {
                r->impact_seen = false;
                return true;
            }
        } else {
            r->still_ms = 0;   // moving again: probably not a fall
        }
    }
    return false;
}
