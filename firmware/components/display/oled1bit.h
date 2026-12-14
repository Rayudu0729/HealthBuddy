#pragma once

// 1-bit 128x64 OLED controller layer (SSD1306 or SH1106, chosen in Kconfig) over the shared
// I2C bus (components/i2c_bus). Every I2C transfer starts with a control byte: 0x00 =
// command stream, 0x40 = display RAM data.
// Framebuffer: 1 bit per pixel in page order - byte (page * 128 + x), bit (y & 7),
// 8 pages of 128 bytes. SH1106 RAM is 132 columns wide (visible columns start at 2 on
// common modules); SSD1306 has 128 columns (offset 0). Untested on hardware: address,
// controller, orientation and column offset need a bench check.
// Only the display task calls these after init (the bus is shared with the sensors).

#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

#define OLED_W        128
#define OLED_H        64
#define OLED_PAGES    (OLED_H / 8)
#define OLED_FB_BYTES (OLED_W * OLED_PAGES)

// Probes addr on the shared bus (ESP_ERR_NOT_FOUND if nothing ACKs), then init, RAM
// cleared, display on.
esp_err_t oled_init(uint8_t addr, uint32_t scl_hz, uint8_t contrast);
// Sleep: display off (controller sleep, panel charge pump off). Wake: display on (RAM kept).
esp_err_t oled_sleep(bool sleep);
esp_err_t oled_contrast(uint8_t contrast);
// Sends the pages of fb that differ from what the panel holds (all of them if full),
// in short chunks so sensor transactions on the shared bus can interleave.
esp_err_t oled_flush(const uint8_t *fb, bool full);
// Display off and the device removed from the bus (best effort).
void oled_power_off(void);
