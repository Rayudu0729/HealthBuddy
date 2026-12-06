// Sensor start-up. Vitals live in components/vitals; GPS in components/gps.

#include "sensors.h"
#include "gps.h"

esp_err_t sensors_init(void)
{
    return gps_init();   // no-op unless CONFIG_BINDU_GPS_ENABLE
}
