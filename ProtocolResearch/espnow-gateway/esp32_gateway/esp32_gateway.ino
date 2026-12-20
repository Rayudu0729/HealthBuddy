// esp32_gateway.ino — classic ESP32 + A7672S as a modem/GNSS gateway for the XIAO ESP32-S3 Plus.
//
// * Sends GNSS telemetry (BinduGpsPacket) to the client every GPS_PERIOD_MS.
// * Runs commands from the client (SMS, call, hang up, HTTP GET, status, GNSS on/off)
//   and answers each with an ACCEPTED ack and then a result ack.
// Research/bench code: not compiled or run on hardware yet.
//
// Board: "ESP32 Dev Module". Serial Monitor 115200.
// A long command (SMS up to 30 s, HTTP up to 30 s) pauses telemetry while it runs.

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include "gps_packet.h"
#include "gw_proto.h"

// ---------------- settings ----------------
// Client MAC (printed by s3plus_client). If left as broadcast, the gateway accepts commands
// from ANY nearby ESP-NOW device: set it before real use.
static uint8_t CLIENT_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

#define ESPNOW_CHANNEL     1
#define MODEM_RX_PIN       16     // ESP32 RX2 <- A7672S TXD
#define MODEM_TX_PIN       17     // ESP32 TX2 -> A7672S RXD
#define MODEM_BAUD         115200
#define MODEM_PWRKEY_PIN   -1     // or a GPIO wired to PWRKEY
#define MODEM_PWRKEY_LEVEL HIGH
#define APN                "jionet"
#define GPS_PERIOD_MS      1000
#define CSQ_EVERY_N        10
// ------------------------------------------

HardwareSerial &modem = Serial2;

static const uint8_t BCAST[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
static uint8_t peerMac[6];
static bool peerKnown = false;
static bool clientLocked = false;  // CLIENT_MAC configured

static bool modemOk = false, gnssOn = false;
static int8_t signalDbm = 0;
static uint32_t gpsSeq = 0;

static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static GwCmd cmdSlot;
static uint8_t cmdMac[6];
static volatile bool cmdNew = false;

static bool haveLast = false;
static uint32_t lastSeq = 0;
static GwAck lastFinal;

// ---------------- ESP-NOW ----------------
#if ESP_IDF_VERSION_MAJOR >= 5
static void onRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  const uint8_t *mac = info->src_addr;
#else
static void onRecv(const uint8_t *mac, const uint8_t *data, int len) {
#endif
  if (len != (int)sizeof(GwCmd)) return;
  portENTER_CRITICAL(&mux);
  if (!cmdNew) {  // slot busy: drop, the client retries
    memcpy(&cmdSlot, data, sizeof cmdSlot);
    memcpy(cmdMac, mac, 6);
    cmdNew = true;
  }
  portEXIT_CRITICAL(&mux);
}

static void ensurePeer(const uint8_t *mac) {
  if (esp_now_is_peer_exist(mac)) return;
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, mac, 6);
  peer.channel = ESPNOW_CHANNEL;
  peer.ifidx = WIFI_IF_STA;
  peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) Serial.println("[espnow] add peer failed");
}

static void sendOut(const void *buf, size_t len) {
  esp_now_send(peerKnown ? peerMac : BCAST, (const uint8_t *)buf, len);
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
  esp_now_register_recv_cb(onRecv);
  ensurePeer(BCAST);
  clientLocked = memcmp(CLIENT_MAC, BCAST, 6) != 0;
  if (clientLocked) {
    memcpy(peerMac, CLIENT_MAC, 6);
    peerKnown = true;
    ensurePeer(peerMac);
  }
  uint8_t mac[6];
  esp_wifi_get_mac(WIFI_IF_STA, mac);
  Serial.printf("[espnow] gateway MAC %02X:%02X:%02X:%02X:%02X:%02X, channel %d, client %s\n", mac[0], mac[1],
                mac[2], mac[3], mac[4], mac[5], ESPNOW_CHANNEL, clientLocked ? "locked" : "OPEN (any sender)");
}

// ---------------- modem helpers ----------------
// Reads until tokA or tokB appears (returns 1 or 2) or the timeout hits (0). After a match it
// keeps reading for 150 ms so a trailing value (e.g. "+CMGS: 20") arrives complete.
static int readUntil(char *resp, size_t cap, const char *tokA, const char *tokB, uint32_t ms) {
  size_t n = 0;
  resp[0] = 0;
  uint32_t t0 = millis();
  int hit = 0;
  uint32_t hitAt = 0;
  while (millis() - t0 < ms) {
    while (modem.available()) {
      char c = (char)modem.read();
      if (n + 1 < cap) { resp[n++] = c; resp[n] = 0; }
    }
    if (!hit) {
      if (tokA && strstr(resp, tokA)) { hit = 1; hitAt = millis(); }
      else if (tokB && strstr(resp, tokB)) { hit = 2; hitAt = millis(); }
    } else if (millis() - hitAt > 150) {
      return hit;
    }
    delay(5);
  }
  return hit;
}

static void flushModem() { while (modem.available()) modem.read(); }

static bool sendAT(const char *cmd, char *resp, size_t cap, uint32_t ms) {
  flushModem();
  modem.print(cmd);
  modem.print("\r\n");
  return readUntil(resp, cap, "OK\r\n", "ERROR", ms) == 1;
}

static void pressPwrKey() {
#if MODEM_PWRKEY_PIN >= 0
  pinMode(MODEM_PWRKEY_PIN, OUTPUT);
  digitalWrite(MODEM_PWRKEY_PIN, MODEM_PWRKEY_LEVEL);
  delay(1200);
  digitalWrite(MODEM_PWRKEY_PIN, !MODEM_PWRKEY_LEVEL);
  delay(3000);
#endif
}

static bool modemStart() {
  char r[128];
  for (int i = 0; i < 10; i++) {
    if (sendAT("AT", r, sizeof r, 500)) {
      sendAT("ATE0", r, sizeof r, 500);
      Serial.println("[modem] AT OK");
      return true;
    }
  }
  Serial.println("[modem] no reply to AT - check TX/RX cross, GND, power, PWRKEY");
  return false;
}

static bool gnssPower(bool on) {
  char r[96];
  bool ok = sendAT(on ? "AT+CGNSSPWR=1" : "AT+CGNSSPWR=0", r, sizeof r, 2000);
  Serial.printf("[gnss] power %s -> %s\n", on ? "on" : "off", ok ? "OK" : "failed");
  return ok;
}

static void readSignal() {
  char r[96];
  int rssi = 99, ber = 0;
  signalDbm = 0;
  if (sendAT("AT+CSQ", r, sizeof r, 1000)) {
    const char *p = strstr(r, "+CSQ:");
    if (p && sscanf(p, "+CSQ: %d,%d", &rssi, &ber) >= 1 && rssi >= 0 && rssi <= 31)
      signalDbm = (int8_t)(-113 + 2 * rssi);
  }
}

// ---------------- argument checks (stop AT-command injection) ----------------
static bool numberOk(const char *s) {
  size_t n = strnlen(s, 24);
  if (n == 0 || n >= 24) return false;
  for (size_t i = 0; i < n; i++)
    if (!((s[i] >= '0' && s[i] <= '9') || (i == 0 && s[i] == '+'))) return false;
  return true;
}
// SMS body: printable ASCII plus \n (no control chars, so no Ctrl-Z/ESC). URL: no space or quote.
static bool textOk(const char *s, size_t cap, bool url) {
  size_t n = strnlen(s, cap);
  if (n == 0 || n >= cap) return false;
  for (size_t i = 0; i < n; i++) {
    uint8_t c = (uint8_t)s[i];
    if (c == '\n' && !url) continue;
    if (c < 0x20 || c >= 0x7F) return false;
    if (url && (c == '"' || c == ' ')) return false;
  }
  return true;
}

// ---------------- command handlers ----------------
static void setText(GwAck &a, const char *t) { strncpy(a.text, t, sizeof a.text - 1); }

static uint8_t doSms(const GwCmd &c, GwAck &a) {
  if (!numberOk(c.number) || !textOk(c.text, sizeof c.text, false)) return GW_RES_BAD_ARG;
  char r[160];
  if (!sendAT("AT+CMGF=1", r, sizeof r, 1000)) return GW_RES_FAIL;
  flushModem();
  modem.printf("AT+CMGS=\"%s\"\r\n", c.number);
  if (readUntil(r, sizeof r, ">", "ERROR", 5000) != 1) { setText(a, "no > prompt"); return GW_RES_FAIL; }
  modem.print(c.text);
  modem.write((uint8_t)0x1A);
  if (readUntil(r, sizeof r, "+CMGS:", "ERROR", 30000) == 1) {
    const char *p = strstr(r, "+CMGS:");
    if (p) a.detail = atoi(p + 6);
    setText(a, "SMS accepted by network");
    return GW_RES_OK;
  }
  setText(a, "SMS not confirmed");
  return GW_RES_FAIL;
}

static uint8_t doCall(const GwCmd &c, GwAck &a) {
  if (!numberOk(c.number)) return GW_RES_BAD_ARG;
  char r[96], cmd[48];
  snprintf(cmd, sizeof cmd, "ATD%s;", c.number);
  if (sendAT(cmd, r, sizeof r, 10000)) { setText(a, "dialing"); return GW_RES_OK; }
  setText(a, "dial failed");
  return GW_RES_FAIL;
}

static uint8_t doHangup(GwAck &a) {
  char r[96];
  bool ok = sendAT("ATH", r, sizeof r, 3000);
  if (!ok) ok = sendAT("AT+CHUP", r, sizeof r, 3000);
  setText(a, ok ? "hung up" : "hangup failed");
  return ok ? GW_RES_OK : GW_RES_FAIL;
}

static uint8_t doHttpGet(const GwCmd &c, GwAck &a) {
  if (!textOk(c.text, sizeof c.text, true)) return GW_RES_BAD_ARG;
  char r[200];
  char cmd[sizeof c.text + 32];
  snprintf(cmd, sizeof cmd, "AT+CGDCONT=1,\"IP\",\"%s\"", APN);
  sendAT(cmd, r, sizeof r, 2000);
  sendAT("AT+HTTPTERM", r, sizeof r, 2000);  // ignore: fails if no session is open
  if (!sendAT("AT+HTTPINIT", r, sizeof r, 5000)) { setText(a, "HTTPINIT failed"); return GW_RES_FAIL; }
  uint8_t res = GW_RES_FAIL;
  snprintf(cmd, sizeof cmd, "AT+HTTPPARA=\"URL\",\"%s\"", c.text);
  if (sendAT(cmd, r, sizeof r, 2000)) {
    flushModem();
    modem.print("AT+HTTPACTION=0\r\n");  // OK comes first, then "+HTTPACTION: 0,<status>,<len>"
    if (readUntil(r, sizeof r, "+HTTPACTION:", "ERROR", 30000) == 1) {
      int method = 0, status = 0, len = 0;
      const char *p = strstr(r, "+HTTPACTION:");
      if (p && sscanf(p, "+HTTPACTION: %d,%d,%d", &method, &status, &len) >= 2) {
        a.detail = status;
        snprintf(a.text, sizeof a.text, "HTTP %d, %d bytes", status, len);
        res = (status >= 200 && status < 300) ? GW_RES_OK : GW_RES_FAIL;
      }
    } else {
      setText(a, "no HTTPACTION result");
    }
  } else {
    setText(a, "bad URL param");
  }
  sendAT("AT+HTTPTERM", r, sizeof r, 2000);
  return res;
}

static uint8_t doStatus(GwAck &a) {
  char r[96], sim[16] = "?";
  int stat = -1;
  if (sendAT("AT+CPIN?", r, sizeof r, 1500)) {
    const char *p = strstr(r, "+CPIN:");
    if (p) sscanf(p, "+CPIN: %15s", sim);
  }
  if (sendAT("AT+CEREG?", r, sizeof r, 1500)) {
    const char *p = strstr(r, "+CEREG:");
    int n = 0;
    if (p) sscanf(p, "+CEREG: %d,%d", &n, &stat);
  }
  readSignal();
  a.detail = signalDbm;
  snprintf(a.text, sizeof a.text, "SIM %s reg %d (1/5=ok) %d dBm", sim, stat, signalDbm);
  return GW_RES_OK;
}

static void sendAck(const GwCmd &c, uint8_t result, int32_t detail, const char *text, GwAck *keep) {
  GwAck a = {};
  a.cmd_type = c.type;
  a.cmd_seq = c.seq;
  a.result = result;
  a.detail = detail;
  setText(a, text);
  gw_ack_seal(&a);
  sendOut(&a, sizeof a);
  if (keep) *keep = a;
}

static void handleCommand(const GwCmd &c, const uint8_t *mac) {
  if (!gw_cmd_valid(&c)) { Serial.println("[cmd] bad magic/CRC, dropped"); return; }
  if (clientLocked && memcmp(mac, CLIENT_MAC, 6) != 0) { Serial.println("[cmd] unknown sender, dropped"); return; }
  if (!peerKnown) {
    memcpy(peerMac, mac, 6);
    ensurePeer(peerMac);
    peerKnown = true;
    Serial.printf("[cmd] client learned: %02X:%02X:%02X:%02X:%02X:%02X\n", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  }

  if (haveLast && c.seq == lastSeq) {  // retry: repeat the stored result, do not run twice
    sendOut(&lastFinal, sizeof lastFinal);
    return;
  }

  sendAck(c, GW_RES_ACCEPTED, 0, "accepted", nullptr);
  Serial.printf("[cmd] #%lu type %u\n", (unsigned long)c.seq, c.type);

  GwAck a = {};
  uint8_t res;
  if (!modemOk) {
    res = GW_RES_MODEM_DOWN;
    setText(a, "modem not responding");
  } else {
    switch (c.type) {
      case GW_CMD_STATUS:   res = doStatus(a); break;
      case GW_CMD_SMS:      res = doSms(c, a); break;
      case GW_CMD_CALL:     res = doCall(c, a); break;
      case GW_CMD_HANGUP:   res = doHangup(a); break;
      case GW_CMD_HTTP_GET: res = doHttpGet(c, a); break;
      case GW_CMD_GNSS_ON:  gnssOn = gnssPower(true);  res = gnssOn ? GW_RES_OK : GW_RES_FAIL; break;
      case GW_CMD_GNSS_OFF: res = gnssPower(false) ? GW_RES_OK : GW_RES_FAIL; if (res == GW_RES_OK) gnssOn = false; break;
      default:              res = GW_RES_BAD_ARG; setText(a, "unknown command"); break;
    }
  }
  Serial.printf("[cmd] #%lu result %u: %s\n", (unsigned long)c.seq, res, a.text);
  sendAck(c, res, a.detail, a.text, &lastFinal);
  lastSeq = c.seq;
  haveLast = true;
}

// ---------------- GNSS telemetry ----------------
static void sendTelemetry() {
  GpsFix fix = {};
  if (modemOk) {
    char r[160];
    if (sendAT("AT+CGPSINFO", r, sizeof r, 1000)) gps_parse_cgpsinfo(r, &fix);
    else if (r[0] == 0) { modemOk = false; Serial.println("[modem] stopped answering"); }
    if (gpsSeq % CSQ_EVERY_N == 0) readSignal();
  }
  BinduGpsPacket p = {};
  p.seq = gpsSeq++;
  p.uptime_ms = millis();
  p.signal_dbm = signalDbm;
  p.flags = (modemOk ? GPS_FLAG_MODEM_OK : 0) | (gnssOn ? GPS_FLAG_GNSS_ON : 0);
  if (fix.valid) {
    p.flags |= GPS_FLAG_FIX_VALID;
    p.lat_e7 = (int32_t)(fix.lat * 1e7);
    p.lon_e7 = (int32_t)(fix.lon * 1e7);
    p.alt_cm = (int32_t)(fix.alt_m * 100.0);
    p.speed_kmh_x10 = (uint16_t)(fix.speed_kmh * 10.0);
    p.course_deg_x10 = (uint16_t)(fix.course_deg * 10.0);
    p.utc_date = fix.date_ddmmyy;
    p.utc_hhmmss = fix.time_hhmmss;
  }
  gps_packet_seal(&p);
  sendOut(&p, sizeof p);
  Serial.printf("#%lu %s | modem %s gnss %s csq %ddBm\n", (unsigned long)p.seq,
                fix.valid ? "FIX" : "NO FIX (location unknown)", modemOk ? "ok" : "DOWN", gnssOn ? "on" : "off",
                signalDbm);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n== ESP32 modem gateway (A7672S <-> ESP-NOW) ==");
  setupEspNow();
  modem.begin(MODEM_BAUD, SERIAL_8N1, MODEM_RX_PIN, MODEM_TX_PIN);
  pressPwrKey();
  modemOk = modemStart();
  if (modemOk) gnssOn = gnssPower(true);
}

void loop() {
  static uint32_t lastGps = 0, lastRetry = 0;

  if (cmdNew) {
    GwCmd c;
    uint8_t mac[6];
    portENTER_CRITICAL(&mux);
    memcpy(&c, &cmdSlot, sizeof c);
    memcpy(mac, cmdMac, 6);
    cmdNew = false;
    portEXIT_CRITICAL(&mux);
    handleCommand(c, mac);
  }

  if ((!modemOk || !gnssOn) && millis() - lastRetry > 10000) {
    lastRetry = millis();
    if (!modemOk) modemOk = modemStart();
    if (modemOk && !gnssOn) gnssOn = gnssPower(true);
  }

  if (millis() - lastGps >= GPS_PERIOD_MS) {
    lastGps = millis();
    sendTelemetry();
  }
  delay(5);
}
