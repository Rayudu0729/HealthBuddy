// s3plus_client.ino — XIAO ESP32-S3 Plus: talks to the ESP32 + A7672S gateway over ESP-NOW.
//
// * Prints the gateway's GNSS telemetry (BinduGpsPacket).
// * Sends commands typed in the Serial Monitor and shows the gateway's acks.
// Research/bench code: not compiled or run on hardware yet.
//
// Board: "XIAO_ESP32S3_PLUS" (or "XIAO_ESP32S3"), Tools > USB CDC On Boot: Enabled.
// Serial Monitor 115200, line ending: Newline.
//
//   i  status   s  send SMS to PHONE   c  call PHONE   h  hang up
//   d  HTTP GET TEST_URL   o  GNSS on   x  GNSS off   g  show last location

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include "gps_packet.h"
#include "gw_proto.h"

// ---------------- settings ----------------
// Gateway MAC (printed by esp32_gateway at boot). Broadcast works for a first test
// (no delivery ACK from ESP-NOW itself; our own acks still tell you if it arrived).
static uint8_t GATEWAY_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

#define PHONE     "+91XXXXXXXXXX"   // set your test number (digits, optional leading +)
#define SMS_TEXT  "Bindu gateway test"
#define TEST_URL  "http://example.com"

#define ESPNOW_CHANNEL   1
#define LINK_TIMEOUT_MS  3000
#define ACCEPT_WAIT_MS   400    // resend the command if no ACCEPTED ack in this time
#define ACCEPT_TRIES     4
#define RESULT_WAIT_MS   45000  // longest modem command is ~30 s
// ------------------------------------------

static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static uint8_t rxBuf[sizeof(GwCmd) > sizeof(BinduGpsPacket) ? sizeof(GwCmd) : sizeof(BinduGpsPacket)];
static volatile int rxLen = 0;
static volatile bool rxNew = false;
static int rxRssi = 0;

#if ESP_IDF_VERSION_MAJOR >= 5
static void onRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  int rssi = info->rx_ctrl ? info->rx_ctrl->rssi : 0;
#else
static void onRecv(const uint8_t *mac, const uint8_t *data, int len) {
  int rssi = 0;
#endif
  if (len <= 0 || len > (int)sizeof rxBuf) return;
  portENTER_CRITICAL(&mux);
  if (!rxNew) {
    memcpy(rxBuf, data, len);
    rxLen = len;
    rxRssi = rssi;
    rxNew = true;
  }
  portEXIT_CRITICAL(&mux);
}

// pending command state
static GwCmd pend;
static bool pending = false, accepted = false;
static uint8_t tries = 0;
static uint32_t sentAt = 0, startedAt = 0, cmdSeq = 0;

static GpsFix lastFix;
static bool haveFix = false;
static uint32_t lastGoodMs = 0, gpsGood = 0, gpsLost = 0, lastGpsSeq = 0;
static bool haveGpsSeq = false, linkUp = false;
static int8_t lastCsq = 0;
static uint8_t lastFlags = 0;

static void sendCmdPacket() {
  esp_err_t e = esp_now_send(GATEWAY_MAC, (const uint8_t *)&pend, sizeof pend);
  if (e != ESP_OK) Serial.printf("[cmd] send error %s\n", esp_err_to_name(e));
  sentAt = millis();
  tries++;
}

static void startCmd(uint8_t type, const char *number, const char *text) {
  if (pending) { Serial.println("[cmd] busy, wait for the previous result"); return; }
  memset(&pend, 0, sizeof pend);
  pend.type = type;
  pend.seq = ++cmdSeq;
  if (number) strncpy(pend.number, number, sizeof pend.number - 1);
  if (text) strncpy(pend.text, text, sizeof pend.text - 1);
  gw_cmd_seal(&pend);
  pending = true;
  accepted = false;
  tries = 0;
  startedAt = millis();
  Serial.printf("[cmd] #%lu type %u sent\n", (unsigned long)pend.seq, type);
  sendCmdPacket();
}

static const char *resultName(uint8_t r) {
  switch (r) {
    case GW_RES_ACCEPTED: return "ACCEPTED";
    case GW_RES_OK: return "OK";
    case GW_RES_FAIL: return "FAIL";
    case GW_RES_BAD_ARG: return "BAD_ARG";
    case GW_RES_MODEM_DOWN: return "MODEM_DOWN";
  }
  return "?";
}

static void handleAck(const GwAck &a) {
  if (!gw_ack_valid(&a)) { Serial.println("[ack] bad CRC"); return; }
  if (!pending || a.cmd_seq != pend.seq) return;  // stale or duplicate
  char note[sizeof a.text + 1];
  memcpy(note, a.text, sizeof a.text);
  note[sizeof a.text] = 0;
  Serial.printf("[ack] #%lu %s detail %ld \"%s\"\n", (unsigned long)a.cmd_seq, resultName(a.result), (long)a.detail, note);
  if (a.result == GW_RES_ACCEPTED) accepted = true;
  else pending = false;  // final result
}

static void handleGps(const BinduGpsPacket &p, int rssi) {
  if (!gps_packet_valid(&p)) return;
  if (haveGpsSeq && p.seq > lastGpsSeq + 1) gpsLost += p.seq - lastGpsSeq - 1;
  haveGpsSeq = true;
  lastGpsSeq = p.seq;
  gpsGood++;
  lastGoodMs = millis();
  lastCsq = p.signal_dbm;
  lastFlags = p.flags;
  if (!linkUp) { linkUp = true; Serial.println("[link] UP"); }

  haveFix = (p.flags & GPS_FLAG_FIX_VALID) != 0;
  if (haveFix) {
    lastFix.valid = 1;
    lastFix.lat = p.lat_e7 / 1e7;
    lastFix.lon = p.lon_e7 / 1e7;
    lastFix.alt_m = p.alt_cm / 100.0;
  }
  // Print every 5th packet to keep the monitor readable while typing commands.
  if (p.seq % 5 == 0) {
    Serial.printf("[gps #%lu rssi %d] ", (unsigned long)p.seq, rssi);
    if (!(p.flags & GPS_FLAG_MODEM_OK)) Serial.print("GATEWAY MODEM NOT RESPONDING (location unknown)");
    else if (!haveFix) Serial.printf("NO FIX (location unknown), gnss %s", (p.flags & GPS_FLAG_GNSS_ON) ? "on" : "off");
    else Serial.printf("FIX %.6f,%.6f alt %.1fm | https://maps.google.com/?q=%.6f,%.6f", lastFix.lat, lastFix.lon, lastFix.alt_m, lastFix.lat, lastFix.lon);
    if (p.signal_dbm) Serial.printf(" | cell %d dBm", p.signal_dbm);
    Serial.printf(" | good %lu lost %lu\n", (unsigned long)gpsGood, (unsigned long)gpsLost);
  }
}

static void handleLine(char c) {
  switch (c) {
    case 'i': startCmd(GW_CMD_STATUS, nullptr, nullptr); break;
    case 's': startCmd(GW_CMD_SMS, PHONE, SMS_TEXT); break;
    case 'c': startCmd(GW_CMD_CALL, PHONE, nullptr); break;
    case 'h': startCmd(GW_CMD_HANGUP, nullptr, nullptr); break;
    case 'd': startCmd(GW_CMD_HTTP_GET, nullptr, TEST_URL); break;
    case 'o': startCmd(GW_CMD_GNSS_ON, nullptr, nullptr); break;
    case 'x': startCmd(GW_CMD_GNSS_OFF, nullptr, nullptr); break;
    case 'g':
      if (!linkUp) Serial.println("[gps] link down, no current location");
      else if (!haveFix) Serial.println("[gps] no fix (location unknown)");
      else Serial.printf("[gps] %.6f,%.6f https://maps.google.com/?q=%.6f,%.6f\n", lastFix.lat, lastFix.lon, lastFix.lat, lastFix.lon);
      break;
    default: Serial.println("keys: i s c h d o x g"); break;
  }
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\n== XIAO ESP32-S3 Plus gateway client (ESP-NOW) ==");

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);

  uint8_t mac[6];
  esp_wifi_get_mac(WIFI_IF_STA, mac);
  Serial.printf("Client MAC: %02X:%02X:%02X:%02X:%02X:%02X (channel %d)\n", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], ESPNOW_CHANNEL);
  Serial.printf("Gateway line: static uint8_t CLIENT_MAC[6] = {0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X};\n", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);

  if (esp_now_init() != ESP_OK) {
    Serial.println("[espnow] init failed, restarting");
    delay(1000);
    ESP.restart();
  }
  esp_now_register_recv_cb(onRecv);
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, GATEWAY_MAC, 6);
  peer.channel = ESPNOW_CHANNEL;
  peer.ifidx = WIFI_IF_STA;
  peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) Serial.println("[espnow] add peer failed");
  Serial.println("Keys: i status | s SMS | c call | h hangup | d http | o gnss on | x gnss off | g location");
}

void loop() {
  if (rxNew) {
    uint8_t buf[sizeof rxBuf];
    int len, rssi;
    portENTER_CRITICAL(&mux);
    len = rxLen;
    rssi = rxRssi;
    memcpy(buf, rxBuf, len);
    rxNew = false;
    portEXIT_CRITICAL(&mux);
    if (len == (int)sizeof(GwAck) && buf[0] == GW_ACK_MAGIC) handleAck(*(GwAck *)buf);
    else if (len == (int)sizeof(BinduGpsPacket) && buf[0] == BINDU_GPS_MAGIC) handleGps(*(BinduGpsPacket *)buf, rssi);
  }

  while (Serial.available()) {
    int ch = Serial.read();
    if (ch == '\r' || ch == '\n' || ch == ' ') continue;
    handleLine((char)ch);
  }

  if (pending) {
    if (!accepted && millis() - sentAt > ACCEPT_WAIT_MS) {
      if (tries >= ACCEPT_TRIES) {
        Serial.println("[cmd] no reply from gateway: command may not have arrived");
        pending = false;
      } else {
        sendCmdPacket();
      }
    } else if (accepted && millis() - startedAt > RESULT_WAIT_MS) {
      Serial.println("[cmd] accepted but no result: outcome unknown, check the gateway monitor");
      pending = false;
    }
  }

  if (linkUp && millis() - lastGoodMs > LINK_TIMEOUT_MS) {
    linkUp = false;
    haveFix = false;  // never show a stale position as current
    Serial.printf("[link] LOST - no telemetry for %d ms\n", LINK_TIMEOUT_MS);
  }
  delay(5);
}
