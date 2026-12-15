// uplink_transport_request() over esp_http_client and the default esp_netif. Shared by the Wi-Fi
// transport and the LTE PPP transport (BINDU_LTE_PPP: the modem's PPP link is the esp_netif).
// https:// URLs are verified with the ESP-IDF cert bundle.

#include <stdio.h>
#include <string.h>
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "uplink_transport.h"

#define HTTP_TIMEOUT_MS 10000

esp_err_t uplink_transport_request(const char *url, const char *bearer_token, const char *body,
                                   int *http_status, char *resp, size_t resp_len)
{
    *http_status = 0;
    if (resp && resp_len) {
        resp[0] = '\0';
    }
    esp_http_client_config_t cfg = {
        .url = url,
        .method = HTTP_METHOD_POST,
        .timeout_ms = HTTP_TIMEOUT_MS,
    };
    if (strncmp(url, "https://", 8) == 0) {
        cfg.crt_bundle_attach = esp_crt_bundle_attach;
    }
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (c == NULL) {
        return ESP_ERR_NO_MEM;
    }

    esp_http_client_set_header(c, "Content-Type", "application/json");
    if (bearer_token != NULL) {
        char auth[128];
        snprintf(auth, sizeof(auth), "Bearer %s", bearer_token);
        esp_http_client_set_header(c, "Authorization", auth);
    }

    int len = (int)strlen(body);
    esp_err_t err = esp_http_client_open(c, len);
    if (err == ESP_OK) {
        int sent = 0;
        while (sent < len) {
            int w = esp_http_client_write(c, body + sent, len - sent);
            if (w <= 0) {
                err = ESP_FAIL;
                break;
            }
            sent += w;
        }
    }
    if (err == ESP_OK) {
        if (esp_http_client_fetch_headers(c) < 0) {
            err = ESP_FAIL;
        } else {
            *http_status = esp_http_client_get_status_code(c);
            if (resp && resp_len > 1) {
                int n = esp_http_client_read_response(c, resp, (int)resp_len - 1);
                resp[n > 0 ? n : 0] = '\0';
            } else {
                esp_http_client_flush_response(c, NULL);
            }
        }
    }
    esp_http_client_cleanup(c);
    return err;
}
