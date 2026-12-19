// AT+CGNSSINFO reply parser (A7672S modem GNSS). Copy of firmware/components/gps/gnss_info.c.

#include <stdlib.h>
#include <string.h>
#include "gnss_info.h"

#define MAX_FIELDS 20

// ddmm.mmmm (or decimal degrees) + hemisphere -> signed degrees. `limit` is 90 or 180.
static bool coord(const char *v, const char *hemi, double limit, double *out)
{
    if (v[0] == '\0') {
        return false;
    }
    double d = atof(v);
    if (d < 0) {
        return false;
    }
    if (d > limit) {   // NMEA ddmm.mmmm
        int deg = (int)(d / 100);
        d = deg + (d - deg * 100) / 60.0;
    }
    if (d > limit) {
        return false;
    }
    *out = hemi[0] == 'S' || hemi[0] == 'W' ? -d : d;
    return true;
}

static bool is_either(const char *s, char a, char b)
{
    return (s[0] == a || s[0] == b) && s[1] == '\0';
}

bool gnss_parse_info(char *reply, double *lat, double *lon, uint8_t *sats, float *hdop)
{
    char *p = strstr(reply, "+CGNSSINFO:");
    if (!p) {
        return false;
    }
    p += strlen("+CGNSSINFO:");
    while (*p == ' ') {
        p++;
    }
    p[strcspn(p, "\r\n")] = '\0';
    char *f[MAX_FIELDS];
    int n = 0;
    f[n++] = p;
    for (; *p && n < MAX_FIELDS; p++) {
        if (*p == ',') {
            *p = '\0';
            f[n++] = p + 1;
        }
    }
    if (atoi(f[0]) < 2) {   // 2 = 2D fix, 3 = 3D fix, empty = none
        return false;
    }
    // The SIMCom note has three satellite counts (GPS, GLONASS, BeiDou) before the latitude. Find the
    // latitude by its N/S and E/W letters, so a firmware with one more or fewer count still works.
    int i = 2;
    while (i + 3 < n && !(is_either(f[i + 1], 'N', 'S') && is_either(f[i + 3], 'E', 'W'))) {
        i++;
    }
    double la, lo;
    if (i + 3 >= n || !coord(f[i], f[i + 1], 90.0, &la) || !coord(f[i + 2], f[i + 3], 180.0, &lo) ||
        (la == 0.0 && lo == 0.0)) {
        return false;
    }
    int s = 0;
    for (int k = 1; k < i; k++) {
        s += atoi(f[k]);
    }
    *lat = la;
    *lon = lo;
    *sats = (uint8_t)(s > 255 ? 255 : s);
    *hdop = i + 10 < n ? (float)atof(f[i + 10]) : 0.0f;
    return true;
}
