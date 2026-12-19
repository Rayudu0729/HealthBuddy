// s3plus_receiver.ino — XIAO ESP32-S3 Plus receives GPS packets from the ESP32 by ESP-NOW.
//
// Prints its own MAC at boot (copy it into RECEIVER_MAC in esp32_gps_sender.ino),
// then validates each packet (size, magic, version, CRC), tracks lost packets by
// sequence number and reports link loss. Research/bench code: not tested on hardware yet.
//
// Board: "XIAO_ESP32S3_PLUS" (or "XIAO_ESP32S3"), Tools > USB CDC On Boot: Enabled.
// Fit the external antenna to the S3 Plus before testing range.

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include "gps_packet.h"

#define ESPNOW_CHANNEL  1     // must match the sender
#define LINK_TIMEOUT_MS 3000  // report LINK LOST after this long without a good packet

static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static BinduGpsPacket rxPkt;
static uint8_t rxMac[6];
static int rxRssi = 0;
static volatile bool rxNew = false;
static volatile uint32_t badSize = 0, overwritten = 0;

// ---- receive callback (runs in the Wi-Fi task: copy and return) ----
#if ESP_IDF_VERSION_MAJOR >= 5
static void onRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  const uint8_t *mac = info->src_addr;
  int rssi = info->rx_ctrl ? info->rx_ctrl->rssi : 0;
#else
static void onRecv(const uint8_t *mac, const uint8_t *data, int len) {
  int rssi = 0;  // not exposed by the old callback
#endif
  if (len != (int)sizeof(BinduGpsPacket)) { badSize++; return; }
  portENTER_CRITICAL(&mux);
  if (rxNew) overwritten++;
  memcpy(&rxPkt, data, sizeof rxPkt);
  memcpy(rxMac, mac, 6);
  rxRssi = rssi;
  rxNew = true;
  portEXIT_CRITICAL(&mux);
}

void setup() {
  Serial.begin(115200);
  delay(1500);  // give USB CDC time to enumerate
  Serial.println("\n== XIAO ESP32-S3 Plus GPS receiver (ESP-NOW) ==");

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);

  uint8_t mac[6];
  esp_wifi_get_mac(WIFI_IF_STA, mac);
  Serial.printf("Receiver MAC: %02X:%02X:%02X:%02X:%02X:%02X  (channel %d)\n",
                mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], ESPNOW_CHANNEL);
  Serial.printf("Sender line:  static uint8_t RECEIVER_MAC[6] = {0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X};\n",
                mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);

  if (esp_now_init() != ESP_OK) {
    Serial.println("[espnow] init failed, restarting");
    delay(1000);
    ESP.restart();
  }
  esp_now_register_recv_cb(onRecv);
  Serial.println("Waiting for packets...");
}

void loop() {
  static bool haveSeq = false, linkUp = false;
  static uint32_t lastSeq = 0, lost = 0, good = 0, badCrc = 0, lastGoodMs = 0;

  if (rxNew) {
    BinduGpsPacket p;
    uint8_t mac[6];
    int rssi;
    portENTER_CRITICAL(&mux);
    memcpy(&p, &rxPkt, sizeof p);
    memcpy(mac, rxMac, 6);
    rssi = rxRssi;
    rxNew = false;
    portEXIT_CRITICAL(&mux);

    if (!gps_packet_valid(&p)) {
      badCrc++;
      Serial.printf("[drop] bad magic/version/CRC (total %lu)\n", (unsigned long)badCrc);
    } else {
      if (haveSeq && p.seq > lastSeq + 1) lost += p.seq - lastSeq - 1;
      if (haveSeq && p.seq <= lastSeq) Serial.println("[info] sequence restarted (sender reset?)");
      haveSeq = true;
      lastSeq = p.seq;
      good++;
      lastGoodMs = millis();
      if (!linkUp) { linkUp = true; Serial.println("[link] UP"); }

      Serial.printf("#%lu from %02X:%02X:%02X:%02X:%02X:%02X rssi %d dBm | ",
                    (unsigned long)p.seq, mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], rssi);

      if (!(p.flags & GPS_FLAG_MODEM_OK)) {
        Serial.print("SENDER MODEM NOT RESPONDING (location unknown)");
      } else if (!(p.flags & GPS_FLAG_FIX_VALID)) {
        Serial.printf("NO FIX (location unknown), gnss %s", (p.flags & GPS_FLAG_GNSS_ON) ? "on" : "off");
      } else {
        double lat = p.lat_e7 / 1e7, lon = p.lon_e7 / 1e7;
        Serial.printf("FIX %.6f,%.6f alt %.1fm speed %.1fkm/h course %.1f UTC %06lu %06lu | https://maps.google.com/?q=%.6f,%.6f",
                      lat, lon, p.alt_cm / 100.0, p.speed_kmh_x10 / 10.0, p.course_deg_x10 / 10.0,
                      (unsigned long)p.utc_date, (unsigned long)p.utc_hhmmss, lat, lon);
      }
      if (p.signal_dbm) Serial.printf(" | cell %d dBm", p.signal_dbm);
      Serial.printf(" | good %lu lost %lu bad %lu\n", (unsigned long)good, (unsigned long)lost,
                    (unsigned long)(badCrc + badSize));
    }
  }

  if (linkUp && millis() - lastGoodMs > LINK_TIMEOUT_MS) {
    linkUp = false;
    Serial.printf("[link] LOST - no valid packet for %d ms (last location is stale)\n", LINK_TIMEOUT_MS);
  }
  delay(5);
}
