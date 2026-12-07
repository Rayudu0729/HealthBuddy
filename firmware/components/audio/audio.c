// I2S full-duplex audio for the INMP441 mic and the MAX98357A amp.
//
// One I2S port (I2S_NUM_0, master) drives the shared BCLK / WS. Both channels use
// 32-bit Philips slots at 16 kHz (BCLK = 64 x fs = 1.024 MHz):
//   RX: INMP441 (L/R pin to GND = left slot), 24-bit data MSB-aligned in the 32-bit
//       slot -> DC blocker + gain -> s16.
//   TX: MAX98357A, mono data duplicated to both slots, so the amp's default
//       (L+R)/2 mix (SD pin via the breakout's 1M pull-up) plays it at full level.
// DMA: CONFIG_BINDU_AUDIO_DMA_DESC x 20 ms per channel in internal RAM; TX auto-clears
// so an underrun plays silence instead of repeating the last buffer.

#include <math.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_log.h"
#include "sdkconfig.h"
#include "audio.h"
#include "power.h"

static const char *TAG = "audio";

static int s_volume = 70;

int audio_rms(const int16_t *pcm, size_t samples)
{
    if (samples == 0) {
        return 0;
    }
    uint64_t acc = 0;
    for (size_t i = 0; i < samples; i++) {
        acc += (int32_t)pcm[i] * pcm[i];
    }
    return (int)sqrtf((float)(acc / samples));
}

static void put_le16(uint8_t *p, uint16_t v)
{
    p[0] = v & 0xff;
    p[1] = v >> 8;
}

static void put_le32(uint8_t *p, uint32_t v)
{
    p[0] = v & 0xff;
    p[1] = (v >> 8) & 0xff;
    p[2] = (v >> 16) & 0xff;
    p[3] = v >> 24;
}

static uint32_t get_le32(const uint8_t *p)
{
    return p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24);
}

static uint16_t get_le16(const uint8_t *p)
{
    return p[0] | (p[1] << 8);
}

void audio_wav_header(uint8_t h[AUDIO_WAV_HEADER], uint32_t data_bytes)
{
    memcpy(h, "RIFF", 4);
    put_le32(h + 4, 36 + data_bytes);
    memcpy(h + 8, "WAVEfmt ", 8);
    put_le32(h + 16, 16);                       // fmt chunk size
    put_le16(h + 20, 1);                        // PCM
    put_le16(h + 22, 1);                        // mono
    put_le32(h + 24, AUDIO_SAMPLE_RATE);
    put_le32(h + 28, AUDIO_SAMPLE_RATE * 2);    // byte rate
    put_le16(h + 32, 2);                        // block align
    put_le16(h + 34, 16);                       // bits per sample
    memcpy(h + 36, "data", 4);
    put_le32(h + 40, data_bytes);
}

bool audio_wav_parse(const uint8_t *wav, size_t len, const int16_t **pcm, size_t *samples)
{
    if (len < 12 || memcmp(wav, "RIFF", 4) != 0 || memcmp(wav + 8, "WAVE", 4) != 0) {
        return false;
    }
    bool fmt_ok = false;
    size_t off = 12;
    while (off + 8 <= len) {
        uint32_t size = get_le32(wav + off + 4);
        const uint8_t *body = wav + off + 8;
        if (memcmp(wav + off, "fmt ", 4) == 0 && off + 8 + 16 <= len) {
            fmt_ok = get_le16(body) == 1 && get_le16(body + 2) == 1 &&
                     get_le32(body + 4) == AUDIO_SAMPLE_RATE && get_le16(body + 14) == 16;
        } else if (memcmp(wav + off, "data", 4) == 0) {
            if (!fmt_ok) {
                return false;
            }
            size_t avail = len - (off + 8);
            if (size > avail || size == 0xffffffffu) {   // truncated or streaming header
                size = avail;
            }
            *pcm = (const int16_t *)body;   // header sizes are even, so this stays 2-byte aligned
            *samples = size / 2;
            return true;
        }
        off += 8 + size + (size & 1);
    }
    return false;
}

void audio_set_volume(int pct)
{
    s_volume = pct < 0 ? 0 : (pct > 100 ? 100 : pct);
}

int audio_get_volume(void)
{
    return s_volume;
}

#ifdef CONFIG_BINDU_AUDIO_ENABLE

#include "driver/i2s_std.h"
#include "bindu_pins.h"

#define CHUNK 160   // samples per I2S transfer (10 ms), stack buffer 640 B

static i2s_chan_handle_t s_tx;
static i2s_chan_handle_t s_rx;
static SemaphoreHandle_t s_lock;
static int s_users;
static int32_t s_dc_x, s_dc_y;   // DC blocker state (single mic reader)

esp_err_t audio_init(void)
{
    s_volume = CONFIG_BINDU_AUDIO_VOLUME;
    s_lock = xSemaphoreCreateMutex();
    if (s_lock == NULL) {
        return ESP_ERR_NO_MEM;
    }

    i2s_chan_config_t chan = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    chan.dma_desc_num = CONFIG_BINDU_AUDIO_DMA_DESC;
    chan.dma_frame_num = AUDIO_FRAME_SAMPLES;
    chan.auto_clear = true;
    esp_err_t err = i2s_new_channel(&chan, &s_tx, &s_rx);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "i2s_new_channel failed: %s", esp_err_to_name(err));
        return err;
    }

    i2s_std_config_t cfg = {
        .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(AUDIO_SAMPLE_RATE),
        .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO),
        .gpio_cfg = {
            .mclk = I2S_GPIO_UNUSED,
            .bclk = BINDU_PIN_I2S_BCLK,
            .ws = BINDU_PIN_I2S_WS,
            .dout = BINDU_PIN_I2S_AMP_DOUT,
            .din = BINDU_PIN_I2S_MIC_DIN,
            .invert_flags = { 0 },
        },
    };
    cfg.slot_cfg.slot_mask = I2S_STD_SLOT_BOTH;   // amp: same sample in L and R
    err = i2s_channel_init_std_mode(s_tx, &cfg);
    if (err == ESP_OK) {
        cfg.slot_cfg.slot_mask = I2S_STD_SLOT_LEFT;   // INMP441 L/R = GND
        err = i2s_channel_init_std_mode(s_rx, &cfg);
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "I2S std init failed: %s", esp_err_to_name(err));
        i2s_del_channel(s_tx);
        i2s_del_channel(s_rx);
        s_tx = s_rx = NULL;
        return err;
    }
    ESP_LOGI(TAG, "I2S ready: BCLK %d WS %d mic %d amp %d, 16 kHz, volume %d%%",
             BINDU_PIN_I2S_BCLK, BINDU_PIN_I2S_WS, BINDU_PIN_I2S_MIC_DIN,
             BINDU_PIN_I2S_AMP_DOUT, s_volume);
    return ESP_OK;
}

bool audio_available(void)
{
    return s_tx != NULL && s_rx != NULL;
}

esp_err_t audio_acquire(void)
{
    if (!audio_available()) {
        return ESP_ERR_INVALID_STATE;
    }
    esp_err_t err = ESP_OK;
    xSemaphoreTake(s_lock, portMAX_DELAY);
    if (s_users == 0) {
        err = i2s_channel_enable(s_tx);
        if (err == ESP_OK) {
            err = i2s_channel_enable(s_rx);
            if (err != ESP_OK) {
                i2s_channel_disable(s_tx);
            }
        }
        s_dc_x = s_dc_y = 0;
    }
    if (err == ESP_OK) {
        if (s_users == 0) power_hold();   // no light sleep while I2S runs
        s_users++;
    } else {
        ESP_LOGE(TAG, "enable failed: %s", esp_err_to_name(err));
    }
    xSemaphoreGive(s_lock);
    return err;
}

void audio_release(void)
{
    if (!audio_available()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    if (s_users > 0 && --s_users == 0) {
        i2s_channel_disable(s_rx);
        i2s_channel_disable(s_tx);
        power_release();
    }
    xSemaphoreGive(s_lock);
}

size_t audio_read(int16_t *pcm, size_t samples, uint32_t timeout_ms)
{
    int32_t raw[CHUNK];
    size_t done = 0;
    while (done < samples) {
        size_t want = samples - done < CHUNK ? samples - done : CHUNK;
        size_t got = 0;
        if (i2s_channel_read(s_rx, raw, want * sizeof(int32_t), &got, timeout_ms) != ESP_OK && got == 0) {
            break;
        }
        got /= sizeof(int32_t);
        for (size_t i = 0; i < got; i++) {
            // 24-bit sample -> 20-bit, one-pole DC blocker (fc ~ 25 Hz), then gain to s16.
            int32_t x = raw[i] >> 12;
            int32_t y = x - s_dc_x + (int32_t)(((int64_t)s_dc_y * 32604) >> 15);
            s_dc_x = x;
            s_dc_y = y;
            int32_t s = (y * CONFIG_BINDU_AUDIO_MIC_GAIN) >> 8;   // gain 16 = raw >> 16
            pcm[done + i] = s > 32767 ? 32767 : (s < -32768 ? -32768 : (int16_t)s);
        }
        done += got;
        if (got < want) {
            break;
        }
    }
    return done;
}

esp_err_t audio_write(const int16_t *pcm, size_t samples, uint32_t timeout_ms)
{
    int32_t out[CHUNK];
    const int32_t vol = s_volume * 256 / 100;   // Q8
    while (samples > 0) {
        size_t n = samples < CHUNK ? samples : CHUNK;
        for (size_t i = 0; i < n; i++) {
            out[i] = (pcm ? (int32_t)pcm[i] * vol : 0) << 8;
        }
        size_t written = 0;
        esp_err_t err = i2s_channel_write(s_tx, out, n * sizeof(int32_t), &written, timeout_ms);
        if (err != ESP_OK) {
            return err;
        }
        if (pcm) {
            pcm += n;
        }
        samples -= n;
    }
    return ESP_OK;
}

void audio_write_silence(uint32_t ms)
{
    audio_write(NULL, (size_t)ms * AUDIO_SAMPLE_RATE / 1000, 200);
}

esp_err_t audio_write_tone(uint16_t hz, size_t samples, uint32_t *phase)
{
    int16_t buf[CHUNK];
    while (samples > 0) {
        size_t n = samples < CHUNK ? samples : CHUNK;
        for (size_t i = 0; i < n; i++) {
            buf[i] = (int16_t)(12000.0f * sinf(2.0f * (float)M_PI * hz * (float)(*phase)++ / AUDIO_SAMPLE_RATE));
        }
        *phase %= AUDIO_SAMPLE_RATE;   // whole seconds of an integer-Hz tone end on a full cycle
        esp_err_t err = audio_write(buf, n, 200);
        if (err != ESP_OK) {
            return err;
        }
        samples -= n;
    }
    return ESP_OK;
}

// Enough silence to push the tail of a clip through all DMA buffers before disabling.
#define FLUSH_MS (CONFIG_BINDU_AUDIO_DMA_DESC * 20 + 20)

esp_err_t audio_play_pcm(const int16_t *pcm, size_t samples, volatile bool *abort)
{
    esp_err_t err = audio_acquire();
    if (err != ESP_OK) {
        return err;
    }
    while (samples > 0 && !(abort && *abort)) {
        size_t n = samples < AUDIO_FRAME_SAMPLES ? samples : AUDIO_FRAME_SAMPLES;
        err = audio_write(pcm, n, 200);
        if (err != ESP_OK) {
            break;
        }
        pcm += n;
        samples -= n;
    }
    audio_write_silence(FLUSH_MS);
    audio_release();
    return err;
}

esp_err_t audio_play_wav(const uint8_t *wav, size_t len, volatile bool *abort)
{
    const int16_t *pcm;
    size_t samples;
    if (!audio_wav_parse(wav, len, &pcm, &samples)) {
        ESP_LOGW(TAG, "not a 16 kHz mono 16-bit WAV (%u bytes)", (unsigned)len);
        return ESP_ERR_INVALID_ARG;
    }
    return audio_play_pcm(pcm, samples, abort);
}

esp_err_t audio_play_tone(uint16_t hz, uint32_t ms)
{
    esp_err_t err = audio_acquire();
    if (err != ESP_OK) {
        return err;
    }
    uint32_t phase = 0;
    err = audio_write_tone(hz, (size_t)ms * AUDIO_SAMPLE_RATE / 1000, &phase);
    audio_write_silence(FLUSH_MS);
    audio_release();
    return err;
}

#else  // !CONFIG_BINDU_AUDIO_ENABLE: no I2S hardware, every call fails cleanly

esp_err_t audio_init(void)
{
    ESP_LOGI(TAG, "audio disabled in menuconfig");
    return ESP_ERR_NOT_SUPPORTED;
}
bool audio_available(void) { return false; }
esp_err_t audio_acquire(void) { return ESP_ERR_NOT_SUPPORTED; }
void audio_release(void) {}
size_t audio_read(int16_t *pcm, size_t samples, uint32_t timeout_ms) { return 0; }
esp_err_t audio_write(const int16_t *pcm, size_t samples, uint32_t timeout_ms) { return ESP_ERR_NOT_SUPPORTED; }
void audio_write_silence(uint32_t ms) {}
esp_err_t audio_write_tone(uint16_t hz, size_t samples, uint32_t *phase) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t audio_play_pcm(const int16_t *pcm, size_t samples, volatile bool *abort) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t audio_play_wav(const uint8_t *wav, size_t len, volatile bool *abort) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t audio_play_tone(uint16_t hz, uint32_t ms) { return ESP_ERR_NOT_SUPPORTED; }

#endif
