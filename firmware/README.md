# Bindu firmware — implementation and local setup

Reviewed 13 November 2026. [Current status](../docs/current-status.md).

This directory is the ESP-IDF/FreeRTOS scaffold that the user built and booted as revision 9c8b2c4 on 27 October. The successful boot used ESP-IDF v5.5.6, XIAO ESP32-S3 Plus, 16 MB flash and 8 MB octal PSRAM. The main scaffold has not been newly validated. On 13 November the standalone diagnostic below was built, flashed and tested directly on COM3.

## What exists

Event dispatch, task/core priorities, power-mode state and component task loops exist. Sensor input functions and network/SMS/audio actions are stubs. Fall thresholds are experimental placeholders. Logged SMS messages do not send real SMS. OTA slot configuration and an app-valid call exist, but OTA update/rollback was not end-to-end tested.

The separate local D:\Bindu\tof-check program uses STSW-IMG009 ULD v3.5.5 to read VL53L1X on SDA GPIO5 and SCL GPIO6. Its ULD driver is now vendored into components/obstacle (see Obstacle warning). The restored standalone version is now tracked under [diagnostics/tof-check](diagnostics/tof-check/README.md). Its identity/ranging checks passed, accuracy did not, and intermittent I2C reads failed. See [Phase 1](../Phases/Phase%201/context.md) before importing it. Preserve the original ST license and exact source version. Do not copy the STM32 platform implementation into ESP-IDF.

## Build on the user's local computer

Activate the installed IDF PowerShell environment, then:

```powershell
Set-Location D:\Bindu\HealthBuddy\firmware
idf.py build
# Only after a successful build, with the intended board/port confirmed:
idf.py -p COM17 flash monitor
```

COM17 was the earlier computer's port; COM3 was verified on 13 November; check it after reconnecting. On 13 November the board was directly connected to E:\ClaudeDesktop\HealthBuddy on COM3; recheck the port and environment on the current computer. The tof-check diagnostic uses a factory partition layout; flashing this main firmware replaces it with Bindu's OTA layout. A normal sensor test does not require erase-flash or eFuse changes.

## Fall + SOS demo wiring

| Part | Pin / address | Notes |
|---|---|---|
| MPU-6050 | I2C 0x68; VCC 3V3, GND, SDA GPIO5 (D4), SCL GPIO6 (D5) | Accelerometer set to ±8 g, ~44 Hz filter, 100 Hz. Clone WHO_AM_I 0x74 is accepted |
| DRV2605L | I2C 0x5A, same SDA/SCL | ERM coin motor on OUT+/OUT-; EN pin high. Optional: if missing, buzzer only |
| Active buzzer | D0 = GPIO1 (+), GND (-) | Active high (`BUZZER_ACTIVE_LEVEL` in `feedback.h`) |
| SOS button | D1 = GPIO2 to GND | Internal pull-up; hold 1.5 s |
| CANCEL button | D2 = GPIO3 to GND | Internal pull-up; short press |

I2C runs at 100 kHz with internal pull-ups enabled in addition to the breakout pull-ups.

## How to demo

1. Build and flash: `idf.py -B build-demo build`, then `idf.py -p COMx flash monitor`.
2. Wait for `Bindu ready` and the boot beep.
3. **SOS:** hold the SOS button 1.5 s. Expect the SOS_CONFIRMED pattern, then `ALERT SENT: SOS (queued for uplink)` and, with the uplink configured, `SOS <id> delivered (HTTP 201)`.
4. **Fall:** tap or drop the MPU hard (> 2.5 g), then leave it still for 2 s. Log shows `impact x.xx g`, `|a| = ...` each second, then `Fall alert in 10 s - press CANCEL` with a tick each second.
5. **Cancel:** press CANCEL within 10 s: `Fall alert CANCELLED by user - nothing sent`. Otherwise `ALERT SENT: FALL x.x g`. Pressing CANCEL after that (device still in ALERT mode) sends FALL_CANCELLED, which closes the open fall alert on the dashboard. Pressing CANCEL after an SOS returns to DAY locally (CANCEL pattern, nothing sent; the caregiver acknowledges on the dashboard). ALERT mode also ends by itself after 10 min (logged).

A second fall during the countdown is ignored; CANCEL outside a countdown is ignored. SOS during a countdown overrides it.

## Alert uplink

`components/sync` POSTs FALL / SOS / FALL_CANCELLED and a HEARTBEAT (default every 60 s) to `POST /api/v1/events` ([backend/API.md](../backend/API.md)). Events sit in a 16-entry RAM queue and retry with 2-60 s backoff until the backend answers 2xx (200 = duplicate, already stored). Only 400/401 drop an event, with an error log. Each `event_id` is a UUID built from an NVS boot counter, a sequence number and the MAC, so retries are idempotent. Wi-Fi uses SNTP for `ts`; LTE uses the network clock (`AT+CCLK?`).

1. Run the backend on a laptop on the same Wi-Fi: `docker compose up -d db`, then in `backend/` `npm run migrate && npm run seed && npm run dev`. `seed` prints the device token (also in `backend/.device-token`; re-running `seed` revokes the old one). Express listens on all interfaces, port 3000. Find the laptop LAN IP with `ipconfig` and allow Node through Windows Firewall for private networks. Check from a phone: `http://<laptop-ip>:3000/api/v1/auth/me` should answer 401.
2. `idf.py -B build-demo menuconfig` > **Bindu alert uplink**: transport (Wi-Fi), Wi-Fi SSID/password (2.4 GHz), backend URL `http://<laptop-ip>:3000`, device id `bindu-001`, device token. `https://` URLs also work (ESP-IDF certificate bundle). The values are stored in `sdkconfig`, which is git-ignored. Never put them in `sdkconfig.defaults`.
3. Build and flash as above. Expect `uplink_wifi: Wi-Fi up, IP ...`, then `sync: ... delivered (HTTP 201)` for each alert. The event shows on the dashboard and the backend sends the SMS.

**LTE (A7670C), untested:** select *A7670C LTE modem* as the transport and set the APN (default `jionet`) and UART. Defaults are UART1, ESP TX GPIO43 (D6) → modem RXD, ESP RX GPIO44 (D7) ← modem TXD, 115200 baud. These pins are free because the console uses USB-Serial-JTAG. The ROM prints a few boot bytes on GPIO43 at reset. The driver does not toggle PWRKEY, so the modem must power on by itself. Check the modem board's UART logic level (3.3 V) and give it its own supply (2 A peaks). It builds but has not run on hardware; the first A7670C was damaged (reversed battery) before the UART link worked; awaiting a replacement. Test build: `idf.py -B build-lte -DSDKCONFIG=build-lte/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;<file containing CONFIG_BINDU_UPLINK_LTE=y>" build`.

## Integration boundaries

- Acquire/validate real sensor data before publishing events. Preserve raw distance, range validity, timestamps and bus faults; invalid/missing data must never imply a clear path.
- Allocate pins for buttons, I2C, UART, feedback and any contact sensing together. GPIO43/44 (D6/D7) are the default modem UART (console is USB-Serial-JTAG); see Alert uplink.
- Initial remote route: LTE/Wi-Fi HTTPS event -> backend -> httpSMS Android gateway. Direct modem SMS and calls are deferred. No credentials belong in firmware source.
- Local obstacle feedback should remain independent of internet once implemented. No camera integration is planned.

## Strap sensor and uplink persistence
- **Strap reed switch** (component `strap`): normally-open reed to GND on GPIO4 (XIAO D3, menuconfig *Bindu strap sensor*), internal pull-up, magnet closes it when the strap is fastened. LOW = closed, HIGH = open. A change must hold 200 ms, then `STRAP_OPEN` / `STRAP_CLOSED` goes through the uplink. At boot the state is reported once, after 3 s stable (an unwired pin floats open). Until it is wired, disable it with `CONFIG_BINDU_STRAP_ENABLE=n`. GPIO4 is also the SCL of the temporary tof-check diagnostic only.
- **Uplink queue** survives reboot: FALL / SOS / FALL_CANCELLED / STRAP_* are mirrored to NVS (namespace `sync`, blob `queue`, max 16), removed on delivery and reloaded at boot with the same event_id. HEARTBEAT is never stored.

## Vitals (MAX30102, arrived 10 Dec, not yet tested)
- Component `vitals`: MAX30102 at 0x57 on the shared I2C bus. Wiring: VIN 3V3, GND, SDA GPIO5, SCL GPIO6 (INT unused). Many breakouts have 1.8 V pull-ups or a regulator quirk: check that the board's SDA/SCL pull-ups go to 3.3 V (otherwise remove them and rely on the bus pull-ups).
- Absent sensor: the vitals task logs `MAX30102 not found` and ends; boot is not delayed or failed.
- Every `BINDU_VITALS_INTERVAL_S` (default 300) a ~20 s measurement runs (SpO2 mode, 100 Hz, 18-bit, 411 us); LEDs are in shutdown between measurements. Skipped in SAFETY mode. `vitals_measure_now()` starts one on demand; `vitals_get_latest(&hr,&spo2,&age_s)` returns the last good reading.
- Nothing is reported without finger contact or with an unstable signal. SpO2 is uncalibrated (`110 - 25*R`), demo only.
- Uplink: `{"device_id":...,"event_id":...,"type":"VITALS","value":<hr>,"hr":<bpm>,"spo2":<pct>,"ts":...,"mode":...}`. VITALS are not stored in NVS, at most 4 are queued, and they are dropped when the queue is full of alerts.
- Disable with `CONFIG_BINDU_VITALS_ENABLE=n` (menu *Bindu vitals*).

## Pin allocation (XIAO ESP32-S3 Plus)
Every pin is a Kconfig symbol (menu *Bindu pin allocation*; strap and modem pins stay in their own menus). `pins_check()` logs an error at boot if two modules share a GPIO. Defaults:

| Function | GPIO (XIAO label) | State |
|---|---|---|
| I2C SDA / SCL (MPU, DRV2605L, MAX30102, VL53L1X, 100 kHz) | 5 (D4) / 6 (D5) | in use |
| Buzzer | 1 (D0) | in use |
| SOS / CANCEL button | 2 (D1) / 3 (D2) | in use |
| Strap reed | 4 (D3) | in use |
| Modem UART TX / RX (LTE only) | 43 (D6) / 44 (D7) | in use (LTE) |
| I2S BCLK / WS | 7 (D8) / 8 (D9) | audio (I2S0, full duplex) |
| I2S mic DIN (INMP441) | 9 (D10) | audio (mic) |
| I2S amp DOUT (MAX98357A) | 38 (back pad) | audio (speaker) |
| Call / AI button | 11 (back pad D11) | buttons -> voice (gestures below) |
| MPU INT (optional) | 12 (back pad D12) | reserved |
| Battery ADC | 10 (ADC1) | in use if wired |
| GPS UART2 RX / TX (NEO-6M, only if `BINDU_GPS_ENABLE`) | 40 / 39 (back pads) | optional, off by default |

Avoid: GPIO0 (BOOT), 45/46 (strapping), 3 is only a JTAG strapping pin at reset (fine for the button), 19/20 (USB D-/D+), 21 (user LED), 26-37 (flash/PSRAM). The Plus's back pads D11+ are free GPIOs; the ADC1 battery pin must be GPIO1-10 (Wi-Fi owns ADC2). Verify the back-pad numbers against your board revision before soldering.
The mic and amp share BCLK/WS (one I2S bus, full duplex). Code uses these symbols, not literals.

## GPS location (NEO-6M, component `gps`, compile-only until the module arrives)
- Off by default: `CONFIG_BINDU_GPS_ENABLE` (menu *Bindu GPS (NEO-6M)*). Disabled or without a fix, events are sent exactly as before.
- Wiring: NEO-6M VCC to 3V3 (or 5V if the breakout has its own regulator, check it), GND, module TX → GPIO40 (ESP RX), module RX ← GPIO39 (ESP TX, optional, `-1` = not wired). UART2, 9600 baud. Pins are in *Bindu pin allocation*; with LTE enabled, the modem keeps UART1 on GPIO43/44 (LTE on UART2 is a build error).
- Parses `$GPRMC/$GNRMC` (status A) and `$GPGGA/$GNGGA` (quality, satellites, HDOP) with checksum check; `gps_get_last_fix()` returns the last valid fix and its age.
- SOS and FALL events get `"lat"`, `"lon"`, `"fix_age_s"` when the fix is younger than `BINDU_GPS_MAX_FIX_AGE_S` (default 600 s). The location is fixed when the event is queued and stored in NVS (blob layout `SYN2`; older `SYN1` queues are still restored). Untested on hardware.

## Obstacle warning (VL53L1X, component `obstacle`)
- VL53L1X at 0x29 on the shared I2C bus (100 kHz), ST ULD v3.5.5 vendored in `components/obstacle/vl53l1x` with its licence. Long-distance mode, 8x8 SPAD ROI, ~14 Hz. Absent sensor: logged, task ends.
- **Turn ON/OFF:** hold the forearm roughly horizontal (sensor facing forward) and steady for 1.5 s, then bend the wrist briskly. ON = triple pulse; OFF = long buzz. The same gesture turns it off; it also turns off after the arm hangs lowered for 5 s or after 60 s.
- Haptics (DRV2605L): < 0.5 m continuous, 0.5-1 m fast, 1-2 m slow, > 2 m silent. Optional buzzer pulse: `BINDU_OBST_BUZZER` (default n).
- Suspended (switched off silently) in ALERT mode / fall window and while the strap is open.
- Tuning (menu *Bindu obstacle warning*): forearm and bend gyro axes (defaults X / Y: set to your strap orientation), horizontal tolerance, steady time and gyro limit, bend threshold, timeouts, distance bands. `BINDU_OBST_DEBUG_LOG=y` logs arming, ignored bends and toggles to tune false activations.
- Shared I2C: the ESP-IDF i2c master driver locks the bus per transaction, so MPU, DRV2605L, MAX30102 and VL53L1X can be used from different tasks. The MPU is read only by the fall task; the gesture uses `fall_detect_get_sample()`.

## Stand-up guard
- `fall_detect.c` raises `BINDU_EVT_STAND_UP` when the wrist was still for 3 s (posture reference), then a rise burst (|a| deviates > 0.25 g) with the gravity direction changing by > 25 deg and holding steady for 2 s. Never while a fall impact is being evaluated.
- `alerts.c` turns it into `BINDU_EVT_STANDUP_WARNING` when vitals are fresh (< 10 min) with HR > 100 or SpO2 < 92, or always with `BINDU_STANDUP_DEMO_ALWAYS` (default y). Gentle double pulse, uplink event `STANDUP_WARNING` (not persisted), cooldown 2 min. Skipped in ALERT mode. The voice component plays the cached `sit_down` prompt on it.
- Thresholds in menu *Bindu stand-up guard*. Gesture thresholds are first guesses: tune on the wrist.

## Night mode and light sleep
- NIGHT mode: SNTP (Wi-Fi) or the modem clock (LTE) gives local time (`BINDU_TZ`, default `IST-5:30`); `BINDU_NIGHT_START_HOUR` 22 to `BINDU_NIGHT_END_HOUR` 6 (wraps midnight; `BINDU_NIGHT_MODE_ENABLE=n` disables). Until the clock is valid it stays DAY. ALERT and SAFETY win. SNTP server: `BINDU_NTP_SERVER`.
- Light sleep, off by default (`BINDU_LIGHT_SLEEP_ENABLE`, needs `PM_ENABLE` + tickless idle, both already in `sdkconfig.defaults`): CPU 40 MHz min, Wi-Fi modem sleep, GPIO wake on SOS/CANCEL/CALL and MPU6050 INT (`BINDU_PIN_MPU_INT`, GPIO12, motion interrupt armed only in NIGHT). Sleep is blocked while audio is on and during ALERT (`power_hold()`/`power_release()`). Build: `idf.py -B build-sleep -DSDKCONFIG=build-sleep/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.sleep" build`. Thresholds and wake behaviour untested on hardware; the 100 Hz fall-detect poll still wakes the CPU, so savings are unmeasured.

## Battery %
- Component `power`: ADC1 oneshot + calibration on `BINDU_PIN_BATTERY_ADC` (GPIO10), 16-sample average, EMA smoothing, simple 1S LiPo curve (3.3 V = 0 %, 4.2 V = 100 %), read every 60 s.
- Wiring: BAT+ - 100k - GPIO10 - 100k - GND (ratio 2.0 = `BINDU_BATTERY_DIVIDER_X1000` 2000). Seeed does not document the Plus's internal ADC_BAT divider ratio: if you use that path, calibrate the ratio against a multimeter. Charging voltage reads high.
- Uplink: every HEARTBEAT carries `"battery":<0-100>`; `BATTERY_LOW` (`"value"` and `"battery"` = %) is sent once below 15 % and re-armed above 20 %. Below 15 % the device also goes to SAFETY mode. Readings < 2.5 V (pin unwired) report nothing. Disable with `CONFIG_BINDU_BATTERY_ENABLE=n`.
- Backend note: new event types `STANDUP_WARNING` and `BATTERY_LOW` must be accepted by `/api/v1/events`.

## Voice: speaker, mic, AI assistant, calls (compile-only until the audio parts arrive)
Components `audio` (I2S driver) and `voice` (prompts, assistant, calls, wake word). Untested on hardware.

**Wiring** (one I2S bus, full duplex, 16 kHz):

| Part | Pin | XIAO |
|---|---|---|
| INMP441 VDD / GND | 3V3 / GND | |
| INMP441 L/R | GND (left channel) | |
| INMP441 SCK / WS / SD | BCLK / WS / mic DIN | GPIO7 / GPIO8 / GPIO9 |
| MAX98357A VIN / GND | 5V (or 3V3, quieter) / GND | |
| MAX98357A BCLK / LRC / DIN | BCLK / WS / amp DOUT | GPIO7 / GPIO8 / GPIO38 |
| MAX98357A SD / GAIN | leave open (on, (L+R)/2 mix, 9 dB) | |
| Speaker | MAX98357A OUT+ / OUT- (4-8 ohm) | |
| Call / AI button | GPIO11 to GND (internal pull-up) | |

**Call / AI button gestures**
- Idle: hold (>= 0.3 s) and speak, release to send to the assistant (max 15 s). Shorter taps are ignored.
- Idle: double-tap = call the caregiver (ringback tone until they accept).
- Incoming call (ringtone + haptic): press = accept. In ALERT mode the watch auto-answers after 5 s. If it stops ringing unanswered (caregiver hangs up or 30 s timeout), the watch publishes MISSED_CALL: two beeps + soft buzz and the cached `missed_call` prompt. The backend logs the missed call.
- Unanswered double-tap call (timeout or reject): error tone; the backend logs it and SMSes the caregiver "Bindu (<name>) tried to call you" (with a map link if a location is known).
- Dialing or in a call: press = hang up.
- While the assistant is talking: press = stop it and start a new question.
- SOS and CANCEL buttons are unchanged.

**Assistant**: the recording is POSTed as WAV to `/api/v1/voice/ask` (bearer token) and the WAV reply is played. `X-Action: sos` raises the normal SOS path after the reply; `X-Action: measure_vitals` calls `vitals_measure_now()`, waits for a new reading (max 45 s), then resends the same recording once. Errors play two low tones. Paused during calls.

**Calls**: WebSocket `/api/v1/call/ws` (Authorization header), kept open while Wi-Fi is up, reconnect backoff 1-30 s. JSON control `call/ring/accept/reject/hangup/busy`; audio = 20 ms binary frames (640 bytes s16le), jitter buffer (prefill 3 frames), mic ducked to 10 % while the caregiver talks (simple echo control, no AEC).

**Prompts**: `sit_down` (STANDUP_WARNING), `fall_check` (fall countdown starts), `sos_sent` (after SOS is queued), `low_battery` (LOW_BATTERY), `missed_call` (MISSED_CALL: an incoming call stopped ringing unanswered) are fetched from `/api/v1/voice/prompt/<name>` with If-None-Match, cached on the `storage` FAT partition (`/store/prompts`), refreshed at boot and every 24 h. Not cached = silent (buzzer/haptic as before). Played only when the voice task is idle.

**Wake word** (off by default): ESP-SR WakeNet, built-in English "Hi ESP" (`wn9_hiesp`). Build:
`idf.py -B build-ww -DSDKCONFIG=build-ww/sdkconfig -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;tools/sdkconfig.wakeword" build`;
`idf.py -B build-ww flash` also writes `srmodels.bin` (~285 KB) to the `model` partition. Detection starts a question with a start beep and VAD auto-stop (1 s of silence; cancelled after 5 s without speech). Listens only in DAY mode while idle (not during calls, recordings, playback or ALERT). A custom "Hey Bindu" needs a model from Espressif's custom wake word service.

**Kconfig**: menus *Bindu audio (I2S mic + amp)* (gain, volume, DMA) and *Bindu voice, AI assistant and calls* (record limits, gestures, timeouts, jitter, ducking, prompt refresh, wake word model/sensitivity).

**Limitations**
- LTE transport: assistant, calls and prompt download are Wi-Fi-only (logged at boot, error tone on use); cached prompts still play. LTE compile check: `-B build-lte -DSDKCONFIG=build-lte/sdkconfig -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;tools/sdkconfig.lte"`.
- A ring that arrives while the assistant is waiting for the backend is handled after the reply (no busy sent meanwhile; caller sees it ring).
- No acoustic echo cancellation: half-duplex-ish ducking only. Speaker volume / mic gain are first guesses.
- The recording buffer (480 KB) and replies (max 1 MB) live in PSRAM.
