#pragma once

// Alert uplink: queues FALL / SOS / FALL_CANCELLED / STRAP_OPEN / STRAP_CLOSED (+ periodic HEARTBEAT) and
// POSTs them to the Bindu backend (/api/v1/events) over Wi-Fi or LTE,
// persisting them in NVS across reboots (not HEARTBEAT) and
// retrying until the backend accepts them. Transport is chosen in menuconfig.
// Owner: Member 1.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

typedef enum {
    SYNC_EVT_FALL,
    SYNC_EVT_SOS,
    SYNC_EVT_FALL_CANCELLED,
    SYNC_EVT_HEARTBEAT,
    SYNC_EVT_STRAP_OPEN,
    SYNC_EVT_STRAP_CLOSED,
    SYNC_EVT_VITALS,        // use sync_report_vitals(); not persisted, dropped when the queue is full
    SYNC_EVT_STANDUP_WARNING, // not persisted (stale after a reboot)
    SYNC_EVT_BATTERY_LOW,   // value = battery %, persisted like an alert
} sync_event_type_t;

esp_err_t sync_init(void);

// Non-blocking: assigns a unique event_id, records time + current mode and
// queues the event for delivery. Safe to call from any task (not from ISR).
esp_err_t sync_report_event(sync_event_type_t type, float value, bool has_value);

// VITALS spot measurement (HR bpm, SpO2 %). Best-effort like HEARTBEAT: not stored
// in NVS, at most 4 queued, refused (ESP_ERR_NO_MEM) when the queue is full of alerts.
esp_err_t sync_report_vitals(int hr_bpm, int spo2_pct);

// Non-blocking: true while the uplink transport is connected (Wi-Fi IP / LTE ready).
bool sync_link_up(void);

// Count of SOS / FALL events the backend has accepted (HTTP 2xx) since boot. Read it before
// queuing an alert; a higher value later means that alert (or a newer one) was delivered.
uint32_t sync_alerts_delivered(void);
// True while an SOS or FALL is still queued (not yet accepted by the backend).
bool sync_alert_pending(void);

// ---- Pairing (see pairing.c) ----
// Device token: a non-empty CONFIG_BINDU_DEVICE_TOKEN always wins (pairing disabled);
// otherwise the token the watch got by pairing (NVS namespace "pair"). Safe from any task,
// also before sync_init().

// Copies the current device token; false (out = "") when the watch is not paired.
bool sync_get_token(char *out, size_t len);
// True when a device token is available (menuconfig or paired).
bool sync_is_paired(void);
// Copies the current unexpired 6-digit pairing code. Callers use it only on success.
bool sync_get_pairing_code(char code[7]);
// Copies the eight-character Bluetooth setup code during provisioning.
bool sync_get_setup_code(char code[9]);
// While unpaired with a live code: copies the 6-digit code, the pairing secret and the
// hardware id (12 lowercase hex) and returns true. Buffers: code[7], secret[48], hwid[13].
bool sync_get_pairing(char code[7], char secret[48], char hwid[13]);
