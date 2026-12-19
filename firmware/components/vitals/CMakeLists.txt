idf_component_register(
    SRCS "vitals.c" "max30102.c" "vitals_algo.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES i2c_bus sync esp_timer
)
