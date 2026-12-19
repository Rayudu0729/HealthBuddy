#pragma once

#include <stdbool.h>
#include <stdint.h>

// Parses the A76xx reply "+CGNSSINFO: mode,<satellite counts>,lat,N/S,lon,E/W,date,utc,alt,speed,
// course,pdop,hdop,vdop" anywhere in `reply` (modified). Returns true only for a 2D / 3D fix.
bool gnss_parse_info(char *reply, double *lat, double *lon, uint8_t *sats, float *hdop);
