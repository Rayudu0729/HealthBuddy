idf_component_register(SRCS "main.c" "modem.c" "gnss_info.c"
                       INCLUDE_DIRS "."
                       PRIV_REQUIRES esp_driver_gpio esp_driver_uart esp_timer)
