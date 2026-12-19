idf_component_register(
    SRCS "power.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES esp_adc adc1 pins esp_pm esp_wifi esp_driver_gpio fall_detect esp_timer
)
