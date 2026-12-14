// SSD1327 over esp_lcd SPI panel IO. Commands and their parameters both go with D/C# low
// (dc_low_on_param); GDDRAM data with D/C# high. CS# is tied to GND on the watch board.
//
// Power sequence (SSD1327 datasheet): VDD/VCI (3V3, always on) -> RES# low >= 100 us -> RES#
// high -> init with display off -> VCC 15 V on (TPS61040 EN) -> wait -> display on (AFh).
// Power-down in reverse: display off (AEh) -> VCC off -> wait -> RES# low.

#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "esp_heap_caps.h"
#include "esp_lcd_io_spi.h"
#include "esp_lcd_panel_io.h"
#include "esp_log.h"
#include "ssd1327.h"

static const char *TAG = "ssd1327";

#define ROW_BYTES        (SSD1327_W / 2)
#define VCC_SETTLE_MS    100   // TPS61040 soft start + panel VCC settle (untested)
#define DISPLAY_ON_MS    100   // datasheet: SEG/COM turn on ~100 ms after AFh

// Segment remap A0h: column address remap, COM remap, COM split odd/even (common 128x128
// modules). Flip bits here if the bench shows the image mirrored. Untested.
#define REMAP            0x51

static esp_lcd_panel_io_handle_t s_io;
static uint8_t *s_shadow;     // what the panel RAM holds (DMA-capable, also the TX source)
static int s_vcc_en = -1;
static int s_res = -1;

static esp_err_t cmd(uint8_t c, const uint8_t *p, size_t n)
{
    return esp_lcd_panel_io_tx_param(s_io, c, p, n);
}

static esp_err_t cmd1(uint8_t c, uint8_t v)
{
    return cmd(c, &v, 1);
}

static void vcc(bool on)
{
    if (s_vcc_en >= 0) {
        gpio_set_level(s_vcc_en, on ? 1 : 0);
    }
}

static esp_err_t send_init(uint8_t contrast)
{
    esp_err_t err = ESP_OK;
    err |= cmd1(0xFD, 0x12);              // unlock command interface
    err |= cmd(0xAE, NULL, 0);            // display off
    err |= cmd1(0xA8, 0x7F);              // multiplex ratio 128
    err |= cmd1(0xA1, 0x00);              // start line
    err |= cmd1(0xA2, 0x00);              // display offset
    err |= cmd1(0xA0, REMAP);
    err |= cmd1(0xAB, 0x01);              // internal VDD regulator on (VDD pin has only a cap)
    err |= cmd1(0x81, contrast);
    err |= cmd1(0xB1, 0x51);              // phase 1 / phase 2 length
    err |= cmd1(0xB3, 0x01);              // clock divider / oscillator
    err |= cmd(0xB9, NULL, 0);            // default linear gray table
    err |= cmd1(0xBC, 0x08);              // pre-charge voltage
    err |= cmd1(0xBE, 0x07);              // VCOMH
    err |= cmd1(0xB6, 0x01);              // second pre-charge period
    err |= cmd1(0xD5, 0x62);              // function B: second pre-charge on, internal VSL
    err |= cmd(0xA4, NULL, 0);            // normal display (RAM content)
    return err == ESP_OK ? ESP_OK : ESP_FAIL;
}

esp_err_t ssd1327_init(int spi_host, int mhz, int sclk, int mosi, int dc, int res, int vcc_en,
                       uint8_t contrast)
{
    s_vcc_en = vcc_en;
    s_res = res;

    // VCC off and panel held in reset before anything else.
    uint64_t mask = (1ULL << res) | (vcc_en >= 0 ? (1ULL << vcc_en) : 0);
    gpio_config_t io = { .pin_bit_mask = mask, .mode = GPIO_MODE_OUTPUT };
    esp_err_t err = gpio_config(&io);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "GPIO config failed (%s)", esp_err_to_name(err));
        return err;
    }
    vcc(false);
    gpio_set_level(res, 0);
    // Keep RES# and the boost enable at their levels through light sleep.
    gpio_sleep_sel_dis(res);
    if (vcc_en >= 0) {
        gpio_sleep_sel_dis(vcc_en);
    }

    s_shadow = heap_caps_malloc(SSD1327_FB_BYTES, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    if (s_shadow == NULL) {
        return ESP_ERR_NO_MEM;
    }
    memset(s_shadow, 0, SSD1327_FB_BYTES);

    spi_bus_config_t bus = {
        .sclk_io_num = sclk,
        .mosi_io_num = mosi,
        .miso_io_num = -1,
        .quadwp_io_num = -1,
        .quadhd_io_num = -1,
        .max_transfer_sz = SSD1327_FB_BYTES,
    };
    err = spi_bus_initialize(spi_host, &bus, SPI_DMA_CH_AUTO);
    if (err != ESP_OK) {
        return err;
    }
    esp_lcd_panel_io_spi_config_t cfg = {
        .cs_gpio_num = -1,             // CS# tied to GND
        .dc_gpio_num = dc,
        .spi_mode = 0,
        .pclk_hz = mhz * 1000 * 1000,
        .trans_queue_depth = 10,
        .lcd_cmd_bits = 8,
        .lcd_param_bits = 8,
        .flags = { .dc_low_on_param = 1 },
    };
    err = esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)spi_host, &cfg, &s_io);
    if (err != ESP_OK) {
        return err;
    }

    // RES# pulse (datasheet >= 100 us), then wait for the controller.
    vTaskDelay(pdMS_TO_TICKS(1));
    gpio_set_level(res, 1);
    vTaskDelay(pdMS_TO_TICKS(5));

    err = send_init(contrast);
    if (err != ESP_OK) {
        return err;
    }
    err = ssd1327_flush(s_shadow, true);   // clear RAM while VCC is still off
    if (err != ESP_OK) {
        return err;
    }
    return ssd1327_sleep(false);
}

esp_err_t ssd1327_sleep(bool sleep)
{
    if (s_io == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    if (sleep) {
        esp_err_t err = cmd(0xAE, NULL, 0);
        vcc(false);
        return err;
    }
    vcc(true);
    vTaskDelay(pdMS_TO_TICKS(VCC_SETTLE_MS));
    esp_err_t err = cmd(0xAF, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(DISPLAY_ON_MS));
    return err;
}

esp_err_t ssd1327_contrast(uint8_t contrast)
{
    return s_io ? cmd1(0x81, contrast) : ESP_ERR_INVALID_STATE;
}

esp_err_t ssd1327_flush(const uint8_t *fb, bool full)
{
    if (s_io == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    int r0 = 0, r1 = SSD1327_H - 1, c0 = 0, c1 = ROW_BYTES - 1;
    if (!full) {
        // Bounding box of changed bytes.
        r0 = SSD1327_H; r1 = -1; c0 = ROW_BYTES; c1 = -1;
        for (int r = 0; r < SSD1327_H; r++) {
            const uint8_t *a = fb + r * ROW_BYTES, *b = s_shadow + r * ROW_BYTES;
            if (memcmp(a, b, ROW_BYTES) == 0) {
                continue;
            }
            if (r < r0) r0 = r;
            r1 = r;
            for (int c = 0; c < ROW_BYTES; c++) {
                if (a[c] != b[c]) {
                    if (c < c0) c0 = c;
                    if (c > c1) c1 = c;
                }
            }
        }
        if (r1 < 0) {
            return ESP_OK;   // nothing changed
        }
    }

    // Window first: tx_param also waits for the previous flush's queued data to finish,
    // so the shadow rows below are not rewritten while DMA still reads them.
    uint8_t col[2] = { (uint8_t)c0, (uint8_t)c1 };
    uint8_t row[2] = { (uint8_t)r0, (uint8_t)r1 };
    esp_err_t err = cmd(0x15, col, 2);
    if (err == ESP_OK) {
        err = cmd(0x75, row, 2);
    }
    if (err != ESP_OK) {
        return err;
    }
    if (fb != s_shadow) {
        for (int r = r0; r <= r1; r++) {
            memcpy(s_shadow + r * ROW_BYTES + c0, fb + r * ROW_BYTES + c0, c1 - c0 + 1);
        }
    }
    if (c0 == 0 && c1 == ROW_BYTES - 1) {
        return esp_lcd_panel_io_tx_color(s_io, -1, s_shadow + r0 * ROW_BYTES,
                                         (size_t)(r1 - r0 + 1) * ROW_BYTES);
    }
    for (int r = r0; r <= r1 && err == ESP_OK; r++) {
        err = esp_lcd_panel_io_tx_color(s_io, -1, s_shadow + r * ROW_BYTES + c0, c1 - c0 + 1);
    }
    return err;
}

void ssd1327_power_off(void)
{
    if (s_io == NULL) {
        return;
    }
    cmd(0xAE, NULL, 0);
    vcc(false);
    vTaskDelay(pdMS_TO_TICKS(VCC_SETTLE_MS));
    gpio_set_level(s_res, 0);
}
