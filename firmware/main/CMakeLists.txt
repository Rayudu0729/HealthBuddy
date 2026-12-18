idf_component_register(
    SRCS "app_main.c"
    INCLUDE_DIRS "."
    REQUIRES binduos i2c_bus feedback buttons sensors fall_detect voice alerts sync strap vitals obstacle pins power display app_update esp_timer heap
)
