#pragma once

// GPS fix store. Source: NEO-6M on UART2 (9600 baud NMEA) or A7672S modem GNSS (Kconfig).
// Keeps the last valid fix.
// With CONFIG_BINDU_GPS_ENABLE off, gps_init() does nothing and there is never a fix.

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    double lat;        // degrees, + north
    double lon;        // degrees, + east
    uint8_t sats;      // satellites in use (from GGA, 0 if not seen yet)
    float hdop;        // from GGA, 0 if not seen yet
    int64_t mono_us;   // esp_timer time of the fix
    uint32_t age_s;    // seconds since the fix, filled by gps_get_last_fix()
} gps_fix_t;

esp_err_t gps_init(void);

// Modem GNSS source: stores a fix (stamps the time). Thread-safe; no-op if GPS is disabled.
void gps_set_fix(double lat, double lon, uint8_t sats, float hdop);

// Last valid fix since boot. Returns false (and leaves *out alone) if there is none.
bool gps_get_last_fix(gps_fix_t *out);

#ifdef __cplusplus
}
#endif
