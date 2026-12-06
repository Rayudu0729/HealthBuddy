idf_component_register(
    SRCS "power.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES esp_adc pins
)
