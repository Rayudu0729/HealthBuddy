set(srcs "voice.c" "voice_http.c" "voice_prompts.c" "voice_call.c")
if(CONFIG_BINDU_WAKEWORD_ENABLE)
    list(APPEND srcs "voice_ww.c")
endif()
if(CONFIG_BINDU_CALL_BRIDGE)
    list(APPEND srcs "call_bridge.c")
endif()

idf_component_register(
    SRCS ${srcs}
    INCLUDE_DIRS "include"
    REQUIRES binduos
    PRIV_REQUIRES audio sync vitals feedback display esp_http_client mbedtls fatfs wear_levelling json
                  esp_timer esp_event esp_wifi esp_adc esp_driver_sdm esp_driver_gptimer pins
)
