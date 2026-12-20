// gw_proto.h — command / ack packets for the ESP-NOW modem gateway.
// Keep this file IDENTICAL in esp32_gateway/ and s3plus_client/ (also gps_packet.h).
//
// Telemetry (gateway -> client) reuses BinduGpsPacket (magic 0xB1) from gps_packet.h.
//   client -> gateway : GwCmd  (magic 0xB2)
//   gateway -> client : GwAck  (magic 0xB3), sent twice per command: ACCEPTED, then the result
#pragma once

#include <stddef.h>
#include <stdint.h>
#include "gps_packet.h"  // gps_crc16()

#define GW_CMD_MAGIC 0xB2
#define GW_ACK_MAGIC 0xB3
#define GW_VERSION   1

enum GwCmdType : uint8_t {
  GW_CMD_STATUS = 1,    // SIM + registration + signal
  GW_CMD_SMS,           // number + text
  GW_CMD_CALL,          // number (voice call, dial only)
  GW_CMD_HANGUP,
  GW_CMD_HTTP_GET,      // text = URL
  GW_CMD_GNSS_ON,
  GW_CMD_GNSS_OFF,
};

enum GwResult : uint8_t {
  GW_RES_ACCEPTED = 0,  // gateway got the command, still working
  GW_RES_OK,
  GW_RES_FAIL,          // modem answered ERROR or timed out
  GW_RES_BAD_ARG,       // number / text / URL rejected by the gateway
  GW_RES_MODEM_DOWN,    // modem does not answer AT
};

typedef struct __attribute__((packed)) {
  uint8_t  magic;       // GW_CMD_MAGIC
  uint8_t  version;     // GW_VERSION
  uint8_t  type;        // GwCmdType
  uint32_t seq;         // client counter; a repeat of the same seq is a retry, not a new command
  char     number[24];  // phone number, digits with optional leading +
  char     text[128];   // SMS body or URL, NUL-terminated
  uint16_t crc;
} GwCmd;

typedef struct __attribute__((packed)) {
  uint8_t  magic;       // GW_ACK_MAGIC
  uint8_t  version;
  uint8_t  cmd_type;
  uint8_t  result;      // GwResult
  uint32_t cmd_seq;     // seq of the command this answers
  int32_t  detail;      // SMS: +CMGS ref, HTTP: status code, STATUS: signal dBm
  char     text[48];    // short human-readable note
  uint16_t crc;
} GwAck;

typedef char gw_size_check[(sizeof(GwCmd) <= 250 && sizeof(GwAck) <= 250) ? 1 : -1];

static inline void gw_cmd_seal(GwCmd *c) {
  c->magic = GW_CMD_MAGIC;
  c->version = GW_VERSION;
  c->crc = gps_crc16((const uint8_t *)c, offsetof(GwCmd, crc));
}
static inline int gw_cmd_valid(const GwCmd *c) {
  return c->magic == GW_CMD_MAGIC && c->version == GW_VERSION &&
         c->crc == gps_crc16((const uint8_t *)c, offsetof(GwCmd, crc));
}
static inline void gw_ack_seal(GwAck *a) {
  a->magic = GW_ACK_MAGIC;
  a->version = GW_VERSION;
  a->crc = gps_crc16((const uint8_t *)a, offsetof(GwAck, crc));
}
static inline int gw_ack_valid(const GwAck *a) {
  return a->magic == GW_ACK_MAGIC && a->version == GW_VERSION &&
         a->crc == gps_crc16((const uint8_t *)a, offsetof(GwAck, crc));
}
