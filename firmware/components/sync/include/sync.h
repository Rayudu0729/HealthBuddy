#pragma once

// Alert uplink: queues FALL / SOS / FALL_CANCELLED / STRAP_OPEN / STRAP_CLOSED (+ periodic HEARTBEAT) and
// POSTs them to the Bindu backend (/api/v1/events) over Wi-Fi or LTE,
// persisting them in NVS across reboots (not HEARTBEAT) and
// retrying until the backend accepts them. Transport is chosen in menuconfig.
// Owner: Member 1.

#include <stdbool.h>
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
