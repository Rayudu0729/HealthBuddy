idf_component_register(
    SRCS "obstacle.c" "vl53l1x_glue.c" "vl53l1x/VL53L1X_api.c"
    INCLUDE_DIRS "include"
    PRIV_INCLUDE_DIRS "vl53l1x"
    REQUIRES binduos
    PRIV_REQUIRES i2c_bus feedback fall_detect strap esp_timer
)

# Vendored ST ULD driver (BSD-3 / ST licence, see vl53l1x/LICENSE.txt): not ours to fix warnings in.
set_source_files_properties("vl53l1x/VL53L1X_api.c" PROPERTIES COMPILE_OPTIONS "-Wno-error;-w")
