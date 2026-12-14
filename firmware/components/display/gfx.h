#pragma once

// Tiny 1-bit graphics on one 128x64 framebuffer (color 0 = off, non-zero = on).

#include <stdint.h>

#define GFX_W 128
#define GFX_H 64

uint8_t *gfx_fb(void);   // 1 KB, layout as in oled1bit.h (page order)
void gfx_clear(void);
void gfx_pixel(int x, int y, uint8_t c);
void gfx_fill_rect(int x, int y, int w, int h, uint8_t c);
void gfx_rect(int x, int y, int w, int h, uint8_t c);   // 1 px outline
void gfx_line(int x0, int y0, int x1, int y1, uint8_t c);

// 5x7 font in a 6x8 cell, ASCII 32..126, scaled by `scale`. Returns the advance in px.
int gfx_text(int x, int y, const char *s, int scale, uint8_t c);
int gfx_text_width(const char *s, int scale);
// Centered horizontally on the screen.
void gfx_text_center(int y, const char *s, int scale, uint8_t c);

// Large seven-segment digits for the clock: '0'..'9', '-', ':' and ' '.
// Digit cell is dw x dh with stroke t. Returns the advance in px.
int gfx_big_text(int x, int y, const char *s, int dw, int dh, int t, uint8_t c);
int gfx_big_text_width(const char *s, int dw, int t);
