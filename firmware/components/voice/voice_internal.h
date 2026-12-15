#pragma once

// Shared between the voice sources. Not a public API.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "sdkconfig.h"

// ---- voice.c: messages into the voice task ----
typedef enum {
    VMSG_WS_UP,          // call socket connected
    VMSG_WS_DOWN,        // call socket lost
    VMSG_CALL_RING,      // caregiver calls the watch
    VMSG_CALL_ACCEPT,    // caregiver accepted our call
    VMSG_CALL_END,       // hangup / reject / busy from the other side or the server
} voice_msg_type_t;

void voice_post(voice_msg_type_t type);

// True when the wake word may use the mic (voice idle, nothing playing, DAY mode).
bool voice_ww_may_listen(void);
// Mic ownership between the wake word task (per chunk) and the voice task (whole session).
void voice_mic_lock(void);
void voice_mic_unlock(void);

// Network voice features are possible right now (Wi-Fi transport, watch paired, link up).
bool voice_net_ready(void);
// CONFIG_BINDU_BACKEND_URL (no trailing slash) + path.
void voice_url(char *out, size_t len, const char *path);
// "Bearer <token>" with the runtime device token (sync_get_token); false = not paired.
bool voice_auth(char *out, size_t len);

// ---- voice_http.c ----
typedef enum { AI_ACTION_NONE, AI_ACTION_SOS, AI_ACTION_MEASURE_VITALS } ai_action_t;

// POST /api/v1/voice/ask. On 200 *reply is a PSRAM buffer (caller frees) with the WAV.
// *status = HTTP status (0 = no response). *action is parsed from X-Action (200 and 502).
esp_err_t voice_http_ask(const uint8_t *wav, size_t len, uint8_t **reply, size_t *reply_len,
                         int *status, ai_action_t *action);

// POST /api/v1/pair/audio {hardware_id, secret} (no Authorization). On 200 *wav is a PSRAM
// buffer (caller frees) with the spoken pairing code. *status = HTTP status (0 = no response).
esp_err_t voice_http_pair_audio(const char *hwid, const char *secret, uint8_t **wav, size_t *len,
                                int *status);

// GET /api/v1/voice/prompt/<name> with If-None-Match <etag_in> (may be "").
// 200: body written to `tmp_path`, *etag_out filled; 304: nothing written.
esp_err_t voice_http_prompt(const char *name, const char *etag_in, const char *tmp_path,
                            char *etag_out, size_t etag_len, int *status);

// ---- voice_prompts.c ----
typedef enum {
    PROMPT_SIT_DOWN,
    PROMPT_SOS_SENT,
    PROMPT_FALL_CHECK,
    PROMPT_LOW_BATTERY,
    PROMPT_MISSED_CALL,
    PROMPT_COUNT
} prompt_id_t;

esp_err_t prompts_init(void);
// Plays the cached WAV (blocking). false = not cached / audio off: caller stays silent.
bool prompts_play(prompt_id_t id, volatile bool *abort);

// ---- voice_call.c ----
esp_err_t call_init(void);
void call_poll(void);                       // starts the socket once Wi-Fi is up (voice task)
bool call_connected(void);
esp_err_t call_send_ctrl(const char *type);  // {"type":"<type>"}
esp_err_t call_send_audio(const int16_t *pcm, size_t samples);
void call_audio_reset(bool accept_frames);   // clear the jitter buffer, start/stop taking frames
bool call_pop_frame(int16_t *out);           // one 20 ms frame after prefill, false = none

// ---- call_bridge.c (CONFIG_BINDU_CALL_BRIDGE): modem analog audio <-> watch mic/amp ----
esp_err_t bridge_init(void);
void bridge_start(void);
void bridge_stop(void);
bool bridge_rx_frame(int16_t *out);                          // AUDIO_FRAME_SAMPLES, false = none
void bridge_tx_frame(const int16_t *pcm, size_t samples);

// ---- voice_ww.c (CONFIG_BINDU_WAKEWORD_ENABLE) ----
esp_err_t ww_init(void);
