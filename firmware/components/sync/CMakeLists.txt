set(srcs "sync.c" "pairing.c")
if(CONFIG_BINDU_UPLINK_LTE)
    list(APPEND srcs "transport_lte.c")
else()
    list(APPEND srcs "transport_wifi.c")
    if(CONFIG_BINDU_BLE_SETUP)
        list(APPEND srcs "ble_setup.c")
    endif()
endif()

idf_component_register(
    SRCS ${srcs}
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES nvs_flash esp_timer esp_wifi esp_netif esp_event esp_http_client
                  mbedtls esp_driver_uart power gps json feedback
                  wifi_provisioning
)
