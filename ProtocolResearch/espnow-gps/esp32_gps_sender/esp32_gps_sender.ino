// esp32_gps_sender.ino — ESP32 (classic) + SIMCom A7672S GNSS -> ESP-NOW -> XIAO ESP32-S3 Plus
//
// Reads location from the A7672S over UART (AT+CGPSINFO) and sends one BinduGpsPacket
// every SEND_PERIOD_MS by ESP-NOW. Research/bench code: not tested on hardware yet.
//
// Board: "ESP32 Dev Module" (Arduino-ESP32 core 2.x or 3.x).

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include "gps_packet.h"

// ---------------- settings ----------------
// Put the MAC printed by s3plus_receiver here. Broadcast works for a first test,
// but gives no delivery ACK (send status is always "OK").
static uint8_t RECEIVER_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

#define ESPNOW_CHANNEL     1      // must match the receiver
#define MODEM_RX_PIN       16     // ESP32 RX2  <- A7672S TXD
#define MODEM_TX_PIN       17     // ESP32 TX2  -> A7672S RXD
#define MODEM_BAUD         115200
#define MODEM_PWRKEY_PIN   -1     // GPIO wired to PWRKEY, or -1 to press the board's button by hand
#define MODEM_PWRKEY_LEVEL HIGH   // level that "presses" PWRKEY on your board
#define SEND_PERIOD_MS     1000
#define CSQ_EVERY_N        10     // read signal every N packets
// ------------------------------------------

HardwareSerial &modem = Serial2;

static bool modemOk = false;
static bool gnssOn = false;
static int8_t signalDbm = 0;
static uint32_t seq = 0;
static uint32_t lastModemRetry = 0;
static volatile uint32_t sendOk = 0, sendFail = 0;

// ---- ESP-NOW send callback (signature changed in ESP-IDF 5.5 / Arduino core 3.3) ----
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 5, 0)
static void onSent(const esp_now_send_info_t *info, esp_now_send_status_t status) {
#else
static void onSent(const uint8_t *mac, esp_now_send_status_t status) {
#endif
  if (status == ESP_NOW_SEND_SUCCESS) sendOk++;
  else sendFail++;
}

// Sends an AT command and collects the reply until OK/ERROR or timeout. Returns true on OK.
static bool sendAT(const char *cmd, char *resp, size_t cap, uint32_t timeoutMs) {
  while (modem.available()) modem.read();
  modem.print(cmd);
  modem.print("\r\n");

  size_t n = 0;
  resp[0] = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    while (modem.available()) {
      char c = (char)modem.read();
      if (n + 1 < cap) { resp[n++] = c; resp[n] = 0; }
    }
    if (strstr(resp, "OK\r\n")) return true;
    if (strstr(resp, "ERROR")) return false;
    delay(5);
  }
  return false;
}

static void pressPwrKey() {
#if MODEM_PWRKEY_PIN >= 0
  pinMode(MODEM_PWRKEY_PIN, OUTPUT);
  digitalWrite(MODEM_PWRKEY_PIN, MODEM_PWRKEY_LEVEL);
  delay(1200);
  digitalWrite(MODEM_PWRKEY_PIN, !MODEM_PWRKEY_LEVEL);
  delay(3000);  // let the modem boot
#endif
}

static bool modemStart() {
  char r[128];
  for (int i = 0; i < 10; i++) {
    if (sendAT("AT", r, sizeof r, 500)) {
      sendAT("ATE0", r, sizeof r, 500);  // echo off, keeps replies clean
      Serial.println("[modem] AT OK");
      return true;
    }
  }
  Serial.println("[modem] no reply to AT - check TX/RX cross, GND, power, PWRKEY");
  return false;
}

static bool gnssStart() {
  char r[128];
  bool ok = sendAT("AT+CGNSSPWR=1", r, sizeof r, 2000);
  Serial.printf("[gnss] AT+CGNSSPWR=1 -> %s\n", ok ? "OK" : "failed");
  return ok;
}

static void readSignal() {
  char r[96];
  int rssi = 99, ber = 0;
  if (sendAT("AT+CSQ", r, sizeof r, 1000)) {
    const char *p = strstr(r, "+CSQ:");
    if (p && sscanf(p, "+CSQ: %d,%d", &rssi, &ber) >= 1 && rssi >= 0 && rssi <= 31) {
      signalDbm = (int8_t)(-113 + 2 * rssi);
      return;
    }
  }
  signalDbm = 0;  // unknown
}

static void setupEspNow() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);

  if (esp_now_init() != ESP_OK) {
    Serial.println("[espnow] init failed, restarting");
    delay(1000);
    ESP.restart();
  }
  esp_now_register_send_cb(onSent);

  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, RECEIVER_MAC, 6);
  peer.channel = ESPNOW_CHANNEL;
  peer.ifidx = WIFI_IF_STA;
  peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) Serial.println("[espnow] add peer failed");

  uint8_t mac[6];
  esp_wifi_get_mac(WIFI_IF_STA, mac);
  Serial.printf("[espnow] sender MAC %02X:%02X:%02X:%02X:%02X:%02X, channel %d\n",
                mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], ESPNOW_CHANNEL);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n== ESP32 GPS sender (A7672S -> ESP-NOW) ==");

  setupEspNow();

  modem.begin(MODEM_BAUD, SERIAL_8N1, MODEM_RX_PIN, MODEM_TX_PIN);
  pressPwrKey();
  modemOk = modemStart();
  if (modemOk) gnssOn = gnssStart();
  lastModemRetry = millis();
}

void loop() {
  static uint32_t lastSend = 0;
  if (millis() - lastSend < SEND_PERIOD_MS) { delay(10); return; }
  lastSend = millis();

  // Retry the modem/GNSS every 10 s until they come up.
  if ((!modemOk || !gnssOn) && millis() - lastModemRetry > 10000) {
    lastModemRetry = millis();
    if (!modemOk) modemOk = modemStart();
    if (modemOk && !gnssOn) gnssOn = gnssStart();
  }

  GpsFix fix = {};
  if (modemOk) {
    char r[160];
    if (sendAT("AT+CGPSINFO", r, sizeof r, 1000)) {
      gps_parse_cgpsinfo(r, &fix);
    } else if (r[0] == 0) {
      modemOk = false;  // silent modem: retry later
      Serial.println("[modem] stopped answering");
    }
    if (seq % CSQ_EVERY_N == 0) readSignal();
  }

  BinduGpsPacket pkt = {};
  pkt.seq = seq++;
  pkt.uptime_ms = millis();
  pkt.signal_dbm = signalDbm;
  pkt.flags = (modemOk ? GPS_FLAG_MODEM_OK : 0) | (gnssOn ? GPS_FLAG_GNSS_ON : 0);
  if (fix.valid) {
    pkt.flags |= GPS_FLAG_FIX_VALID;
    pkt.lat_e7 = (int32_t)(fix.lat * 1e7);
    pkt.lon_e7 = (int32_t)(fix.lon * 1e7);
    pkt.alt_cm = (int32_t)(fix.alt_m * 100.0);
    pkt.speed_kmh_x10 = (uint16_t)(fix.speed_kmh * 10.0);
    pkt.course_deg_x10 = (uint16_t)(fix.course_deg * 10.0);
    pkt.utc_date = fix.date_ddmmyy;
    pkt.utc_hhmmss = fix.time_hhmmss;
  }
  gps_packet_seal(&pkt);

  esp_err_t err = esp_now_send(RECEIVER_MAC, (const uint8_t *)&pkt, sizeof pkt);

  if (fix.valid)
    Serial.printf("#%lu FIX %.6f,%.6f alt %.1fm | modem %s gnss %s csq %ddBm | send %s (ok %lu fail %lu)\n",
                  (unsigned long)pkt.seq, fix.lat, fix.lon, fix.alt_m, modemOk ? "ok" : "DOWN",
                  gnssOn ? "on" : "off", signalDbm, err == ESP_OK ? "queued" : esp_err_to_name(err),
                  (unsigned long)sendOk, (unsigned long)sendFail);
  else
    Serial.printf("#%lu NO FIX (location unknown) | modem %s gnss %s csq %ddBm | send %s (ok %lu fail %lu)\n",
                  (unsigned long)pkt.seq, modemOk ? "ok" : "DOWN", gnssOn ? "on" : "off", signalDbm,
                  err == ESP_OK ? "queued" : esp_err_to_name(err), (unsigned long)sendOk,
                  (unsigned long)sendFail);
}
