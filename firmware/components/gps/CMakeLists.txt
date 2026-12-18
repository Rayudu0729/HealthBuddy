idf_component_register(
    SRCS "gps.c" "gnss_info.c"
    INCLUDE_DIRS "include"
    PRIV_REQUIRES binduos pins esp_driver_uart esp_timer
)
