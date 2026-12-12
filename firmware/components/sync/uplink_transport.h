#pragma once

// Transport interface used by sync.c. Exactly one implementation is built:
// transport_wifi.c or transport_lte.c (menuconfig "Uplink transport").

#include <stdbool.h>
#include "esp_err.h"

// Non-blocking setup (drivers, background connect). Called once from sync_init.
esp_err_t uplink_transport_init(void);

// Make sure the link is up. May block (LTE bring-up takes tens of seconds);
// only called from the sync task. Returns true when a POST can be attempted.
bool uplink_transport_connect(void);

// POST a JSON body. *http_status is set when the server answered (any code);
// returns an error when no HTTP response was obtained.
esp_err_t uplink_transport_post(const char *url, const char *bearer_token,
                                const char *body, int *http_status);

// Called once per sync-loop iteration from the sync task (single owner of the modem UART).
// Must be cheap: rate-limits its own work. LTE: polls modem GNSS when it is the GPS source.
void uplink_transport_poll(void);

// Non-blocking: true while the link is up (Wi-Fi has an IP / LTE data session ready).
bool uplink_transport_is_up(void);
