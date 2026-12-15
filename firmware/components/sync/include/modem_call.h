#pragma once

// Modem voice calls (LTE builds with BINDU_CALL_ENABLE only; implemented in transport_lte.c).
// The sync task owns the modem UART, so requests are queued here and run there; call events
// come back through the handler, called from the sync task (keep it short, e.g. a queue post).
// Audio uses the modem's own mic/speaker pins. UNTESTED on hardware.

#include <stdbool.h>

#define MODEM_CALL_MAX_NUMBERS 5
#define MODEM_CALL_NUMBER_LEN  20

typedef enum {
    MODEM_CALL_EVT_RING,     // allowed caller (caller ID matches a caregiver number) is ringing
    MODEM_CALL_EVT_ACTIVE,   // call connected (our dial answered, or after we answered)
    MODEM_CALL_EVT_END,      // remote hang-up, busy, no answer, missed, or a failed request
} modem_call_evt_t;

typedef enum {
    MODEM_CALL_DIAL,         // dial the first caregiver number
    MODEM_CALL_ANSWER,
    MODEM_CALL_HANGUP,       // also rejects a ringing call
} modem_call_req_t;

typedef void (*modem_call_cb_t)(modem_call_evt_t evt);

void modem_call_set_handler(modem_call_cb_t cb);

// Non-blocking, any task. false = not possible now (modem not registered, or no number to dial).
bool modem_call_request(modem_call_req_t req);

// Registered on the network and at least one caregiver number known.
bool modem_call_available(void);

// Caregiver numbers (dial order); incoming calls ring only from these. Sync task only.
void modem_call_set_numbers(char nums[][MODEM_CALL_NUMBER_LEN], int n);
