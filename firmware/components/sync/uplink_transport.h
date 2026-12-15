#pragma once

// Transport interface used by sync.c. Exactly one implementation is built:
// transport_wifi.c or transport_lte.c (menuconfig "Uplink transport").

#include <stdbool.h>
#include <stddef.h>
#include "esp_err.h"

// Non-blocking setup (drivers, background connect). Called once from sync_init.
esp_err_t uplink_transport_init(void);

// Make sure the link is up. May block (LTE bring-up takes tens of seconds);
// only called from the sync task. Returns true when a POST can be attempted.
bool uplink_transport_connect(void);

// POST a JSON body. bearer_token NULL = no Authorization header. *http_status is set when
// the server answered (any code); returns an error when no HTTP response was obtained.
// resp (may be NULL) receives up to resp_len - 1 bytes of the response body, 0-terminated.
// LTE: response read via AT+HTTPREAD (untested on hardware).
esp_err_t uplink_transport_request(const char *url, const char *bearer_token, const char *body,
                                   int *http_status, char *resp, size_t resp_len);

// uplink_transport_request() without reading the response body.
static inline esp_err_t uplink_transport_post(const char *url, const char *bearer_token,
                                              const char *body, int *http_status)
{
    return uplink_transport_request(url, bearer_token, body, http_status, NULL, 0);
}

// Called once per sync-loop iteration from the sync task (single owner of the modem UART).
// Must be cheap: rate-limits its own work. LTE: polls modem GNSS when it is the GPS source.
void uplink_transport_poll(void);

// Non-blocking: true while the link is up (Wi-Fi has an IP / LTE data session ready).
bool uplink_transport_is_up(void);

// True when uplink_transport_poll() has something to do now (LTE: modem bytes waiting or a
// queued call request), so the sync task should not sleep through a backoff.
bool uplink_transport_has_work(void);

// sync.c: wakes the sync task early (e.g. a call request was queued). Any task.
void sync_wake(void);
