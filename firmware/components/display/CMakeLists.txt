set(srcs "display.c")
if(CONFIG_BINDU_DISPLAY_ENABLE)
    list(APPEND srcs "ssd1327.c" "gfx.c")
endif()

# Requirements cannot depend on sdkconfig (early expansion), so they are listed always.
idf_component_register(
    SRCS ${srcs}
    INCLUDE_DIRS "include"
    PRIV_REQUIRES binduos pins power sync vitals esp_lcd esp_driver_spi esp_driver_gpio esp_timer
)
