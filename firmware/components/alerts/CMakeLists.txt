idf_component_register(
    SRCS "alerts.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES feedback sync vitals esp_timer
)
