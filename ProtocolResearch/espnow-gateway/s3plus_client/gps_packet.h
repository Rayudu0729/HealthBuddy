// gps_packet.h — shared ESP-NOW packet format for the GPS link.
// Keep this file IDENTICAL in esp32_gps_sender/ and s3plus_receiver/
// (Arduino only compiles files inside each sketch folder).
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define BINDU_GPS_MAGIC   0xB1
#define BINDU_GPS_VERSION 1

// flags
#define GPS_FLAG_MODEM_OK  0x01  // modem answered AT
#define GPS_FLAG_GNSS_ON   0x02  // AT+CGNSSPWR=1 accepted
#define GPS_FLAG_FIX_VALID 0x04  // lat/lon fields below are a real fix

typedef struct __attribute__((packed)) {
  uint8_t  magic;           // BINDU_GPS_MAGIC
  uint8_t  version;         // BINDU_GPS_VERSION
  uint8_t  flags;           // GPS_FLAG_*
  int8_t   signal_dbm;      // from AT+CSQ, 0 = unknown
  uint32_t seq;             // increments every packet
  uint32_t uptime_ms;       // sender millis()
  int32_t  lat_e7;          // degrees * 1e7, valid only with GPS_FLAG_FIX_VALID
  int32_t  lon_e7;          // degrees * 1e7
  int32_t  alt_cm;          // metres * 100
  uint16_t speed_kmh_x10;   // km/h * 10
  uint16_t course_deg_x10;  // degrees * 10
  uint32_t utc_date;        // ddmmyy, 0 = unknown
  uint32_t utc_hhmmss;      // hhmmss, 0 = unknown
  uint16_t crc;             // CRC16-CCITT of all bytes before this field
} BinduGpsPacket;

// ESP-NOW payload limit is 250 bytes (v1).
typedef char bindu_gps_packet_size_check[(sizeof(BinduGpsPacket) <= 250) ? 1 : -1];

static inline uint16_t gps_crc16(const uint8_t *data, size_t len) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= (uint16_t)data[i] << 8;
    for (int b = 0; b < 8; b++) crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
  }
  return crc;
}

static inline void gps_packet_seal(BinduGpsPacket *p) {
  p->magic = BINDU_GPS_MAGIC;
  p->version = BINDU_GPS_VERSION;
  p->crc = gps_crc16((const uint8_t *)p, offsetof(BinduGpsPacket, crc));
}

static inline int gps_packet_valid(const BinduGpsPacket *p) {
  return p->magic == BINDU_GPS_MAGIC && p->version == BINDU_GPS_VERSION &&
         p->crc == gps_crc16((const uint8_t *)p, offsetof(BinduGpsPacket, crc));
}

// ---- AT+CGPSINFO parsing (SIMCom A76xx, e.g. A7672S) ----
// Reply: +CGPSINFO: <lat>,<N/S>,<lon>,<E/W>,<date ddmmyy>,<UTC hhmmss.s>,<alt m>,<speed knots>,<course>
// No fix: +CGPSINFO: ,,,,,,,,
// lat/lon are normally ddmm.mmmmmm / dddmm.mmmmmm; some firmware prints decimal degrees,
// so a value with fewer than 4 digits before the '.' is taken as decimal degrees.

typedef struct {
  int    valid;
  double lat, lon;     // decimal degrees, signed
  double alt_m;
  double speed_kmh;
  double course_deg;
  uint32_t date_ddmmyy;
  uint32_t time_hhmmss;
} GpsFix;

static inline double gps_coord_to_deg(const char *s) {
  const char *dot = strchr(s, '.');
  size_t int_digits = dot ? (size_t)(dot - s) : strlen(s);
  double v = atof(s);
  if (int_digits < 4) return v;              // already decimal degrees
  int deg = (int)(v / 100.0);
  return deg + (v - deg * 100.0) / 60.0;     // ddmm.mmmm -> degrees
}

// Returns 1 if a +CGPSINFO line was found (fix may still be invalid), 0 otherwise.
static inline int gps_parse_cgpsinfo(const char *reply, GpsFix *out) {
  memset(out, 0, sizeof(*out));
  const char *p = strstr(reply, "+CGPSINFO:");
  if (!p) return 0;
  p += strlen("+CGPSINFO:");
  while (*p == ' ') p++;

  char f[9][20];
  memset(f, 0, sizeof(f));
  for (int i = 0; i < 9; i++) {
    size_t n = 0;
    while (*p && *p != ',' && *p != '\r' && *p != '\n') {
      if (n + 1 < sizeof(f[i])) f[i][n++] = *p;
      p++;
    }
    if (*p == ',') p++;
    else break;
  }

  if (!f[0][0] || !f[2][0] || !f[1][0] || !f[3][0]) return 1;  // no fix

  out->lat = gps_coord_to_deg(f[0]) * (f[1][0] == 'S' ? -1.0 : 1.0);
  out->lon = gps_coord_to_deg(f[2]) * (f[3][0] == 'W' ? -1.0 : 1.0);
  if (out->lat < -90 || out->lat > 90 || out->lon < -180 || out->lon > 180) return 1;  // junk, treat as no fix

  out->date_ddmmyy = (uint32_t)strtoul(f[4], NULL, 10);
  out->time_hhmmss = (uint32_t)atof(f[5]);
  out->alt_m = atof(f[6]);
  out->speed_kmh = atof(f[7]) * 1.852;
  out->course_deg = atof(f[8]);
  out->valid = 1;
  return 1;
}
