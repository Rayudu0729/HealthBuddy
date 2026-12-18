// Voice: spoken prompts, AI assistant (hold-to-talk / wake word) and live caregiver calls.
//
// One voice task on the safety core owns the speaker and the mic sessions and runs a small
// state machine; everything else (bus events, button edges, call socket messages) reaches it
// through one queue. Blocking work (the /voice/ask round trip, clip playback) runs inline in
// that task; a call-button press or an incoming ring aborts a playing clip.
//
// Call / AI button (BINDU_EVT_CALL_BUTTON edges from the buttons module):
//   idle:     hold >= BINDU_AI_MIN_HOLD_MS = talk to the assistant (release sends, max
//             BINDU_AI_MAX_RECORD_S); three short taps (each within BINDU_AI_DOUBLE_TAP_MS) = talk
//             to the assistant, listening until the wearer stops speaking; two short taps = call
//             the caregiver, placed once BINDU_AI_DOUBLE_TAP_MS passes with no third tap
//   ringing:  press = accept
//   dialing / in call: press = hang up
// SOS and CANCEL keep their own meaning (buttons / alerts modules).
// Pairing: BINDU_EVT_PAIR_CODE (and CANCEL while unpaired) says the pairing code. SAFETY: an
// SOS while unpaired never plays "sos_sent"; it plays the error tone and logs "local only".

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "sdkconfig.h"
#include "binduos.h"
#include "audio.h"
#include "feedback.h"
#include "display.h"
#include "sync.h"
#include "vitals.h"
#include "voice.h"
#include "voice_internal.h"

static const char *TAG = "voice";

#define MAX_REC_SAMPLES   ((size_t)CONFIG_BINDU_AI_MAX_RECORD_S * AUDIO_SAMPLE_RATE)
#define MIN_SEND_SAMPLES  (AUDIO_SAMPLE_RATE / 4)   // < 0.25 s is not worth a round trip
#define PROMPT_MAX_AGE_US (10 * 1000000LL)          // skip prompts for stale events
#define FALL_PROMPT_GAP_US (15 * 1000000LL)

typedef enum {
    ST_IDLE,
    ST_RECORDING,
    ST_THINKING,      // /voice/ask in flight
    ST_SPEAKING,      // reply or prompt playing
    ST_WAIT_VITALS,   // X-Action measure_vitals: waiting to resend the question
    ST_RING_IN,       // caregiver is calling
    ST_DIALING,       // we called, waiting for accept
    ST_IN_CALL,
} vstate_t;

static const char *const STATE_NAMES[] = {
    "IDLE", "RECORDING", "THINKING", "SPEAKING", "WAIT_VITALS", "RING_IN", "DIALING", "IN_CALL",
};

typedef enum { REC_HOLD, REC_VAD } rec_mode_t;

typedef struct {
    bool is_bus;          // true = bindu event, false = voice_msg_type_t
    int id;
    float value;
    int64_t t_us;
} qitem_t;

static QueueHandle_t s_queue;
static SemaphoreHandle_t s_mic;
static volatile vstate_t s_state = ST_IDLE;
static volatile bool s_abort;        // stops a playing clip
static volatile bool s_playing;

// Recording: WAV header + samples, one PSRAM buffer so it uploads without copying.
static uint8_t *s_rec;
static int16_t *s_pcm;
static size_t s_rec_n;
static rec_mode_t s_rec_mode;
static bool s_vad_speech;
static int64_t s_vad_last_voice_us, s_rec_start_us;

// Button gesture state.
static bool s_btn_held;               // press started the current hold recording
static int64_t s_press_us, s_last_tap_us;
static int s_taps;                 // short taps in the current run
static int64_t s_dial_at_us;       // double-tap call waiting for a possible third tap (0 = none)
static int64_t s_think_start_us = -1, s_think_end_us = -1;   // presses in here are dropped

// AI follow-up.
static bool s_resent;
static int64_t s_vitals_t0_us, s_vitals_deadline_us;

// Call.
static int64_t s_call_deadline_us, s_ring_start_us, s_duck_until_us;
static uint32_t s_tone_pos, s_tone_phase;
static bool s_audio_held;             // audio_acquire() held for the ring/dial/call session

static int64_t s_last_fall_prompt_us = -FALL_PROMPT_GAP_US;

// ---------------------------------------------------------------- helpers

static void set_state(vstate_t st)
{
    if (s_state != st) {
        ESP_LOGI(TAG, "%s -> %s", STATE_NAMES[s_state], STATE_NAMES[st]);
        bool was_call = s_state == ST_RING_IN || s_state == ST_DIALING || s_state == ST_IN_CALL;
        s_state = st;
        if (st == ST_RING_IN) {
            display_show_call(DISPLAY_CALL_INCOMING);
        } else if (st == ST_DIALING) {
            display_show_call(DISPLAY_CALL_DIALING);
        } else if (st == ST_IN_CALL) {
            display_show_call(DISPLAY_CALL_ACTIVE);
        } else if (was_call) {
            display_show_call(DISPLAY_CALL_NONE);
        }
    }
}

void voice_mic_lock(void)
{
    xSemaphoreTake(s_mic, portMAX_DELAY);
}

void voice_mic_unlock(void)
{
    xSemaphoreGive(s_mic);
}

bool voice_ww_may_listen(void)
{
    return s_state == ST_IDLE && !s_playing && bindu_get_mode() == BINDU_MODE_DAY;
}

bool voice_net_ready(void)
{
#if defined(CONFIG_BINDU_UPLINK_WIFI) || defined(CONFIG_BINDU_LTE_PPP)   // PPP: IP over LTE
    return sync_is_paired() && sync_link_up();
#else
    return false;   // LTE: voice and calls are Wi-Fi-only for now
#endif
}

void voice_url(char *out, size_t len, const char *path)
{
    const char *base = CONFIG_BINDU_BACKEND_URL;
    size_t n = strlen(base);
    while (n > 0 && base[n - 1] == '/') {
        n--;
    }
    snprintf(out, len, "%.*s%s", (int)n, base, path);
}

bool voice_auth(char *out, size_t len)
{
    char token[72];
    bool ok = sync_get_token(token, sizeof(token));
    snprintf(out, len, "Bearer %s", token);
    return ok;
}

void voice_post(voice_msg_type_t type)
{
    qitem_t it = { .is_bus = false, .id = type, .t_us = esp_timer_get_time() };
    if (type == VMSG_CALL_RING) {
        s_abort = true;   // an incoming call stops a playing clip
    }
    if (s_queue == NULL || xQueueSend(s_queue, &it, 0) != pdTRUE) {
        ESP_LOGW(TAG, "queue full - dropped msg %d", type);
    }
}

static void on_event(const bindu_event_t *evt, void *ctx)
{
    if (evt->id == BINDU_EVT_CALL_BUTTON && evt->value > 0.5f && s_state == ST_SPEAKING) {
        s_abort = true;   // barge-in: the press is handled once playback stops
    }
    qitem_t it = { .is_bus = true, .id = evt->id, .value = evt->value, .t_us = evt->timestamp_us };
    if (xQueueSend(s_queue, &it, 0) != pdTRUE) {
        ESP_LOGW(TAG, "queue full - dropped %s", bindu_event_name(evt->id));
    }
}

static bool lte_build_says_no(const char *what)
{
#if defined(CONFIG_BINDU_UPLINK_LTE) && !defined(CONFIG_BINDU_LTE_PPP)   // PPP: HTTP works over LTE
    ESP_LOGW(TAG, "%s is Wi-Fi-only for now (uplink transport is LTE) - not available", what);
    return true;
#else
    return false;
#endif
}

static void error_cue(void)
{
    s_playing = true;
    audio_play_tone(330, 150);
    vTaskDelay(pdMS_TO_TICKS(80));
    audio_play_tone(250, 250);
    s_playing = false;
}

// Plays a clip with the state set to SPEAKING; returns to `back`. Aborted by s_abort.
static void play_wav(const uint8_t *wav, size_t len, vstate_t back)
{
    set_state(ST_SPEAKING);
    s_abort = false;
    s_playing = true;
    audio_play_wav(wav, len, &s_abort);
    s_playing = false;
    if (s_abort) {
        ESP_LOGI(TAG, "playback interrupted");
    }
    set_state(back);
}

static void play_prompt(prompt_id_t id, int64_t evt_us)
{
    if (s_state != ST_IDLE && s_state != ST_WAIT_VITALS) {
        ESP_LOGI(TAG, "prompt %d skipped (busy: %s)", id, STATE_NAMES[s_state]);
        return;
    }
    if (esp_timer_get_time() - evt_us > PROMPT_MAX_AGE_US) {
        ESP_LOGI(TAG, "prompt %d skipped (stale event)", id);
        return;
    }
    vstate_t back = s_state;
    set_state(ST_SPEAKING);
    s_abort = false;
    s_playing = true;
    prompts_play(id, &s_abort);   // not cached: silent, the buzzer/haptic cue already played
    s_playing = false;
    set_state(back);
}

// Unpaired: say the pairing code (backend TTS, English) or, without speaker / Wi-Fi / on
// error, beep it (feedback_play_digits). Untested on hardware.
static void say_pair_code(void)
{
    char code[7], secret[48], hwid[13];
    if (!sync_get_pairing(code, secret, hwid)) {
        return;
    }
    if (s_state != ST_IDLE) {
        ESP_LOGI(TAG, "pairing code not spoken (busy: %s)", STATE_NAMES[s_state]);
        return;
    }
#ifdef CONFIG_BINDU_UPLINK_WIFI
    if (audio_available() && sync_link_up()) {
        uint8_t *wav = NULL;
        size_t len = 0;
        int status = 0;
        esp_err_t err = voice_http_pair_audio(hwid, secret, &wav, &len, &status);
        if (err == ESP_OK && status == 200 && wav != NULL) {
            play_wav(wav, len, ST_IDLE);
            free(wav);
            return;
        }
        free(wav);
        ESP_LOGW(TAG, "spoken pairing code unavailable (%s, HTTP %d) - beeping the digits",
                 esp_err_to_name(err), status);
    }
#endif
    feedback_play_digits(code);
}

// ---------------------------------------------------------------- AI assistant

static bool start_recording(rec_mode_t mode)
{
    if (!audio_available() || s_rec == NULL) {
        ESP_LOGW(TAG, "no audio hardware / buffer - assistant unavailable");
        return false;
    }
    if (mode == REC_VAD) {
        s_playing = true;
        audio_play_tone(880, 120);   // "listening" cue; the button gives a haptic click instead
        s_playing = false;
    } else {
        feedback_play(FEEDBACK_VOICE_LISTEN);
    }
    set_state(ST_RECORDING);   // first: the wake word task stops taking the mic
    voice_mic_lock();
    if (audio_acquire() != ESP_OK) {
        voice_mic_unlock();
        set_state(ST_IDLE);
        return false;
    }
    s_rec_mode = mode;
    s_rec_n = 0;
    s_vad_speech = false;
    s_rec_start_us = s_vad_last_voice_us = esp_timer_get_time();
    return true;
}

static void stop_recording(void)
{
    audio_release();
    voice_mic_unlock();
    set_state(ST_IDLE);
}

static void ai_round(void);

static void finish_recording(bool send)
{
    stop_recording();
    s_btn_held = false;
    if (!send) {
        return;
    }
    if (s_rec_n < MIN_SEND_SAMPLES) {
        ESP_LOGI(TAG, "recording too short (%u samples) - dropped", (unsigned)s_rec_n);
        return;
    }
    ESP_LOGI(TAG, "recorded %.1f s", (double)s_rec_n / AUDIO_SAMPLE_RATE);
    s_resent = false;
    ai_round();
}

static void ai_round(void)
{
    if (lte_build_says_no("AI assistant")) {
        error_cue();
        return;
    }
    if (!voice_net_ready()) {
        ESP_LOGW(TAG, "AI assistant: no Wi-Fi / backend token - not sent");
        error_cue();
        return;
    }
    audio_wav_header(s_rec, (uint32_t)(s_rec_n * 2));
    set_state(ST_THINKING);
    s_think_start_us = esp_timer_get_time();
    s_think_end_us = INT64_MAX;

    uint8_t *reply = NULL;
    size_t reply_len = 0;
    int status = 0;
    ai_action_t action = AI_ACTION_NONE;
    esp_err_t err = voice_http_ask(s_rec, AUDIO_WAV_HEADER + s_rec_n * 2, &reply, &reply_len, &status, &action);
    s_think_end_us = esp_timer_get_time();
    ESP_LOGI(TAG, "/voice/ask -> %s, HTTP %d, action %d, reply %u bytes (%lld ms)", esp_err_to_name(err),
             status, action, (unsigned)reply_len, (s_think_end_us - s_think_start_us) / 1000);
    set_state(ST_IDLE);

    if (reply != NULL) {
        play_wav(reply, reply_len, ST_IDLE);
        free(reply);
    } else {
        error_cue();   // 502 / 5xx / network: local "try again" cue
    }

    switch (action) {
    case AI_ACTION_SOS:
        ESP_LOGW(TAG, "assistant: X-Action sos -> raising SOS");
        bindu_publish(BINDU_EVT_SOS_BUTTON, 0);   // same path as the SOS button
        break;
    case AI_ACTION_MEASURE_VITALS:
        if (s_resent) {
            ESP_LOGI(TAG, "assistant asked for vitals again - not resending twice");
            break;
        }
        s_resent = true;
        if (vitals_measure_now() == ESP_OK) {
            ESP_LOGI(TAG, "assistant: measuring vitals, will ask again");
            s_vitals_t0_us = esp_timer_get_time();
            s_vitals_deadline_us = s_vitals_t0_us + (int64_t)CONFIG_BINDU_AI_VITALS_WAIT_S * 1000000;
            set_state(ST_WAIT_VITALS);
        } else {
            ESP_LOGW(TAG, "vitals unavailable - asking again with the last reading");
            ai_round();
        }
        break;
    default:
        break;
    }
}

static void vitals_tick(void)
{
    int hr, spo2;
    int64_t age_s;
    int64_t now = esp_timer_get_time();
    bool fresh = vitals_get_latest(&hr, &spo2, &age_s) && (now - s_vitals_t0_us) > (age_s + 1) * 1000000;
    if (fresh || now >= s_vitals_deadline_us) {
        ESP_LOGI(TAG, "vitals %s - resending the question", fresh ? "measured" : "timed out");
        set_state(ST_IDLE);
        ai_round();
    }
}

static void rec_tick(void)
{
    size_t want = MAX_REC_SAMPLES - s_rec_n;
    if (want > AUDIO_FRAME_SAMPLES) {
        want = AUDIO_FRAME_SAMPLES;
    }
    size_t n = audio_read(s_pcm + s_rec_n, want, 100);
    int64_t now = esp_timer_get_time();
    if (n > 0 && s_rec_mode == REC_VAD) {
        if (audio_rms(s_pcm + s_rec_n, n) > CONFIG_BINDU_VAD_THRESHOLD) {
            s_vad_speech = true;
            s_vad_last_voice_us = now;
        }
    }
    s_rec_n += n;

    if (s_rec_n >= MAX_REC_SAMPLES) {
        ESP_LOGI(TAG, "max recording length reached - sending");
        finish_recording(true);
    } else if (s_rec_mode == REC_VAD) {
        if (s_vad_speech && now - s_vad_last_voice_us > CONFIG_BINDU_VAD_SILENCE_MS * 1000LL) {
            finish_recording(true);
        } else if (!s_vad_speech && now - s_rec_start_us > CONFIG_BINDU_VAD_NO_SPEECH_MS * 1000LL) {
            ESP_LOGI(TAG, "no speech (wake word / triple-tap) - cancelled");
            finish_recording(false);
        }
    }
}

// ---------------------------------------------------------------- calls

static void call_session_audio(bool on)
{
    if (on && !s_audio_held) {
        s_audio_held = audio_acquire() == ESP_OK;
    } else if (!on && s_audio_held) {
        audio_write_silence(150);   // flush the DMA ring so the call does not end with a click
        audio_release();
        s_audio_held = false;
    }
}

static void start_dial(void)
{
#ifndef CONFIG_BINDU_CALL_ENABLE
    ESP_LOGW(TAG, "calls disabled in menuconfig");
    error_cue();
    return;
#endif
    if (!audio_available()) {
        ESP_LOGW(TAG, "no audio hardware - cannot call");
        return;
    }
    if (call_send_ctrl("call") != ESP_OK) {
        ESP_LOGW(TAG, "call link not ready - cannot call caregiver");
        error_cue();
        return;
    }
    call_audio_reset(false);
    s_call_deadline_us = esp_timer_get_time() + (int64_t)CONFIG_BINDU_CALL_LOCAL_TIMEOUT_S * 1000000;
    s_tone_pos = s_tone_phase = 0;
    set_state(ST_DIALING);
    call_session_audio(true);
}

static void start_ringing(void)
{
    if (s_state == ST_RECORDING) {
        finish_recording(false);   // the caregiver wins over a half-spoken question
    }
    if (s_state != ST_IDLE && s_state != ST_WAIT_VITALS) {
        ESP_LOGW(TAG, "ring while %s - busy", STATE_NAMES[s_state]);
        call_send_ctrl("busy");
        return;
    }
    if (!audio_available()) {
        ESP_LOGW(TAG, "incoming call but no audio hardware - busy");
        call_send_ctrl("busy");
        return;
    }
    int64_t now = esp_timer_get_time();
    s_ring_start_us = now;
    s_call_deadline_us = now + (int64_t)CONFIG_BINDU_CALL_LOCAL_TIMEOUT_S * 1000000;
    s_tone_pos = s_tone_phase = 0;
    set_state(ST_RING_IN);
    call_session_audio(true);
}

static void start_call_audio(void)
{
    call_session_audio(true);
    voice_mic_lock();
    call_audio_reset(true);
    s_duck_until_us = 0;
    set_state(ST_IN_CALL);
    ESP_LOGW(TAG, "call active");
}

static void end_call(const char *why)
{
    ESP_LOGW(TAG, "call ended (%s)", why);
    if (s_state == ST_IN_CALL) {
        call_audio_reset(false);
        voice_mic_unlock();
    }
    call_session_audio(false);
    set_state(ST_IDLE);
    s_playing = true;
    audio_play_tone(480, 250);
    s_playing = false;
}

// 20 ms of ring / ringback cadence into the speaker (the I2S DMA paces the loop).
static void tone_tick(void)
{
    uint32_t ms = (s_tone_pos / (AUDIO_SAMPLE_RATE / 1000));
    uint16_t hz = 0;
    if (s_state == ST_RING_IN) {
        uint32_t c = ms % 3000;   // two 400 ms bursts every 3 s + haptic buzz
        if (c == 0) {
            feedback_play(FEEDBACK_CALL_RING);
        }
        hz = (c < 400 || (c >= 600 && c < 1000)) ? 880 : 0;
    } else {
        hz = (ms % 4000) < 1000 ? 440 : 0;   // ringback: 1 s on, 3 s off
    }
    if (hz) {
        audio_write_tone(hz, AUDIO_FRAME_SAMPLES, &s_tone_phase);
    } else {
        audio_write(NULL, AUDIO_FRAME_SAMPLES, 100);
    }
    s_tone_pos += AUDIO_FRAME_SAMPLES;

    int64_t now = esp_timer_get_time();
#if CONFIG_BINDU_CALL_ENABLE && CONFIG_BINDU_CALL_AUTO_ANSWER_ALERT_S > 0
    if (s_state == ST_RING_IN && bindu_get_mode() == BINDU_MODE_ALERT &&
        now - s_ring_start_us > CONFIG_BINDU_CALL_AUTO_ANSWER_ALERT_S * 1000000LL) {
        ESP_LOGW(TAG, "ALERT mode: auto-answering the caregiver");
        if (call_send_ctrl("accept") == ESP_OK) {
            start_call_audio();
        } else {
            end_call("socket lost");
        }
        return;
    }
#endif
    if (now > s_call_deadline_us) {
        bool missed = s_state == ST_RING_IN;
        call_send_ctrl("hangup");
        end_call("local timeout");
        if (missed) {
            bindu_publish(BINDU_EVT_MISSED_CALL, 0);   // alerts: feedback; voice: prompt
        }
    }
}

static void call_tick(void)
{
    int16_t mic[AUDIO_FRAME_SAMPLES];
    int16_t spk[AUDIO_FRAME_SAMPLES];
    size_t n = audio_read(mic, AUDIO_FRAME_SAMPLES, 100);
    int64_t now = esp_timer_get_time();

    if (call_pop_frame(spk)) {
#if CONFIG_BINDU_CALL_ENABLE
        if (CONFIG_BINDU_CALL_DUCK_THRESHOLD > 0 &&
            audio_rms(spk, AUDIO_FRAME_SAMPLES) > CONFIG_BINDU_CALL_DUCK_THRESHOLD) {
            s_duck_until_us = now + CONFIG_BINDU_CALL_DUCK_HANG_MS * 1000LL;
        }
#endif
#ifdef CONFIG_BINDU_CALL_RX_GAIN_PCT
        // After the duck check: boosted background noise must not mute the wearer.
        for (int i = 0; i < AUDIO_FRAME_SAMPLES; i++) {
            int32_t v = (int32_t)spk[i] * CONFIG_BINDU_CALL_RX_GAIN_PCT / 100;
            spk[i] = (int16_t)(v > 32767 ? 32767 : (v < -32768 ? -32768 : v));
        }
#endif
        audio_write(spk, AUDIO_FRAME_SAMPLES, 40);
    } else {
        audio_write(NULL, AUDIO_FRAME_SAMPLES, 40);   // keep TX latency constant
    }

    if (n == AUDIO_FRAME_SAMPLES) {
#if CONFIG_BINDU_CALL_ENABLE
        if (now < s_duck_until_us) {   // far end talking: duck the mic so it does not echo
            for (size_t i = 0; i < n; i++) {
                mic[i] = (int16_t)((int32_t)mic[i] * CONFIG_BINDU_CALL_DUCK_PCT / 100);
            }
        }
#endif
        call_send_audio(mic, n);
    }
}

// ---------------------------------------------------------------- dispatch

static void clear_taps(void)
{
    s_taps = 0;
    s_last_tap_us = 0;
    s_dial_at_us = 0;
}

// A short tap pressed at press_us, released at release_us. 2 taps arm the caregiver call,
// a 3rd within the window starts the assistant instead.
static void on_tap(int64_t press_us, int64_t release_us)
{
    const int64_t win = CONFIG_BINDU_AI_DOUBLE_TAP_MS * 1000LL;
    s_taps = (s_last_tap_us && press_us - s_last_tap_us < win) ? s_taps + 1 : 1;
    s_last_tap_us = release_us;
    if (s_taps >= 3) {
        clear_taps();
        ESP_LOGI(TAG, "triple-tap -> listening");
        start_recording(REC_VAD);
    } else if (s_taps == 2) {
        s_dial_at_us = release_us + win;
    }
}

// Called from the idle loop: place the double-tap call once no third tap came.
static void dial_tick(void)
{
    int64_t now = esp_timer_get_time();
    if (s_dial_at_us == 0 || now < s_dial_at_us) {
        return;
    }
    // Not idle (or the loop was busy, e.g. a ring came in): drop it rather than call much later.
    bool fire = s_state == ST_IDLE && now - s_dial_at_us < 1000000;
    clear_taps();
    if (fire) {
        ESP_LOGI(TAG, "double-tap -> calling caregiver");
        start_dial();
    }
}

static void handle_button(bool pressed, int64_t t_us)
{
    if (t_us >= s_think_start_us && t_us <= s_think_end_us) {
        return;   // pressed while waiting for the assistant
    }
    switch (s_state) {
    case ST_RING_IN:
        if (pressed) {
            if (call_send_ctrl("accept") == ESP_OK) {
                start_call_audio();
            } else {
                end_call("socket lost");
            }
        }
        break;
    case ST_DIALING:
    case ST_IN_CALL:
        if (pressed) {
            call_send_ctrl("hangup");
            end_call("hung up by wearer");
        }
        break;
    case ST_WAIT_VITALS:
    case ST_IDLE:
        if (pressed) {
            if (s_state == ST_WAIT_VITALS) {
                ESP_LOGI(TAG, "new question - pending vitals follow-up dropped");
                set_state(ST_IDLE);
            }
            s_press_us = t_us;
            s_btn_held = start_recording(REC_HOLD);
            if (!s_btn_held) {
                // No audio: still count taps (a double-tap reports why calling fails).
                on_tap(t_us, t_us);
            }
        }
        break;
    case ST_RECORDING:
        if (s_rec_mode == REC_VAD) {
            if (pressed) {
                finish_recording(true);   // press during a wake-word question = send now
            }
        } else if (!pressed && s_btn_held) {
            int64_t held_ms = (t_us - s_press_us) / 1000;
            if (held_ms < CONFIG_BINDU_AI_MIN_HOLD_MS) {
                finish_recording(false);
                on_tap(s_press_us, t_us);
            } else {
                clear_taps();   // a hold after taps is a question, not a call
                finish_recording(true);
            }
        }
        break;
    default:
        break;
    }
}

static void handle_msg(voice_msg_type_t m)
{
    switch (m) {
    case VMSG_CALL_RING:
        start_ringing();
        break;
    case VMSG_CALL_ACCEPT:
        if (s_state == ST_DIALING) {
            start_call_audio();
        }
        break;
    case VMSG_CALL_END:
        if (s_state == ST_RING_IN || s_state == ST_DIALING || s_state == ST_IN_CALL) {
            bool missed = s_state == ST_RING_IN;   // caregiver gave up / backend ring timeout
            end_call("remote");
            if (missed) {
                bindu_publish(BINDU_EVT_MISSED_CALL, 0);
            }
        }
        break;
    case VMSG_WS_DOWN:
        if (s_state == ST_RING_IN || s_state == ST_DIALING || s_state == ST_IN_CALL) {
            end_call("socket lost");
        }
        break;
    default:
        break;
    }
}

static void handle_bus(const qitem_t *it)
{
    switch (it->id) {
    case BINDU_EVT_CALL_BUTTON:
        handle_button(it->value > 0.5f, it->t_us);
        break;
    case BINDU_EVT_STANDUP_WARNING:
        play_prompt(PROMPT_SIT_DOWN, it->t_us);
        break;
    case BINDU_EVT_FALL:
        if (it->t_us - s_last_fall_prompt_us > FALL_PROMPT_GAP_US) {
            s_last_fall_prompt_us = it->t_us;
            play_prompt(PROMPT_FALL_CHECK, it->t_us);
        }
        break;
    case BINDU_EVT_SOS_SENT:
        if (!sync_is_paired()) {
            // SAFETY: nobody can be alerted - never say "help is on the way".
            ESP_LOGE(TAG, "not paired - SOS is local only, the family is NOT alerted");
            if (s_state == ST_IDLE || s_state == ST_WAIT_VITALS) {
                error_cue();
            }
            break;
        }
        // SOS wins over a call: the alert is already queued; free the speaker for the prompt.
        if (s_state == ST_RING_IN || s_state == ST_DIALING || s_state == ST_IN_CALL) {
            call_send_ctrl("hangup");
            end_call("SOS");
        }
        play_prompt(PROMPT_SOS_SENT, it->t_us);
        break;
    case BINDU_EVT_PAIR_CODE:
        say_pair_code();
        break;
    case BINDU_EVT_CANCEL:
        if (!sync_is_paired() && bindu_get_mode() != BINDU_MODE_ALERT &&
            esp_timer_get_time() - it->t_us < 2000000) {
            say_pair_code();   // replay on request
        }
        break;
    case BINDU_EVT_LOW_BATTERY:
        play_prompt(PROMPT_LOW_BATTERY, it->t_us);
        break;
    case BINDU_EVT_MISSED_CALL:
        play_prompt(PROMPT_MISSED_CALL, it->t_us);
        break;
    case BINDU_EVT_WAKE_WORD:
        if (s_state == ST_IDLE && bindu_get_mode() == BINDU_MODE_DAY &&
            esp_timer_get_time() - it->t_us < 2000000) {
            ESP_LOGI(TAG, "wake word -> listening");
            start_recording(REC_VAD);
        }
        break;
    default:
        break;
    }
}

static void voice_task(void *arg)
{
    qitem_t it;
    for (;;) {
        TickType_t wait;
        switch (s_state) {
        case ST_RECORDING:
        case ST_RING_IN:
        case ST_DIALING:
        case ST_IN_CALL:
            wait = 0;                      // the audio tick below blocks ~20 ms
            break;
        case ST_WAIT_VITALS:
            wait = pdMS_TO_TICKS(250);
            break;
        default:
            wait = pdMS_TO_TICKS(s_dial_at_us ? 20 : 1000);   // pending double-tap call: check often
            break;
        }
        if (xQueueReceive(s_queue, &it, wait) == pdTRUE) {
            if (it.is_bus) {
                handle_bus(&it);
            } else {
                handle_msg((voice_msg_type_t)it.id);
            }
            continue;   // drain the queue before the next audio tick
        }
        switch (s_state) {
        case ST_RECORDING:
            rec_tick();
            break;
        case ST_RING_IN:
        case ST_DIALING:
            tone_tick();
            break;
        case ST_IN_CALL:
            call_tick();
            break;
        case ST_WAIT_VITALS:
            vitals_tick();
            break;
        default:
            dial_tick();
            call_poll();   // opens the call socket once Wi-Fi is up
            break;
        }
    }
}

esp_err_t voice_init(void)
{
    s_queue = xQueueCreate(16, sizeof(qitem_t));
    s_mic = xSemaphoreCreateMutex();
    if (s_queue == NULL || s_mic == NULL) {
        return ESP_ERR_NO_MEM;
    }

    esp_err_t err = audio_init();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "audio unavailable (%s) - prompts, assistant and calls off", esp_err_to_name(err));
    } else {
        size_t bytes = AUDIO_WAV_HEADER + MAX_REC_SAMPLES * 2;
        s_rec = heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (s_rec == NULL) {
            ESP_LOGE(TAG, "no PSRAM for a %u byte recording buffer - assistant off", (unsigned)bytes);
        } else {
            s_pcm = (int16_t *)(s_rec + AUDIO_WAV_HEADER);
        }
    }

#if defined(CONFIG_BINDU_UPLINK_LTE) && !defined(CONFIG_BINDU_LTE_PPP)   // PPP: both work over LTE
    ESP_LOGW(TAG, "LTE transport: AI assistant and prompt download are Wi-Fi-only (disabled); "
                  "calls go through the modem");
#endif

    ESP_ERROR_CHECK(prompts_init());
    ESP_ERROR_CHECK(call_init());

    bindu_subscribe(BINDU_EVT_STANDUP_WARNING, on_event, NULL);
    bindu_subscribe(BINDU_EVT_FALL, on_event, NULL);
    bindu_subscribe(BINDU_EVT_SOS_SENT, on_event, NULL);
    bindu_subscribe(BINDU_EVT_LOW_BATTERY, on_event, NULL);
    bindu_subscribe(BINDU_EVT_MISSED_CALL, on_event, NULL);
    bindu_subscribe(BINDU_EVT_WAKE_WORD, on_event, NULL);
    bindu_subscribe(BINDU_EVT_CALL_BUTTON, on_event, NULL);
    bindu_subscribe(BINDU_EVT_PAIR_CODE, on_event, NULL);
    bindu_subscribe(BINDU_EVT_CANCEL, on_event, NULL);   // unpaired: replay the pairing code

    BaseType_t ok = xTaskCreatePinnedToCore(voice_task, "voice", 8192, NULL,
                                            BINDU_PRIO_VOICE, NULL, BINDU_CORE_SAFETY);
    if (ok != pdPASS) {
        return ESP_ERR_NO_MEM;
    }

#ifdef CONFIG_BINDU_WAKEWORD_ENABLE
    if (audio_available()) {
        err = ww_init();
        if (err != ESP_OK) {
            ESP_LOGE(TAG, "wake word unavailable: %s", esp_err_to_name(err));
        }
    }
#endif
    return ESP_OK;
}
