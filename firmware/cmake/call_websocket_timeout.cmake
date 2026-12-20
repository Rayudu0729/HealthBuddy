# Patch build-local copies. Keep the SDK and managed component files intact.
function(bindu_patch_websocket_source component source old new)
    idf_component_get_property(target ${component} COMPONENT_LIB)
    idf_component_get_property(directory ${component} COMPONENT_DIR)
    set(original "${directory}/${source}")
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${original}")
    file(READ "${original}" contents)
    string(FIND "${contents}" "${old}" offset)
    if(offset EQUAL -1)
        message(FATAL_ERROR "Recheck Bindu call timeout patch for ${original}")
    endif()
    string(REPLACE "${old}" "${new}" contents "${contents}")
    set(patched "${CMAKE_CURRENT_BINARY_DIR}/call-websocket/${source}")
    file(CONFIGURE OUTPUT "${patched}" CONTENT "${contents}" @ONLY)
    get_target_property(sources ${target} SOURCES)
    if(NOT original IN_LIST sources)
        message(FATAL_ERROR "Cannot replace ${original} in ${target}")
    endif()
    list(REMOVE_ITEM sources "${original}")
    set_property(TARGET ${target} PROPERTY SOURCES ${sources} "${patched}")
endfunction()

# Only a timeout before writing the header is safe to discard. A short payload
# write leaves a partial frame on the wire and must still close the connection.
bindu_patch_websocket_source(tcp_transport transport_ws.c [=[
    if ((poll_write = esp_transport_poll_write(ws->parent, timeout_ms)) <= 0) {
        ESP_LOGE(TAG, "Error transport_poll_write(%d)", poll_write);
        return poll_write;
    }
]=] [=[
    if ((poll_write = esp_transport_poll_write(ws->parent, timeout_ms)) <= 0) {
        if (poll_write == 0 && opcode == (WS_FIN | WS_OPCODE_BINARY)) {
            return -ESP_ERR_TIMEOUT;
        }
        ESP_LOGE(TAG, "Error transport_poll_write(%d)", poll_write);
        return poll_write;
    }
]=])

# A single, unsent binary message can be dropped. Control messages and failures
# after any fragment of a message was sent keep upstream's disconnect behavior.
bindu_patch_websocket_source(espressif__esp_websocket_client esp_websocket_client.c [=[
        if (wlen < 0 || (wlen == 0 && need_write != 0)) {
]=] [=[
        if (wlen == -ESP_ERR_TIMEOUT && widx == 0 && need_write == len &&
            opcode == (WS_TRANSPORT_OPCODES_FIN | WS_TRANSPORT_OPCODES_BINARY)) {
            ret = 0;
            esp_websocket_free_buf(client, true);
            goto unlock_and_return;
        }
        if (wlen < 0 || (wlen == 0 && need_write != 0) ||
            (opcode == (WS_TRANSPORT_OPCODES_FIN | WS_TRANSPORT_OPCODES_BINARY) &&
             wlen != need_write)) {
]=])
