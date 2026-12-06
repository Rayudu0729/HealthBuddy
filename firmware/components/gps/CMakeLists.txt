idf_component_register(
    SRCS "gps.c"
    INCLUDE_DIRS "include"
    PRIV_REQUIRES binduos pins esp_driver_uart esp_timer
)
