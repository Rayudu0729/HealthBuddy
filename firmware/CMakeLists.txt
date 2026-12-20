cmake_minimum_required(VERSION 3.16)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(bindu_wearable)

if(CONFIG_BINDU_CALL_ENABLE AND CONFIG_BINDU_UPLINK_WIFI)
    include(cmake/call_websocket_timeout.cmake)
endif()
