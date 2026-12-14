#pragma once

// Minimal SSD1327 driver (128x128, 4-bit gray, 4-wire SPI via esp_lcd panel IO).
// Framebuffer: 2 pixels per byte, even x in the high nibble, row-major (64 bytes / row).
// Untested on hardware: orientation (remap) and analog settings follow common
// 128x128 module defaults and need a bench check.

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

#define SSD1327_W        128
#define SSD1327_H        128
#define SSD1327_FB_BYTES (SSD1327_W * SSD1327_H / 2)

// Power-up: RES pulse, init, 15 V on, display on. Display RAM is cleared.
esp_err_t ssd1327_init(int spi_host, int mhz, int sclk, int mosi, int dc, int res, int vcc_en,
                       uint8_t contrast);
// Sleep: display off then 15 V off. Wake: 15 V on, settle, display on (RAM is kept).
esp_err_t ssd1327_sleep(bool sleep);
esp_err_t ssd1327_contrast(uint8_t contrast);
// Sends the rows/columns of fb that differ from what the panel holds (all of it if full).
esp_err_t ssd1327_flush(const uint8_t *fb, bool full);
// Power-down in reverse: display off, 15 V off, RES low.
void ssd1327_power_off(void);
