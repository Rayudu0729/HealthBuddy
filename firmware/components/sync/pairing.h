#pragma once

// Private to the sync component: device token store + pairing state machine (pairing.c).

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// Loads the token (menuconfig or NVS "pair") once and initialises NVS. Idempotent, any task.
void pairing_load(void);
// True when the token comes from CONFIG_BINDU_DEVICE_TOKEN (pairing disabled).
bool pairing_kconfig_token(void);
// Device id for event bodies and logs (menuconfig id or the one returned by pairing).
void pairing_device_id(char *out, size_t len);
// Clears the stored token (NVS + RAM); the next pairing_tick() starts a new code.
void pairing_forget(const char *why);
// Sync task only, unpaired, link up: runs at most one pairing request when due.
// Returns how long the caller may sleep (ms); 0 right after pairing finished.
uint32_t pairing_tick(void);
// Best-effort POST /pair/release with the current token (sync task, link up).
void pairing_release(void);
// Pairing state for BLE setup ("bindu-pair" endpoint). Any task.
typedef enum { PAIRING_NONE, PAIRING_CODE, PAIRING_PAIRED, PAIRING_ERROR } pairing_state_t;
// code (7 bytes) and *expires_in_s are filled only for PAIRING_CODE.
pairing_state_t pairing_state(char code[7], int *expires_in_s);
// Builds CONFIG_BINDU_BACKEND_URL (no trailing slash) + path.
void pairing_url(char *out, size_t len, const char *path);
