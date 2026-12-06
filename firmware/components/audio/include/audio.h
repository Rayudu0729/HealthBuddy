#pragma once

// I2S audio: INMP441 mic (RX) + MAX98357A amp (TX) on one full-duplex I2S port with
// shared BCLK / WS, 16 kHz, mono s16 at the API. Pins from the pins Kconfig.
//
// The port is only clocked while someone holds it (audio_acquire / audio_release,
// refcounted) so light sleep still works when nothing plays or listens.
// One mic reader and one speaker writer at a time (the voice module arbitrates).

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

#define AUDIO_SAMPLE_RATE   16000
#define AUDIO_FRAME_SAMPLES 320          // 20 ms
#define AUDIO_WAV_HEADER    44

// Creates the I2S channels (not clocked yet). ESP_ERR_NOT_SUPPORTED when disabled in menuconfig.
esp_err_t audio_init(void);
bool audio_available(void);

// Refcounted: the first acquire enables both channels, the last release disables them.
esp_err_t audio_acquire(void);
void audio_release(void);

// Mic: blocks until `samples` s16 samples (gain + DC removal applied) are read or the
// timeout passes. Returns the number of samples read (0 on error / timeout).
size_t audio_read(int16_t *pcm, size_t samples, uint32_t timeout_ms);

// Speaker: volume applied. Returns ESP_OK when everything was queued to DMA.
esp_err_t audio_write(const int16_t *pcm, size_t samples, uint32_t timeout_ms);

// Plays `ms` of silence (flushes the DMA so the end of a clip is heard).
void audio_write_silence(uint32_t ms);

// Blocking playback (acquires / releases the port). `abort` may be NULL; set it to stop early.
esp_err_t audio_play_pcm(const int16_t *pcm, size_t samples, volatile bool *abort);
esp_err_t audio_play_wav(const uint8_t *wav, size_t len, volatile bool *abort);

// Sine tone, blocking (acquires / releases the port). Used for cues and ring tones.
esp_err_t audio_play_tone(uint16_t hz, uint32_t ms);
// Writes `samples` of a sine into the already-acquired port; *phase keeps continuity.
esp_err_t audio_write_tone(uint16_t hz, size_t samples, uint32_t *phase);

// Speaker volume 0..100 (default from menuconfig).
void audio_set_volume(int pct);
int audio_get_volume(void);

// RMS of a block of s16 samples.
int audio_rms(const int16_t *pcm, size_t samples);

// Canonical 44-byte PCM WAV header (16 kHz mono s16le) for `data_bytes` of samples.
void audio_wav_header(uint8_t hdr[AUDIO_WAV_HEADER], uint32_t data_bytes);

// Finds the PCM data of a 16 kHz mono s16 WAV (walks chunks). false if not that format.
bool audio_wav_parse(const uint8_t *wav, size_t len, const int16_t **pcm, size_t *samples);

#ifdef __cplusplus
}
#endif
