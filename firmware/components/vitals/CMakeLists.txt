idf_component_register(
    SRCS "vitals.c" "vitals_algo.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES adc1 pins sync esp_timer
)
