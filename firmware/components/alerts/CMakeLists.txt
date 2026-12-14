idf_component_register(
    SRCS "alerts.c"
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES feedback sync vitals display esp_timer
)
