#pragma once

#include <stdbool.h>
#include <stddef.h>

// A7672S over UART (AT commands). All calls block; use from one task only.

bool modem_start(void);                       // UART, PWRKEY, AT handshake, SIM, network, PDP, GNSS on
bool modem_sms_send(const char *number, const char *text);
bool modem_call_dial(const char *number);
bool modem_call_hangup(void);
// POST JSON to url. Returns the HTTP status (e.g. 201), or 0 when the request did not reach the server.
int modem_http_post(const char *url, const char *bearer, const char *json);
bool modem_gnss_fix(double *lat, double *lon, int *sats);  // AT+CGNSSINFO, true = 2D/3D fix
bool modem_utc_iso(char *out, size_t len);    // network clock as "2026-12-20T10:00:00Z"
int modem_csq(void);                          // 0..31, 99 = unknown, -1 = no reply

// Reads unsolicited lines (RING, +CLIP, NO CARRIER, +CMTI ...) without blocking.
// Answers an incoming call when the caller ID ends with the same 10 digits as `allowed`.
void modem_poll_urc(const char *allowed);
