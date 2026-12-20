// Alert uplink. alerts.c reports FALL / SOS / FALL_CANCELLED (and strap.c
// STRAP_OPEN / STRAP_CLOSED) here; a periodic HEARTBEAT is added. Events wait in
// a small queue, mirrored to NVS (namespace "sync", blob "queue", heartbeats
// excluded) so they survive reboot, and are POSTed one at a
// time to /api/v1/events until the backend answers 2xx (201 new, 200 duplicate).
// event_id is fixed when queued, so retries are idempotent on the backend.
// Only 400/401 drop an event (it can never succeed); anything else retries
// with backoff. The transport (Wi-Fi or LTE) is chosen in menuconfig.
// Device token: menuconfig override or pairing by code (pairing.c). Unpaired, events
// keep queueing and the task runs the pairing requests instead; a 401 with a paired
// token (or the re-pair gesture) clears the token and the queue and pairs again.
// On-demand location: polls the backend for "Locate now" / tracking commands and uploads
// the last GPS fix (location_tick below; contract in backend/API.md).

#include <inttypes.h>
#include <math.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "binduos.h"
#include "sync.h"
#include "power.h"
#include "gps.h"
#include "uplink_transport.h"
#include "pairing.h"
#include "feedback.h"
#include "cJSON.h"
#if CONFIG_BINDU_BLE_SETUP
#include "esp_system.h"
#include "ble_setup.h"
#endif

#if defined(CONFIG_BINDU_UPLINK_LTE) && defined(CONFIG_BINDU_CALL_ENABLE)
#define MODEM_CALLS 1
#else
#define MODEM_CALLS 0
#endif
#if MODEM_CALLS
#include "modem_call.h"
#define CALL_POLL_MS 200   // modem URCs (RING) and call requests are handled within this
#endif

static const char *TAG = "sync";

#define QUEUE_LEN          16
#define BACKOFF_MIN_MS     2000
#define BACKOFF_MAX_MS     60000
#define TIME_SYNC_WAIT_US  (15LL * 1000 * 1000)   // wait this long for SNTP/CCLK before sending anyway
#define VALID_EPOCH_S      1704067200              // 2024-01-01: clock considered set after this

typedef struct {
    sync_event_type_t type;
    bool has_value;
    float value;
    int hr, spo2;           // VITALS only
    int battery;            // HEARTBEAT / BATTERY_LOW: percent, -1 = unknown
    bindu_mode_t mode;
    int64_t mono_us;        // esp_timer time when reported
    int64_t wall_us;        // wall-clock time when known (restored from NVS), else 0
    bool has_loc;           // SOS / FALL with a recent GPS fix
    double lat, lon;
    uint32_t fix_age_s;     // fix age when the event was reported
    char event_id[37];
} pending_t;

// NVS record: heartbeats are never stored, event_id stays stable across reboots.
// SYN2 adds the GPS location; SYN1 blobs (older firmware) are still read on boot.
#define STORE_MAGIC_V1 0x53594e31u   // "SYN1"
#define STORE_MAGIC    0x53594e32u   // "SYN2"
typedef struct {
    uint8_t type;
    uint8_t has_value;
    uint8_t mode;
    uint8_t pad;
    float value;
    int64_t wall_us;
    char event_id[37];
} stored_v1_t;
typedef struct {
    uint32_t magic;
    uint32_t count;
    stored_v1_t ev[QUEUE_LEN];
} store_blob_v1_t;
typedef struct {
    uint8_t type;
    uint8_t has_value;
    uint8_t mode;
    uint8_t has_loc;
    float value;
    int64_t wall_us;
    double lat, lon;
    uint32_t fix_age_s;
    char event_id[37];
} stored_t;
typedef struct {
    uint32_t magic;
    uint32_t count;
    stored_t ev[QUEUE_LEN];
} store_blob_t;

static pending_t s_queue[QUEUE_LEN];
static int s_head, s_count;
static SemaphoreHandle_t s_lock;
static TaskHandle_t s_task;
static uint32_t s_boot_count;
static uint32_t s_seq;
static uint8_t s_mac[6];
static char s_url[160];
static volatile uint32_t s_alerts_delivered;   // SOS/FALL accepted by the backend (display)
static volatile bool s_repair_req;   // BINDU_EVT_REPAIR_REQUEST seen, handled in the sync task

static const char *type_name(sync_event_type_t t)
{
    switch (t) {
    case SYNC_EVT_FALL:           return "FALL";
    case SYNC_EVT_SOS:            return "SOS";
    case SYNC_EVT_FALL_CANCELLED: return "FALL_CANCELLED";
    case SYNC_EVT_HEARTBEAT:      return "HEARTBEAT";
    case SYNC_EVT_STRAP_OPEN:     return "STRAP_OPEN";
    case SYNC_EVT_STRAP_CLOSED:   return "STRAP_CLOSED";
    case SYNC_EVT_VITALS:         return "VITALS";
    case SYNC_EVT_STANDUP_WARNING: return "STANDUP_WARNING";
    case SYNC_EVT_BATTERY_LOW:    return "BATTERY_LOW";
    default:                      return "UNKNOWN";
    }
}

// Boot counter in NVS + per-boot sequence + MAC -> unique RFC 9562 v8 UUID.
static void load_boot_count(void)
{
    nvs_handle_t h;
    uint32_t count = 0;
    if (nvs_open("sync", NVS_READWRITE, &h) == ESP_OK) {
        nvs_get_u32(h, "boot", &count);
        count++;
        if (nvs_set_u32(h, "boot", count) == ESP_OK && nvs_commit(h) == ESP_OK) {
            s_boot_count = count;
        }
        nvs_close(h);
    }
    if (s_boot_count == 0) {
        s_boot_count = esp_random() | 0x80000000u;   // NVS unusable: random, still unique enough
        ESP_LOGW(TAG, "NVS boot counter unavailable, using random %08" PRIx32, s_boot_count);
    }
    esp_read_mac(s_mac, ESP_MAC_WIFI_STA);
}

static void make_event_id(char out[37])
{
    uint32_t seq = ++s_seq;
    snprintf(out, 37, "%08" PRIx32 "-%04" PRIx32 "-8%03" PRIx32 "-%04" PRIx32 "-%02x%02x%02x%02x%02x%02x",
             s_boot_count, (seq >> 12) & 0xffff, seq & 0xfff, 0x8000 | (esp_random() & 0x3fff),
             s_mac[0], s_mac[1], s_mac[2], s_mac[3], s_mac[4], s_mac[5]);
}

static bool clock_valid(void)
{
    return time(NULL) > VALID_EPOCH_S;
}

// HEARTBEAT and VITALS are best-effort: never persisted, never worth evicting an alert for.
static bool is_volatile(sync_event_type_t t)
{
    return t == SYNC_EVT_HEARTBEAT || t == SYNC_EVT_VITALS || t == SYNC_EVT_STANDUP_WARNING;
}

static int64_t now_wall_us(void)
{
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return (int64_t)tv.tv_sec * 1000000 + tv.tv_usec;
}

// Mirror every non-heartbeat entry to NVS. Call with s_lock held after any queue change.
static void persist_locked(void)
{
    static store_blob_t blob;   // ~1 KB, guarded by s_lock; keeps it off the caller's stack
    memset(&blob, 0, sizeof(blob));
    blob.magic = STORE_MAGIC;
    bool valid = clock_valid();
    int64_t wall = valid ? now_wall_us() : 0;
    int64_t mono = esp_timer_get_time();
    for (int i = 0; i < s_count; i++) {
        const pending_t *p = &s_queue[(s_head + i) % QUEUE_LEN];
        if (is_volatile(p->type)) {
            continue;
        }
        stored_t *e = &blob.ev[blob.count++];
        e->type = (uint8_t)p->type;
        e->has_value = p->has_value;
        e->mode = (uint8_t)p->mode;
        e->value = p->value;
        e->has_loc = p->has_loc;
        e->lat = p->lat;
        e->lon = p->lon;
        e->fix_age_s = p->fix_age_s;
        e->wall_us = p->wall_us ? p->wall_us : (valid ? wall - (mono - p->mono_us) : 0);
        memcpy(e->event_id, p->event_id, sizeof(e->event_id));
    }
    nvs_handle_t h;
    if (nvs_open("sync", NVS_READWRITE, &h) != ESP_OK) {
        ESP_LOGW(TAG, "NVS unavailable - queue not persisted");
        return;
    }
    esp_err_t err = ESP_OK;
    if (blob.count == 0) {
        err = nvs_erase_key(h, "queue");
        if (err == ESP_ERR_NVS_NOT_FOUND) {
            err = ESP_OK;
        }
    } else {
        err = nvs_set_blob(h, "queue", &blob, offsetof(store_blob_t, ev) + blob.count * sizeof(stored_t));
    }
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "persisting queue failed (%s)", esp_err_to_name(err));
    }
}

// Boot: reload undelivered events before the uplink task starts.
static void restore_queue(void)
{
    static union {
        store_blob_t v2;
        store_blob_v1_t v1;
    } raw;
    static store_blob_t blob;
    nvs_handle_t h;
    if (nvs_open("sync", NVS_READONLY, &h) != ESP_OK) {
        return;
    }
    size_t len = sizeof(raw);
    esp_err_t err = nvs_get_blob(h, "queue", &raw, &len);
    nvs_close(h);
    bool ok = err == ESP_OK && len >= offsetof(store_blob_t, ev) && raw.v2.count <= QUEUE_LEN;
    if (ok && raw.v2.magic == STORE_MAGIC &&
        len == offsetof(store_blob_t, ev) + raw.v2.count * sizeof(stored_t)) {
        blob = raw.v2;
    } else if (ok && raw.v1.magic == STORE_MAGIC_V1 &&
               len == offsetof(store_blob_v1_t, ev) + raw.v1.count * sizeof(stored_v1_t)) {
        memset(&blob, 0, sizeof(blob));   // SYN1 has no location
        blob.count = raw.v1.count;
        for (uint32_t i = 0; i < blob.count; i++) {
            const stored_v1_t *o = &raw.v1.ev[i];
            stored_t *e = &blob.ev[i];
            e->type = o->type;
            e->has_value = o->has_value;
            e->mode = o->mode;
            e->value = o->value;
            e->wall_us = o->wall_us;
            memcpy(e->event_id, o->event_id, sizeof(e->event_id));
        }
    } else {
        if (err != ESP_ERR_NVS_NOT_FOUND) {
            ESP_LOGW(TAG, "stored queue unusable (%s) - ignored", esp_err_to_name(err));
        }
        return;
    }
    for (uint32_t i = 0; i < blob.count; i++) {
        const stored_t *e = &blob.ev[i];
        if (e->type > SYNC_EVT_BATTERY_LOW || is_volatile((sync_event_type_t)e->type) ||
            memchr(e->event_id, 0, sizeof(e->event_id)) == NULL) {
            continue;
        }
        pending_t p = {
            .type = (sync_event_type_t)e->type,
            .has_value = e->has_value,
            .value = e->value,
            .mode = (bindu_mode_t)e->mode,
            .mono_us = esp_timer_get_time(),
            .wall_us = e->wall_us,
            .has_loc = e->has_loc,
            .lat = e->lat,
            .lon = e->lon,
            .fix_age_s = e->fix_age_s,
        };
        memcpy(p.event_id, e->event_id, sizeof(p.event_id));
        s_queue[(s_head + s_count) % QUEUE_LEN] = p;
        s_count++;
        ESP_LOGW(TAG, "restored %s %s from NVS", type_name(p.type), p.event_id);
    }
}

static int count_type_locked(sync_event_type_t t)
{
    int n = 0;
    for (int i = 0; i < s_count; i++) {
        if (s_queue[(s_head + i) % QUEUE_LEN].type == t) {
            n++;
        }
    }
    return n;
}

static void remove_at_locked(int idx)
{
    for (int i = idx; i < s_count - 1; i++) {
        s_queue[(s_head + i) % QUEUE_LEN] = s_queue[(s_head + i + 1) % QUEUE_LEN];
    }
    s_count--;
}

#define MAX_QUEUED_VITALS 4

static esp_err_t queue_event(pending_t *p)
{
    if (s_lock == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    p->mode = bindu_get_mode();
    p->mono_us = esp_timer_get_time();
    if (p->type == SYNC_EVT_HEARTBEAT || p->type == SYNC_EVT_BATTERY_LOW) {
        p->battery = (p->type == SYNC_EVT_BATTERY_LOW && p->has_value) ? (int)p->value : power_get_battery_pct();
    }
#ifdef CONFIG_BINDU_GPS_ENABLE
    gps_fix_t fix;
    if ((p->type == SYNC_EVT_SOS || p->type == SYNC_EVT_FALL) && gps_get_last_fix(&fix) &&
        fix.age_s < CONFIG_BINDU_GPS_MAX_FIX_AGE_S) {
        p->has_loc = true;
        p->lat = fix.lat;
        p->lon = fix.lon;
        p->fix_age_s = fix.age_s;
    }
#endif

    esp_err_t err = ESP_OK;
    xSemaphoreTake(s_lock, portMAX_DELAY);
    if (p->type == SYNC_EVT_HEARTBEAT && (count_type_locked(SYNC_EVT_HEARTBEAT) > 0 || s_count == QUEUE_LEN)) {
        err = ESP_ERR_INVALID_STATE;   // one heartbeat in flight is enough; never evict alerts
    } else if (p->type == SYNC_EVT_VITALS &&
               (count_type_locked(SYNC_EVT_VITALS) >= MAX_QUEUED_VITALS || s_count == QUEUE_LEN)) {
        err = ESP_ERR_NO_MEM;          // alerts take priority over vitals
    } else {
        if (s_count == QUEUE_LEN) {
            // Full of alerts: prefer evicting a best-effort entry (none expected here), else the oldest.
            int victim = 0;
            for (int i = 0; i < s_count; i++) {
                if (is_volatile(s_queue[(s_head + i) % QUEUE_LEN].type)) {
                    victim = i;
                    break;
                }
            }
            const pending_t *v = &s_queue[(s_head + victim) % QUEUE_LEN];
            ESP_LOGE(TAG, "queue full - dropping %s %s", type_name(v->type), v->event_id);
            remove_at_locked(victim);
        }
        make_event_id(p->event_id);
        s_queue[(s_head + s_count) % QUEUE_LEN] = *p;
        s_count++;
        if (!is_volatile(p->type)) {
            persist_locked();
        }
    }
    xSemaphoreGive(s_lock);

    if (err == ESP_OK) {
        if (p->type != SYNC_EVT_HEARTBEAT) {
            ESP_LOGW(TAG, "queued %s %s (mode %s)", type_name(p->type), p->event_id, bindu_mode_name(p->mode));
        }
        if ((p->type == SYNC_EVT_SOS || p->type == SYNC_EVT_FALL) && !sync_is_paired()) {
            // Safety: nobody can be alerted. Say so locally; delivered only after pairing.
            ESP_LOGE(TAG, "not paired - %s is local only, the family is NOT alerted (kept queued until paired)",
                     type_name(p->type));
            feedback_play(FEEDBACK_NOT_PAIRED);
        }
        xTaskNotifyGive(s_task);
    }
    return err;
}

esp_err_t sync_report_event(sync_event_type_t type, float value, bool has_value)
{
    pending_t p = {
        .type = type,
        .has_value = has_value && isfinite(value),
        .value = value,
        .battery = -1,
    };
    return queue_event(&p);
}

esp_err_t sync_report_vitals(int hr_bpm, int spo2_pct)
{
    pending_t p = { .type = SYNC_EVT_VITALS, .hr = hr_bpm, .spo2 = spo2_pct, .battery = -1 };
    return queue_event(&p);
}

static bool peek_head(pending_t *out)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool any = s_count > 0;
    if (any) {
        *out = s_queue[s_head];
    }
    xSemaphoreGive(s_lock);
    return any;
}

static void pop_head(const char *event_id)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    // Head may have been evicted by a full queue while we were posting.
    if (s_count > 0 && strcmp(s_queue[s_head].event_id, event_id) == 0) {
        bool stored = !is_volatile(s_queue[s_head].type);
        s_head = (s_head + 1) % QUEUE_LEN;
        s_count--;
        if (stored) {
            persist_locked();
        }
    }
    xSemaphoreGive(s_lock);
}

static void build_body(const pending_t *p, char *buf, size_t len)
{
    // Wall time of the event = now - (time since it was reported).
    int64_t wall_us = p->wall_us ? p->wall_us : now_wall_us() - (esp_timer_get_time() - p->mono_us);
    time_t secs = (time_t)(wall_us / 1000000);
    struct tm tm;
    gmtime_r(&secs, &tm);
    char ts[32];
    size_t n = strftime(ts, sizeof(ts), "%Y-%m-%dT%H:%M:%S", &tm);
    snprintf(ts + n, sizeof(ts) - n, ".%03dZ", (int)((wall_us / 1000) % 1000));

    char value[160] = "";
    if (p->type == SYNC_EVT_VITALS) {
        // {"type":"VITALS","value":<hr>,"hr":<bpm>,"spo2":<pct>,...}
        snprintf(value, sizeof(value), ",\"value\":%d,\"hr\":%d,\"spo2\":%d", p->hr, p->hr, p->spo2);
    } else if (p->has_value) {
        snprintf(value, sizeof(value), ",\"value\":%.2f", p->value);
    }
    if (p->battery >= 0 && (p->type == SYNC_EVT_HEARTBEAT || p->type == SYNC_EVT_BATTERY_LOW)) {
        size_t vl = strlen(value);
        snprintf(value + vl, sizeof(value) - vl, ",\"battery\":%d", p->battery);
    }
    if (p->has_loc) {
        size_t vl = strlen(value);
        snprintf(value + vl, sizeof(value) - vl, ",\"lat\":%.6f,\"lon\":%.6f,\"fix_age_s\":%" PRIu32,
                 p->lat, p->lon, p->fix_age_s);
    }
    char dev_id[48];
    pairing_device_id(dev_id, sizeof(dev_id));
    snprintf(buf, len,
             "{\"device_id\":\"%s\",\"event_id\":\"%s\",\"type\":\"%s\"%s,\"ts\":\"%s\",\"mode\":\"%s\"}",
             dev_id, p->event_id, type_name(p->type), value, ts, bindu_mode_name(p->mode));
}

// Unpair: queued events belonged to the old pairing and can never be delivered with its token.
static void drop_queue(const char *why)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (int i = 0; i < s_count; i++) {
        const pending_t *q = &s_queue[(s_head + i) % QUEUE_LEN];
        if (!is_volatile(q->type)) {
            ESP_LOGE(TAG, "%s %s dropped (%s)", type_name(q->type), q->event_id, why);
        }
    }
    s_head = 0;
    s_count = 0;
    persist_locked();
    xSemaphoreGive(s_lock);
}

static void on_repair_request(const bindu_event_t *evt, void *ctx)
{
    s_repair_req = true;
    if (s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

void sync_wake(void)
{
    if (s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

#if MODEM_CALLS
// Caregiver numbers for modem calls: POST /api/v1/device/call-numbers -> {"numbers":[...]}.
// Mirrored to NVS ("sync" / "callnums", comma-separated) so calls work after a reboot before
// the backend is reachable; cleared when the watch is unpaired. Never logged (personal data).
static char s_nums_token[72];   // token the numbers belong to ("" = none fetched)
static int64_t s_nums_next_us;
static bool s_nums_cleared;

static int split_numbers(const char *csv, char nums[][MODEM_CALL_NUMBER_LEN])
{
    int n = 0;
    while (*csv && n < MODEM_CALL_MAX_NUMBERS) {
        size_t k = strcspn(csv, ",");
        if (k > 0 && k < MODEM_CALL_NUMBER_LEN) {
            memcpy(nums[n], csv, k);
            nums[n][k] = '\0';
            n++;
        }
        csv += k;
        if (*csv == ',') {
            csv++;
        }
    }
    return n;
}

static void store_call_numbers(const char *csv)
{
    nvs_handle_t h;
    if (nvs_open("sync", NVS_READWRITE, &h) == ESP_OK) {
        if (csv[0]) {
            nvs_set_str(h, "callnums", csv);
        } else {
            nvs_erase_key(h, "callnums");
        }
        nvs_commit(h);
        nvs_close(h);
    }
}

static void load_call_numbers(void)
{
    nvs_handle_t h;
    char csv[MODEM_CALL_MAX_NUMBERS * MODEM_CALL_NUMBER_LEN + MODEM_CALL_MAX_NUMBERS] = "";
    size_t len = sizeof(csv);
    if (nvs_open("sync", NVS_READONLY, &h) == ESP_OK) {
        if (nvs_get_str(h, "callnums", csv, &len) != ESP_OK) {
            csv[0] = '\0';
        }
        nvs_close(h);
    }
    char nums[MODEM_CALL_MAX_NUMBERS][MODEM_CALL_NUMBER_LEN];
    int n = split_numbers(csv, nums);
    modem_call_set_numbers(nums, n);
    ESP_LOGI(TAG, "%d caregiver call number(s) from NVS", n);
}

static void call_numbers_tick(bool paired, const char *token)
{
    if (!paired) {
        if (!s_nums_cleared) {   // never ring for, or dial, a previous owner's family
            modem_call_set_numbers(NULL, 0);
            store_call_numbers("");
            s_nums_token[0] = '\0';
            s_nums_cleared = true;
        }
        return;
    }
    s_nums_cleared = false;
    int64_t now = esp_timer_get_time();
    bool new_token = strcmp(token, s_nums_token) != 0;
    if ((!new_token && now < s_nums_next_us) || !uplink_transport_is_up()) {
        return;
    }
    s_nums_next_us = now + 60LL * 1000000;   // retry interval after a failure

    char url[160];
    char resp[320];
    int status = 0;
    pairing_url(url, sizeof(url), "/api/v1/device/call-numbers");
    esp_err_t err = uplink_transport_request(url, token, "{}", &status, resp, sizeof(resp));
    if (err != ESP_OK || status != 200) {
        ESP_LOGW(TAG, "call numbers not fetched (%s, HTTP %d) - retry in 60 s", esp_err_to_name(err), status);
        return;
    }
    cJSON *root = cJSON_Parse(resp);
    const cJSON *arr = root ? cJSON_GetObjectItemCaseSensitive(root, "numbers") : NULL;
    if (!cJSON_IsArray(arr)) {
        ESP_LOGW(TAG, "call numbers: bad reply");
        cJSON_Delete(root);
        return;
    }
    char nums[MODEM_CALL_MAX_NUMBERS][MODEM_CALL_NUMBER_LEN];
    char csv[MODEM_CALL_MAX_NUMBERS * MODEM_CALL_NUMBER_LEN + MODEM_CALL_MAX_NUMBERS] = "";
    int n = 0;
    const cJSON *it;
    cJSON_ArrayForEach(it, arr) {
        if (n < MODEM_CALL_MAX_NUMBERS && cJSON_IsString(it) && it->valuestring[0] &&
            strlen(it->valuestring) < MODEM_CALL_NUMBER_LEN && !strchr(it->valuestring, ',')) {
            strlcpy(nums[n], it->valuestring, MODEM_CALL_NUMBER_LEN);
            if (n > 0) {
                strlcat(csv, ",", sizeof(csv));
            }
            strlcat(csv, nums[n], sizeof(csv));
            n++;
        }
    }
    cJSON_Delete(root);
    modem_call_set_numbers(nums, n);
    store_call_numbers(csv);
    strlcpy(s_nums_token, token, sizeof(s_nums_token));
    s_nums_next_us = now + (int64_t)CONFIG_BINDU_CALL_NUMBERS_REFRESH_S * 1000000;
    ESP_LOGI(TAG, "%d caregiver call number(s) from the backend%s", n, n ? "" : " - modem calls off");
}
#endif

#if CONFIG_BINDU_LOCATE_POLL_S > 0
// ---- On-demand location ("Locate now" / live tracking from the caregiver app) ----
// The watch polls POST /api/v1/device/location/poll -> {"locate":bool,"track":{"interval_s","remaining_s"}|null}
// and answers with POST /api/v1/device/location (same reply plus "stored"). Uses only the
// link that is already up (never brings it up for this) and the last stored GPS fix (no extra
// GPS power-up). UNTESTED on hardware.
#define LOC_POLL_US ((int64_t)CONFIG_BINDU_LOCATE_POLL_S * 1000000)
static char s_loc_poll_url[160];
static char s_loc_url[160];
static int64_t s_loc_next_poll_us;
static bool s_loc_locate;              // backend wants one fix now
static uint32_t s_track_interval_s;    // 0 = not tracking
static int64_t s_track_until_us;
static int64_t s_track_next_us;

static void loc_apply(const char *resp, int64_t now)
{
    cJSON *root = cJSON_Parse(resp);
    if (root == NULL) {
        ESP_LOGW(TAG, "location: bad reply");
        return;
    }
    s_loc_locate = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(root, "locate"));
    const cJSON *tr = cJSON_GetObjectItemCaseSensitive(root, "track");
    const cJSON *iv = cJSON_IsObject(tr) ? cJSON_GetObjectItemCaseSensitive(tr, "interval_s") : NULL;
    const cJSON *rem = cJSON_IsObject(tr) ? cJSON_GetObjectItemCaseSensitive(tr, "remaining_s") : NULL;
    if (cJSON_IsNumber(iv) && cJSON_IsNumber(rem) && iv->valueint > 0 && rem->valueint > 0) {
        if (s_track_interval_s == 0) {
            ESP_LOGI(TAG, "location tracking started (every %d s for %d s)", iv->valueint, rem->valueint);
            s_track_next_us = now;   // first fix right away
        }
        s_track_interval_s = (uint32_t)iv->valueint;
        s_track_until_us = now + (int64_t)rem->valueint * 1000000;
    } else if (s_track_interval_s) {
        ESP_LOGI(TAG, "location tracking stopped");
        s_track_interval_s = 0;
    }
    cJSON_Delete(root);
}

// Location upload body: the last fix (any age up to a day), else "no_fix" / "disabled".
static void loc_body(const char *reason, char *buf, size_t len)
{
#ifdef CONFIG_BINDU_GPS_ENABLE
    gps_fix_t fix;
    if (gps_get_last_fix(&fix) && fix.age_s <= 86400) {
        int n = snprintf(buf, len, "{\"reason\":\"%s\",\"status\":\"fix\",\"lat\":%.6f,\"lon\":%.6f,\"fix_age_s\":%" PRIu32,
                         reason, fix.lat, fix.lon, fix.age_s);
        if (n > 0 && (size_t)n < len && fix.sats > 0 && fix.sats <= 99) {
            n += snprintf(buf + n, len - n, ",\"sats\":%u", (unsigned)fix.sats);
        }
        if (n > 0 && (size_t)n < len && fix.hdop > 0.0f && fix.hdop <= 99.9f) {
            n += snprintf(buf + n, len - n, ",\"hdop\":%.1f", fix.hdop);
        }
        if (n > 0 && (size_t)n < len) {
            snprintf(buf + n, len - n, "}");
        }
        return;
    }
    snprintf(buf, len, "{\"reason\":\"%s\",\"status\":\"no_fix\"}", reason);
#else
    snprintf(buf, len, "{\"reason\":\"%s\",\"status\":\"disabled\"}", reason);
#endif
}

// Sync task, only when no alert is queued (alerts always go first). Returns ms until it is due again.
static uint32_t location_tick(bool paired, const char *token)
{
    int64_t now = esp_timer_get_time();
    if (!paired) {
        s_loc_locate = false;
        s_track_interval_s = 0;
        s_loc_next_poll_us = now;   // poll soon after pairing
        return UINT32_MAX;
    }
    if (s_track_interval_s && now >= s_track_until_us) {
        ESP_LOGI(TAG, "location tracking ended (session time over)");
        s_track_interval_s = 0;
    }
    const char *reason = s_loc_locate ? "locate"
                       : (s_track_interval_s && now >= s_track_next_us) ? "track" : NULL;
    if (reason != NULL || now >= s_loc_next_poll_us) {
        s_loc_next_poll_us = now + LOC_POLL_US;   // any reply carries the commands
        if (uplink_transport_is_up()) {
            char body[192];
            char resp[256];
            int status = 0;
            if (reason != NULL) {
                loc_body(reason, body, sizeof(body));
            }
            esp_err_t err = uplink_transport_request(reason ? s_loc_url : s_loc_poll_url, token,
                                                     reason ? body : "{}", &status, resp, sizeof(resp));
            if (err == ESP_OK && (status == 200 || status == 201)) {
                if (reason != NULL) {
                    ESP_LOGI(TAG, "location (%s) sent (HTTP %d)", reason, status);
                }
                loc_apply(resp, now);
            } else {
                ESP_LOGW(TAG, "location %s failed (%s, HTTP %d)", reason ? reason : "poll", esp_err_to_name(err), status);
            }
        }
        // One answer per locate request (a new one arrives with the next poll); next track fix one interval on.
        if (reason != NULL && reason[0] == 'l') {
            s_loc_locate = false;
        }
        if (reason != NULL && reason[0] == 't' && s_track_interval_s) {
            s_track_next_us = now + (int64_t)s_track_interval_s * 1000000;
        }
    }
    int64_t next = s_loc_next_poll_us;
    if (s_loc_locate) {
        next = now;
    } else if (s_track_interval_s && s_track_next_us < next) {
        next = s_track_next_us;
    }
    int64_t ms = (next - now) / 1000;
    return ms > 0 ? (uint32_t)ms : 0;
}
#endif

// Sync task: CANCEL held for BINDU_REPAIR_HOLD_S.
static void handle_repair(void)
{
    if (pairing_kconfig_token()) {
        ESP_LOGW(TAG, "re-pair ignored: device token is set in menuconfig");
        return;
    }
    if (sync_is_paired()) {
        if (uplink_transport_connect()) {
            pairing_release();   // best effort; the backend also revokes on unpair
        }
        pairing_forget("re-pair requested");
        drop_queue("re-pair");
    } else {
        pairing_forget("new code requested");
    }
#if CONFIG_BINDU_BLE_SETUP
    if (ble_setup_start() == ESP_ERR_NOT_SUPPORTED) {
        // BT memory was freed after the last setup; BLE only comes back after a reboot,
        // which starts BLE setup because the watch is now unpaired (queue persists in NVS).
        ESP_LOGW(TAG, "restarting into BLE setup");
        vTaskDelay(pdMS_TO_TICKS(1500));   // let the re-pair buzz finish
        esp_restart();
    }
#endif
}

static void sync_task(void *arg)
{
    const int64_t hb_period_us = (int64_t)CONFIG_BINDU_HEARTBEAT_S * 1000000;
    int64_t next_hb_us = esp_timer_get_time() + 5LL * 1000000;   // first heartbeat soon after boot
    int64_t link_up_since = -1;
    uint32_t backoff_ms = 0;
    char body[384];

    char token[72];

    for (;;) {
        if (s_repair_req) {
            s_repair_req = false;
            handle_repair();
        }
        bool paired = sync_get_token(token, sizeof(token));

        int64_t now = esp_timer_get_time();
        if (hb_period_us > 0 && now >= next_hb_us) {
            next_hb_us = now + hb_period_us;
            if (paired && bindu_get_mode() != BINDU_MODE_SAFETY) {   // unpaired: no heartbeats
                sync_report_event(SYNC_EVT_HEARTBEAT, 0.0f, false);
            }
        }

        uplink_transport_poll();
#if MODEM_CALLS
        call_numbers_tick(paired, token);
#endif

        pending_t p;
        uint32_t wait_ms = 1000;
        if (!paired) {
            // Events keep queueing (and persisting); they go out once the watch is paired.
            if (!uplink_transport_connect()) {
                link_up_since = -1;
                wait_ms = 2000;
            } else {
                wait_ms = pairing_tick();
                if (wait_ms > 1000) {
                    wait_ms = 1000;   // stay responsive to the re-pair gesture and new events
                }
            }
            backoff_ms = 0;
        } else if (peek_head(&p)) {
            if (!uplink_transport_connect()) {
                link_up_since = -1;
                wait_ms = 2000;
            } else {
                if (link_up_since < 0) {
                    link_up_since = esp_timer_get_time();
                }
                if (!clock_valid() && esp_timer_get_time() - link_up_since < TIME_SYNC_WAIT_US) {
                    wait_ms = 500;   // give SNTP / network time a moment so ts is real
                } else {
                    if (!clock_valid()) {
                        ESP_LOGW(TAG, "clock not set - sending %s with unsynced ts", p.event_id);
                    }
                    build_body(&p, body, sizeof(body));
                    int status = 0;
                    esp_err_t err = uplink_transport_post(s_url, token, body, &status);
                    if (err == ESP_OK && status >= 200 && status < 300) {
                        if (p.type == SYNC_EVT_HEARTBEAT || p.type == SYNC_EVT_VITALS) {
                            ESP_LOGD(TAG, "%s ok (%d)", type_name(p.type), status);
                        } else {
                            ESP_LOGW(TAG, "%s %s delivered (HTTP %d%s)", type_name(p.type), p.event_id,
                                     status, status == 200 ? ", duplicate" : "");
                        }
                        pop_head(p.event_id);
                        if (p.type == SYNC_EVT_SOS || p.type == SYNC_EVT_FALL) {
                            s_alerts_delivered++;
                        }
                        backoff_ms = 0;
                        wait_ms = 0;
                    } else if (err == ESP_OK && status == 401 && !pairing_kconfig_token()) {
                        // Paired token revoked (watch removed in the app, or re-paired elsewhere).
                        ESP_LOGE(TAG, "%s %s rejected (HTTP 401) - device token revoked, pairing again",
                                 type_name(p.type), p.event_id);
                        pairing_forget("backend answered 401");
                        drop_queue("token revoked");
                        feedback_play(FEEDBACK_NOT_PAIRED);
                        backoff_ms = 0;
                        wait_ms = 0;
                    } else if (err == ESP_OK && (status == 400 || status == 401)) {
                        ESP_LOGE(TAG, "%s %s rejected (HTTP %d%s) - dropped", type_name(p.type), p.event_id,
                                 status, status == 401 ? ", check device token" : ", bad body");
                        pop_head(p.event_id);
                        backoff_ms = 0;
                        wait_ms = 0;
                    } else {
                        backoff_ms = backoff_ms ? backoff_ms * 2 : BACKOFF_MIN_MS;
                        if (backoff_ms > BACKOFF_MAX_MS) {
                            backoff_ms = BACKOFF_MAX_MS;
                        }
                        ESP_LOGW(TAG, "%s %s not delivered (%s, HTTP %d) - retry in %" PRIu32 " ms",
                                 type_name(p.type), p.event_id, esp_err_to_name(err), status, backoff_ms);
                        wait_ms = backoff_ms;
                    }
                }
            }
        } else if (hb_period_us > 0) {
            int64_t until_hb_ms = (next_hb_us - esp_timer_get_time()) / 1000;
            wait_ms = until_hb_ms > 0 ? (uint32_t)until_hb_ms : 0;
        } else {
            wait_ms = 60000;
        }

#if CONFIG_BINDU_LOCATE_POLL_S > 0
        if (!paired || !peek_head(&p)) {   // alerts always go first
            uint32_t loc_ms = location_tick(paired, token);
            if (wait_ms > loc_ms) {
                wait_ms = loc_ms;
            }
        }
#endif
#if defined(CONFIG_BINDU_GPS_SOURCE_MODEM) && defined(CONFIG_BINDU_UPLINK_LTE)
        if (wait_ms > CONFIG_BINDU_GPS_MODEM_POLL_S * 1000U) {
            wait_ms = CONFIG_BINDU_GPS_MODEM_POLL_S * 1000U;   // wake for the next GNSS poll
        }
#endif
        if (wait_ms > 0) {
            // A new alert wakes us early, except during backoff of a failing head.
            // Modem calls: the modem is polled every CALL_POLL_MS meanwhile (RING, call requests).
            int64_t end = esp_timer_get_time() + (int64_t)wait_ms * 1000;
            do {
                int64_t left_ms = (end - esp_timer_get_time()) / 1000;
                if (left_ms < 1) {
                    left_ms = 1;
                }
#if MODEM_CALLS
                if (left_ms > CALL_POLL_MS) {
                    left_ms = CALL_POLL_MS;
                }
#endif
                TickType_t ticks = pdMS_TO_TICKS(left_ms);
                bool woke = ulTaskNotifyTake(pdTRUE, ticks ? ticks : 1) > 0;
                if (woke && backoff_ms == 0) {
                    break;
                }
#if MODEM_CALLS
                if (uplink_transport_has_work()) {
                    uplink_transport_poll();
                }
#endif
            } while (esp_timer_get_time() < end);
        }
    }
}

bool sync_get_setup_code(char code[9])
{
#if CONFIG_BINDU_BLE_SETUP && !defined(CONFIG_BINDU_UPLINK_LTE)
    return ble_setup_get_code(code);
#else
    (void)code;
    return false;
#endif
}

bool sync_link_up(void)
{
    return uplink_transport_is_up();
}

uint32_t sync_alerts_delivered(void)
{
    return s_alerts_delivered;
}

bool sync_alert_pending(void)
{
    if (!s_lock) {
        return false;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool any = count_type_locked(SYNC_EVT_SOS) > 0 || count_type_locked(SYNC_EVT_FALL) > 0;
    xSemaphoreGive(s_lock);
    return any;
}

esp_err_t sync_init(void)
{
    pairing_load();   // NVS init (idempotent; voice may already have asked for the token)
    load_boot_count();

    pairing_url(s_url, sizeof(s_url), "/api/v1/events");
#if CONFIG_BINDU_LOCATE_POLL_S > 0
    pairing_url(s_loc_poll_url, sizeof(s_loc_poll_url), "/api/v1/device/location/poll");
    pairing_url(s_loc_url, sizeof(s_loc_url), "/api/v1/device/location");
#endif
    if (pairing_kconfig_token()) {
        ESP_LOGW(TAG, "device token from menuconfig - pairing by code disabled");
    } else if (!sync_is_paired()) {
        ESP_LOGW(TAG, "not paired - the watch will ask for a pairing code once the link is up");
    }
    bindu_subscribe(BINDU_EVT_REPAIR_REQUEST, on_repair_request, NULL);

    s_lock = xSemaphoreCreateMutex();
    if (s_lock == NULL) {
        return ESP_ERR_NO_MEM;
    }
    restore_queue();   // before the uplink task exists, so no locking needed
    esp_err_t err = uplink_transport_init();
    if (err != ESP_OK) {
        // Not fatal: alerts stay queued and local feedback keeps working.
        ESP_LOGE(TAG, "transport init failed (%s) - alerts will only be queued", esp_err_to_name(err));
    }
#if MODEM_CALLS
    if (sync_is_paired()) {
        load_call_numbers();
    }
#endif

    // TLS handshakes need a large stack; runs on the network core at low priority.
    BaseType_t ok = xTaskCreatePinnedToCore(sync_task, "sync", 8192, NULL,
                                            BINDU_PRIO_SYNC, &s_task, BINDU_CORE_NET);
    if (ok != pdPASS) {
        return ESP_ERR_NO_MEM;
    }
    char dev_id[48];
    pairing_device_id(dev_id, sizeof(dev_id));
    ESP_LOGI(TAG, "uplink -> %s as %s (boot %" PRIu32 ")", s_url, dev_id, s_boot_count);
    return ESP_OK;
}
