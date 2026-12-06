idf_component_register(
    SRCS "strap.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES sync esp_driver_gpio esp_timer
)
