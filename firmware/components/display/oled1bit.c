// SSD1306 / SH1106 128x64 over the shared I2C bus. No RES or DC line: the 4-pin modules
// (VCC, GND, SCL, SDA) reset on power-up and select command/data with the control byte.
//
// Init: display off -> settings -> charge pump on -> RAM clear -> display on (AFh).
// Display off (AEh) is the sleep mode; the panel charge pump stops with it.
// Both controllers use page addressing here (B0h|page, column low/high nibble), so the
// flush path is the same; only the charge pump command and column offset differ.

#include <string.h>
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "i2c_bus.h"
#include "oled1bit.h"

static const char *TAG = "oled";

#if defined(CONFIG_BINDU_DISPLAY_CTRL_SH1106)
#define CTRL_NAME   "SH1106"
#define COL_OFFSET  2     // 132-column RAM, 128 visible columns start at 2 (untested)
#else
#define CTRL_NAME   "SSD1306"
#define COL_OFFSET  0
#endif

#define CTL_CMD         0x00
#define CTL_DATA        0x40
#define CHUNK_BYTES     32    // RAM bytes per I2C transaction: ~0.8 ms at 400 kHz, ~3 ms at 100 kHz
#define XFER_TIMEOUT_MS 50
#define DISPLAY_ON_MS   100   // datasheets: ~100 ms from AFh until the panel is lit

// Segment remap (A1h) + COM scan reverse (C8h): the usual orientation of 0.96"/1.3" modules.
// Use A0h / C0h instead if the bench shows the image mirrored or upside down.
#define SEG_REMAP       0xA1
#define COM_SCAN        0xC8

static i2c_master_dev_handle_t s_dev;
static uint8_t s_shadow[OLED_FB_BYTES];   // what the panel RAM holds

static esp_err_t cmds(const uint8_t *c, size_t n)
{
    uint8_t buf[1 + 32];
    if (n > sizeof(buf) - 1) {
        return ESP_ERR_INVALID_SIZE;
    }
    buf[0] = CTL_CMD;
    memcpy(buf + 1, c, n);
    return i2c_master_transmit(s_dev, buf, n + 1, XFER_TIMEOUT_MS);
}

static esp_err_t cmd1(uint8_t c)
{
    return cmds(&c, 1);
}

static esp_err_t send_init(uint8_t contrast)
{
    const uint8_t seq[] = {
        0xAE,             // display off
        0xD5, 0x80,       // clock divider / oscillator (default)
        0xA8, 0x3F,       // multiplex ratio 64
        0xD3, 0x00,       // display offset
        0x40,             // start line 0
#if defined(CONFIG_BINDU_DISPLAY_CTRL_SH1106)
        0xAD, 0x8B,       // DC-DC (charge pump) on while the display is on
        0x32,             // pump output 8.0 V (default)
#else
        0x8D, 0x14,       // charge pump on
        0x20, 0x02,       // page addressing mode
        0x2E,             // scrolling off
#endif
        SEG_REMAP,
        COM_SCAN,
        0xDA, 0x12,       // COM pads: alternative (128x64 modules)
        0x81, contrast,
#if defined(CONFIG_BINDU_DISPLAY_CTRL_SH1106)
        0xD9, 0x22,       // pre-charge / discharge period (default)
        0xDB, 0x35,       // VCOM deselect level (default)
#else
        0xD9, 0xF1,       // pre-charge for the internal charge pump
        0xDB, 0x40,       // VCOM deselect level
#endif
        0xA4,             // normal display (RAM content)
        0xA6,             // not inverted
    };
    return cmds(seq, sizeof(seq));
}

esp_err_t oled_init(uint8_t addr, uint32_t scl_hz, uint8_t contrast)
{
    esp_err_t err = i2c_bus_probe(addr);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "no ACK at 0x%02X (%s)", addr, esp_err_to_name(err));
        return ESP_ERR_NOT_FOUND;
    }
    err = i2c_bus_add_device_hz(addr, scl_hz, &s_dev);
    if (err != ESP_OK) {
        s_dev = NULL;
        return err;
    }
    vTaskDelay(pdMS_TO_TICKS(5));
    err = send_init(contrast);
    if (err == ESP_OK) {
        memset(s_shadow, 0, sizeof(s_shadow));
        err = oled_flush(s_shadow, true);   // clear stale RAM before display on
    }
    if (err == ESP_OK) {
        err = oled_sleep(false);
    }
    if (err == ESP_OK) {
        ESP_LOGI(TAG, CTRL_NAME " at 0x%02X, %lu Hz", addr, (unsigned long)scl_hz);
    }
    return err;
}

esp_err_t oled_sleep(bool sleep)
{
    if (s_dev == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    if (sleep) {
        return cmd1(0xAE);
    }
    esp_err_t err = cmd1(0xAF);
    vTaskDelay(pdMS_TO_TICKS(DISPLAY_ON_MS));
    return err;
}

esp_err_t oled_contrast(uint8_t contrast)
{
    if (s_dev == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    const uint8_t c[2] = { 0x81, contrast };
    return cmds(c, sizeof(c));
}

esp_err_t oled_flush(const uint8_t *fb, bool full)
{
    if (s_dev == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    uint8_t buf[1 + CHUNK_BYTES];
    buf[0] = CTL_DATA;
    for (int p = 0; p < OLED_PAGES; p++) {
        const uint8_t *src = fb + p * OLED_W;
        uint8_t *dst = s_shadow + p * OLED_W;
        if (!full && memcmp(src, dst, OLED_W) == 0) {
            continue;   // page unchanged
        }
        const uint8_t addr[3] = { 0xB0 | p, 0x00 | (COL_OFFSET & 0x0F), 0x10 | (COL_OFFSET >> 4) };
        esp_err_t err = cmds(addr, sizeof(addr));
        // One short transaction per chunk: the driver releases the bus in between, so a
        // sensor read waits at most one chunk. The column pointer auto-increments.
        for (int x = 0; x < OLED_W && err == ESP_OK; x += CHUNK_BYTES) {
            memcpy(buf + 1, src + x, CHUNK_BYTES);
            err = i2c_master_transmit(s_dev, buf, sizeof(buf), XFER_TIMEOUT_MS);
        }
        if (err != ESP_OK) {
            if (src != dst) {
                dst[0] = (uint8_t)~src[0];   // panel page now unknown: mark it dirty
            }
            return err;
        }
        if (src != dst) {
            memcpy(dst, src, OLED_W);
        }
    }
    return ESP_OK;
}

void oled_power_off(void)
{
    if (s_dev != NULL) {
        cmd1(0xAE);
        i2c_master_bus_rm_device(s_dev);
        s_dev = NULL;
    }
}
