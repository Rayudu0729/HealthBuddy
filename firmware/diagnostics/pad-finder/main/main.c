#include <stdio.h>
#include "driver/gpio.h"
#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

// Fixed identities from the Plus pinout, not application pin assignments.
// Never accept arbitrary GPIO numbers from the host.
static const struct { gpio_num_t pin; const char *label; } pads[] = {
    {1,"D0"}, {2,"D1"}, {4,"D3"}, {5,"D4"}, {6,"D5"},
    {43,"D6"}, {44,"D7"}, {7,"D8"}, {8,"D9"}, {9,"D10"},
    {38,"D11"}, {39,"D12 / MTCK"}, {40,"D13 / MTDO"},
    {41,"D14 / MTDI"}, {42,"D15 / MTMS"}, {10,"D16 / ADC_BAT"},
    {13,"D17"}, {12,"D18"}, {11,"D19"},
    {14,"no D label"}, {15,"no D label"}, {16,"no D label"},
    {17,"no D label"}, {18,"no D label"}, {47,"no D label"}, {48,"no D label"}
};
#define COUNT (sizeof(pads) / sizeof(pads[0]))

static uint64_t sample(void)
{
    uint64_t low = 0;
    for (size_t i = 0; i < COUNT; ++i) {
        if (!gpio_get_level(pads[i].pin)) low |= 1ULL << pads[i].pin;
    }
    return low;
}

static void report(uint64_t low, uint64_t previous, bool boot)
{
    for (size_t i = 0; i < COUNT; ++i) {
        int p = pads[i].pin;
        uint64_t bit = 1ULL << p;
        if (!((low ^ previous) & bit)) continue;
        if (!(low & bit)) printf("released GPIO%d\n", p);
        else if (boot) printf("BOOT LOW: GPIO%d (%s) check for stuck/shorted pad or connected circuit\n", p, pads[i].label);
        else printf("PAD HIT: GPIO%d (Seeed label %s)\n", p, pads[i].label);
    }
    if ((low & (low - 1)) && low != previous) {
        printf("MULTIPLE LOW: possible bridge or existing load:");
        for (size_t i = 0; i < COUNT; ++i)
            if (low & (1ULL << pads[i].pin)) printf(" GPIO%d", (int)pads[i].pin);
        printf("\n");
    }
}

void app_main(void)
{
    uint64_t mask = 0;
    for (size_t i = 0; i < COUNT; ++i) {
        int p = pads[i].pin;
        if (!((p >= 1 && p <= 18 && p != 3) || (p >= 38 && p <= 44) || p == 47 || p == 48))
            ESP_ERROR_CHECK(ESP_ERR_INVALID_ARG);
        mask |= 1ULL << p;
    }
    const gpio_config_t cfg = {
        .pin_bit_mask = mask, .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE, .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE
    };
    ESP_ERROR_CHECK(gpio_config(&cfg));
    vTaskDelay(pdMS_TO_TICKS(20));
    uint64_t previous = sample();
    // Allow USB Serial/JTAG to reconnect before printing the boot snapshot.
    vTaskDelay(pdMS_TO_TICKS(1800));
    printf("PAD FINDER: Plus inputs with pull-ups. Skip D2/GPIO3.\n");
    for (size_t i = 0; i < COUNT; ++i)
        printf("GPIO%d (Seeed label %s)\n", (int)pads[i].pin, pads[i].label);
    report(previous, 0, true);
    if (!previous) printf("BOOT: all candidates HIGH\n");
    printf("READY: verified GPIOs only. Remove probe before reset.\n");
    TickType_t last = xTaskGetTickCount();
    unsigned ticks = 0;
    for (;;) {
        vTaskDelayUntil(&last, pdMS_TO_TICKS(20));
        uint64_t low = sample();
        if (low != previous) report(low, previous, false);
        previous = low;
        if (++ticks == 500) {
            printf("waiting, touch a pad with the GND wire\n");
            ticks = 0;
        }
    }
}
