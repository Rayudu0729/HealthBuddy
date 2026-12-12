#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include "driver/gpio.h"
#include "driver/i2s_std.h"
#include "esp_log.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define BUTTON CONFIG_AUDIO_CHECK_BUTTON
#define VOL CONFIG_AUDIO_CHECK_VOLUME
#define RATE 16000
#define N 160
#define TAG "audio"
#define WAIT(ms) vTaskDelay(pdMS_TO_TICKS(ms))

static i2s_chan_handle_t tx, rx;
static int32_t frame[N * 2];
#define MAX_SECONDS 30
static int16_t *recording;

static void setup(void)
{
    ESP_LOGI(TAG, "GPIO BCLK=%d WS=%d mic SD=%d amp DIN=%d button=%d volume=%d%%",
             CONFIG_AUDIO_CHECK_BCLK, CONFIG_AUDIO_CHECK_WS, CONFIG_AUDIO_CHECK_MIC_SD,
             CONFIG_AUDIO_CHECK_AMP_DIN, BUTTON, VOL);
    gpio_config_t key = {
        .pin_bit_mask = 1ULL << BUTTON, .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE
    };
    ESP_ERROR_CHECK(gpio_config(&key));
    i2s_chan_config_t bus = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    bus.dma_frame_num = N;
    bus.dma_desc_num = 4;
    bus.auto_clear = true;
    i2s_std_config_t cfg = {
        .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(RATE),
        .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO),
        .gpio_cfg = {
            .mclk = I2S_GPIO_UNUSED, .bclk = CONFIG_AUDIO_CHECK_BCLK,
            .ws = CONFIG_AUDIO_CHECK_WS, .dout = CONFIG_AUDIO_CHECK_AMP_DIN,
            .din = CONFIG_AUDIO_CHECK_MIC_SD
        }
    };
    ESP_ERROR_CHECK(i2s_new_channel(&bus, &tx, &rx));
    ESP_ERROR_CHECK(i2s_channel_init_std_mode(tx, &cfg));
    ESP_ERROR_CHECK(i2s_channel_init_std_mode(rx, &cfg));
    ESP_ERROR_CHECK(i2s_channel_enable(tx));
    ESP_ERROR_CHECK(i2s_channel_enable(rx));
}

static void transfer(bool output)
{
    size_t bytes = 0;
    esp_err_t err = output ? i2s_channel_write(tx, frame, sizeof(frame), &bytes, 500)
                           : i2s_channel_read(rx, frame, sizeof(frame), &bytes, 500);
    if (err != ESP_OK || bytes != sizeof(frame)) {
        ESP_LOGE(TAG, "I2S %s %s bytes=%u", output ? "TX" : "RX", esp_err_to_name(err), (unsigned)bytes);
        ESP_ERROR_CHECK(err == ESP_OK ? ESP_ERR_INVALID_SIZE : err);
    }
}

// Both directions share 64 BCLKs per sample. Duplicate signed mono PCM16
// into the high bits of each slot so either amp channel gets the same audio.
static void play(const int16_t *pcm, int count, float start, float end)
{
    float phase = 0;

    for (int i = 0; i < count; i++) {
        int sample;
        if (pcm) {
            sample = pcm[i];
        } else {
            sample = (int)(32767 * sinf(phase));
            phase += 6.2831853f * (start + (end - start) * i / count) / RATE;
            if (phase >= 6.2831853f) phase -= 6.2831853f;
        }
        int16_t mono = sample * VOL / 100;
        int j = 2 * (i % N);
        frame[j] = frame[j + 1] = mono * 65536;
        if (j == 2 * N - 2) transfer(true);
    }
}

typedef struct {
    uint64_t energy;
    int peak;
} level_t;

static double db(double x)
{
    return x ? 20 * log10(x / 32768) : -INFINITY;
}

static double rms(level_t l, int samples)
{
    return db(sqrt((double)l.energy / samples));
}

static level_t measure(int16_t *dst, int frames)
{
    level_t l = {0};
    int first = 0;
    bool constant = true, equal_peak = true;
    for (int k = 0; k < frames; k++) {
        transfer(false);
        for (int j = 0; j < N; j++) {
            int s = frame[2*j] >> 16;
            if (dst) *dst++ = s;
            if (!k && !j) first = s;
            constant &= first == s;
            equal_peak &= abs(first) == abs(s);
            if (abs(s) > l.peak) l.peak = abs(s);
            l.energy += s * s;
        }
    }
    if (equal_peak) {
        ESP_LOGW(TAG, "%s / equal magnitude throughout. Check SD, L/R and clocks",
                 !l.peak ? "all zeros" : constant ? "constant value" : "equal peak");
    }
    if (l.peak >= 32767) ESP_LOGW(TAG, "possible clipping");
    return l;
}

static void playback(level_t rec, int samples)
{
    // Bound the boost for quiet rooms and preserve headroom for transients.
    float gain = rec.peak ? fminf(32.0f, 26000.0f / rec.peak) : 1.0f;
    ESP_LOGI(TAG, "RECORD RMS %.1f peak %.1f dBFS, gain %.2fx, TX peak %.1f dBFS",
             rms(rec, samples), db(rec.peak), gain, db(rec.peak * gain * VOL / 100));
    for (int i = 0; i < samples; i++) recording[i] = (int16_t)(recording[i] * gain);
    ESP_LOGI(TAG, "PLAYBACK (%.2f s)", (double)samples / RATE);
    play(recording, samples, 0, 0);
    WAIT(60);
}

static void cycle(void)
{
    level_t total[2] = {0};
    ESP_LOGI(TAG, "Stay silent for 5 s, then speak or clap for 5 s");
    // Discard queued frames after idle or playback.
    for (int i = 0; i < 15; i++) transfer(false);
    for (int i = 0; i < 100; i++) {
        if (i == 50) ESP_LOGI(TAG, "Speak or clap now for 5 s");
        level_t l = measure(NULL, 10);
        level_t *sum = &total[i / 50];
        sum->energy += l.energy;
        if (l.peak > sum->peak) sum->peak = l.peak;
        double r = rms(l, RATE / 10);
        int bar = r > -80 ? (int)((80 + r) / 4) : 0;
        ESP_LOGI(TAG, "%3d RMS %6.1f peak %6.1f dBFS |%.*s", i+1, r, db(l.peak), bar, "####################");
    }
    for (int i = 0; i < 2; i++) {
        ESP_LOGI(TAG, "%s RMS %.1f peak %.1f dBFS", i ? "speech" : "noise floor",
                 rms(total[i], RATE * 5), db(total[i].peak));
    }
    ESP_LOGI(TAG, "SPEAK NOW (3 s)");
    level_t rec = {0};
    for (int i = 0; i < 30; i++) {
        level_t block = measure(recording + i * RATE / 10, 10);
        rec.energy += block.energy;
        if (block.peak > rec.peak) rec.peak = block.peak;
    }
    playback(rec, 3 * RATE);
}

// Require three consecutive 10 ms readings for each edge.
static void wait_level(int level)
{
    int stable = 0;
    while (stable < 3) {
        stable = gpio_get_level(BUTTON) == level ? stable + 1 : 0;
        WAIT(10);
    }
}

static void button_recorder(void)
{
    for (;;) {
        wait_level(1);
        ESP_LOGI(TAG, "READY: press D7 to record");
        wait_level(0);
        ESP_LOGI(TAG, "D7 pressed: RECORDING, press again to play");
        // Discard DMA frames from idle before storing the first sample.
        for (int i = 0; i < 4; i++) transfer(false);
        bool released = false;
        int stable = 0, samples = 0;
        level_t rec = {0};
        while (samples < MAX_SECONDS * RATE) {
            level_t block = measure(recording + samples, 1);
            samples += N;
            rec.energy += block.energy;
            if (block.peak > rec.peak) rec.peak = block.peak;
            int expected = released ? 0 : 1;
            stable = gpio_get_level(BUTTON) == expected ? stable + 1 : 0;
            if (stable < 3) continue;
            if (released) {
                ESP_LOGI(TAG, "D7 pressed: stop");
                break;
            }
            released = true;
            stable = 0;
        }
        if (samples == MAX_SECONDS * RATE) ESP_LOGI(TAG, "Recording limit reached");
        playback(rec, samples);
    }
}

// Compare both slots before playback to distinguish channel selection from
// missing data. Ignore the undriven low byte of each 24-bit mic sample.
static void probe_slots(void)
{
    int32_t low[2] = {INT32_MAX, INT32_MAX}, high[2] = {INT32_MIN, INT32_MIN};
    for (int i = 0; i < 100; i++) {
        transfer(false);
        for (int j = 0; j < 2 * N; j++) {
            int ch = j % 2;
            int32_t value = frame[j] >> 8;
            if (value < low[ch]) low[ch] = value;
            if (value > high[ch]) high[ch] = value;
        }
    }
    ESP_LOGI(TAG, "PCM24 left [%ld,%ld] right [%ld,%ld]",
             (long)low[0], (long)high[0], (long)low[1], (long)high[1]);
}

void app_main(void)
{
    WAIT(2000);
    setup();
    WAIT(200);
    if (VOL == 0) {
        ESP_LOGI(TAG, "Muted probe only. Reset with nonzero configured volume for full test.");
        for (;;) probe_slots();
    }
    recording = heap_caps_malloc(MAX_SECONDS * RATE * sizeof(*recording), MALLOC_CAP_SPIRAM);
    if (!recording) {
        ESP_LOGE(TAG, "Recording buffer unavailable in PSRAM");
        return;
    }
#ifndef CONFIG_AUDIO_CHECK_GUIDED
    button_recorder();
#else
    (void)button_recorder;
#endif
    probe_slots();
    ESP_LOGI(TAG, "Listen for tone and sweep in 3 s");
    WAIT(3000);
    ESP_LOGI(TAG, "TONE 1 kHz");
    play(NULL, RATE, 1000, 1000);
    ESP_LOGI(TAG, "SWEEP 300 Hz to 3 kHz");
    play(NULL, 2 * RATE, 300, 3000);
    WAIT(500);
    for (;;) {
        cycle();
        ESP_LOGI(TAG, "Press Call/AI to repeat");
        do {
            while (gpio_get_level(BUTTON)) WAIT(10);
            WAIT(30);
        } while (gpio_get_level(BUTTON));
        ESP_LOGI(TAG, "Call/AI pressed");
        while (!gpio_get_level(BUTTON)) WAIT(10);
        WAIT(100);
    }
}
