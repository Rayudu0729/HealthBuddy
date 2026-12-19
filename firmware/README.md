# Bindu firmware — implementation and local setup

Reviewed 13 November 2026. [Current status](../docs/current-status.md).

ESP-IDF/FreeRTOS scaffold built and booted as revision 9c8b2c4 on 27 October (ESP-IDF v5.5.6, XIAO ESP32-S3 Plus, 16 MB flash, 8 MB octal PSRAM). The main scaffold has not been newly validated. On 13 November the standalone diagnostic below was built, flashed and tested on COM3.

## What exists

Event dispatch, task/core priorities, power-mode state and component task loops. Sensor input functions and network/SMS/audio actions are stubs. Fall thresholds are experimental placeholders. Logged SMS messages do not send real SMS. OTA slot configuration and an app-valid call exist; OTA update/rollback was not tested end to end.

The standalone VL53L1X program (STSW-IMG009 ULD v3.5.5, SDA GPIO5, SCL GPIO6) is tracked in [diagnostics/tof-check](diagnostics/tof-check/README.md); its ULD driver is vendored into `components/obstacle`. Identity/ranging checks passed, accuracy did not, and intermittent I2C reads failed: see [Phase 1](../Phases/Phase%201/context.md) before importing it. Preserve the original ST license and exact source version; don't copy the STM32 platform implementation into ESP-IDF.

## Build

Activate the IDF PowerShell environment, then:

```powershell
Set-Location D:\Bindu\HealthBuddy\firmware
idf.py build
# Only after a successful build, with the intended board/port confirmed:
idf.py -p COM17 flash monitor
```

COM17 was the earlier computer's port; COM3 was verified on 13 November (board then on E:\ClaudeDesktop\HealthBuddy). Recheck port and environment after reconnecting. tof-check uses a factory partition layout; flashing this firmware replaces it with Bindu's OTA layout. A normal sensor test needs no erase-flash or eFuse change.

## Fall + SOS demo wiring

| Part | Pin / address | Notes |
|---|---|---|
| MPU-6050 | I2C 0x68; VCC 3V3, GND, SDA GPIO5 (D4), SCL GPIO6 (D5) | ±8 g, ~44 Hz filter, 100 Hz. Clone WHO_AM_I 0x74 accepted |
| DRV2605L | I2C 0x5A, same SDA/SCL | ERM coin motor on OUT+/OUT-; EN high. Optional: if missing, buzzer only |
| Active buzzer | MTMS back pad = GPIO42 (+), GND (-) | Active high (`BUZZER_ACTIVE_LEVEL` in `feedback.h`). Moved from D0 on 19 Dec for the HW-827 |
| HW-827 pulse sensor | S → D0 = GPIO1 (ADC1), + → 3V3, − → GND | Analog, heart rate only |
| SOS button | D1 = GPIO2 to GND | Internal pull-up; hold 3 s |
| CANCEL button | D2 = GPIO3 to GND | Internal pull-up; short press |

I2C runs at 100 kHz with internal pull-ups on top of the breakout pull-ups.

## Demo

1. `idf.py -B build-demo build`, then `idf.py -p COMx flash monitor`.
2. Wait for `Bindu ready` and the boot beep.
3. **SOS:** hold SOS 1.5 s. Expect the SOS_CONFIRMED pattern, `ALERT SENT: SOS (queued for uplink)` and, with uplink configured, `SOS <id> delivered (HTTP 201)`.
4. **Fall:** with the sensor strapped on, sit down low and drop the forearm hard onto a thick cushion, then rest (controlled movement; do not ask anyone to really fall). About 2 s after the impact the log shows `model: FALL` or `model: no fall` with its probability, plus `old rule: FALL` if the original rule (> 2.5 g, then 2 s still) agrees. Only the model raises the alert (`BINDU_FALL_USE_OLD_RULE` switches back). Tapping or dropping the bare sensor may be rejected; the model is untested on hardware ([ml/fall](../ml/fall/README.md)). On FALL: `Fall alert in 15 s - press CANCEL` with a tick per second.
5. **Cancel:** CANCEL within 15 s: `Fall alert CANCELLED by user - nothing sent`; otherwise `ALERT SENT: FALL x.x g`. CANCEL after that (still ALERT mode) sends FALL_CANCELLED, closing the open fall alert on the dashboard. CANCEL after an SOS returns to DAY locally (nothing sent; the caregiver acknowledges on the dashboard). ALERT mode also ends after 10 min (logged).

A second fall during the countdown is ignored; CANCEL outside a countdown is ignored; SOS during a countdown overrides it.

## Alert uplink

`components/sync` POSTs FALL / SOS / FALL_CANCELLED and a HEARTBEAT (default every 60 s) to `POST /api/v1/events` ([backend/API.md](../backend/API.md)). Events sit in a 16-entry RAM queue and retry with 2-60 s backoff until the backend answers 2xx (200 = duplicate, already stored); only 400/401 drop an event (error log; 401 with a paired token un-pairs, see below). `event_id` is a UUID from an NVS boot counter, sequence number and MAC, so retries are idempotent. Wi-Fi uses SNTP for `ts`; LTE uses the network clock (`AT+CCLK?`).

1. Run the backend on a laptop on the same Wi-Fi: `docker compose up -d db`, then in `backend/` `npm run migrate && npm run seed && npm run dev`. `seed` prints the device token (also in `backend/.device-token`; re-running `seed` revokes the old one). Express listens on all interfaces, port 3000. Find the LAN IP with `ipconfig`, allow Node through Windows Firewall for private networks. Check from a phone: `http://<laptop-ip>:3000/api/v1/auth/me` should answer 401.
2. `idf.py -B build-demo menuconfig` > **Bindu alert uplink**: transport (Wi-Fi), SSID/password (2.4 GHz), backend URL `http://<laptop-ip>:3000`; for a dev override also device id `bindu-001` and device token (empty token = pair by code, below). `https://` also works (ESP-IDF certificate bundle). Values live in git-ignored `sdkconfig`; never in `sdkconfig.defaults`.
3. Build and flash. Expect `uplink_wifi: Wi-Fi up, IP ...`, then `sync: ... delivered (HTTP 201)` per alert. The event shows on the dashboard and the backend sends the SMS.

**Pairing by code (untested on hardware).** Leave *Device token* empty (default) and the watch pairs itself; a non-empty menuconfig token is a dev override that always wins (pairing and re-pairing disabled, 401 drops the event as before). Unpaired, once the link is up the sync task calls `POST /api/v1/pair/start` with `hardware_id` (Wi-Fi STA MAC, 12 lowercase hex) and logs `W sync: ===== PAIRING CODE 482190 (10 min) - Bindu app > Add watch =====` (again every 30 s). The watch says the code via `POST /api/v1/pair/audio` (Wi-Fi + speaker; needs `OPENROUTER_API_KEY` on the backend), otherwise it beeps each digit (n beeps, 0 = 10, played twice). Short CANCEL replays it. It polls `/pair/status` every `BINDU_PAIR_POLL_S` (5 s); when the caregiver enters the code in the app (Add watch) the token and device id are saved to NVS (namespace `pair`), `PAIRED as <id>` is logged with the ALERT_SENT buzz, and queued events go out. An expired code is replaced automatically.
- While unpaired: events still queue (and persist), no heartbeats. **SOS/FALL while unpaired are local only:** error tone (`NOT_PAIRED` buzz, plus the speaker error tone for SOS), log `not paired - SOS is local only`; the "help is on the way" prompt is never played.
- Re-pair: hold CANCEL `BINDU_REPAIR_HOLD_S` (10 s, ignored in ALERT mode): long buzz, best-effort `POST /pair/release`, token and queue cleared, new code. A 401 on `/events` with a paired token (watch removed in the app) does the same.
- Voice, prompts and the call socket use the runtime token; the call socket is closed when the token changes. LTE: pairing requests use `AT+HTTPREAD` for the reply (compile-only).

**BLE setup (compile-only, untested on hardware).** `BINDU_BLE_SETUP` (default y, Wi-Fi builds; needs BT/NimBLE, set in `sdkconfig.defaults`) uses ESP-IDF `wifi_provisioning` over BLE, security 1 with a proof-of-possession. It starts at boot when no Wi-Fi is configured (NVS or menuconfig SSID) or the watch is not paired, and after the CANCEL-hold re-pair (that reboots the watch if BLE memory was already freed). Short beep-beep-long cue when it starts.
- Setup code (PoP): 8 characters, made once and kept in NVS (`blesetup`/`pop`); print it on the sticker. Every boot logs `I ble_setup: Setup code (PoP): XXXXXXXX  name: BINDU_A1B2C3` (name = last 3 Wi-Fi MAC bytes). It is never sent over the network. `idf.py erase-flash` makes a new one.
- The app sends Wi-Fi via the standard `prov-config`; credentials are saved to NVS and win over menuconfig SSID/password (menuconfig stays a dev fallback). Wrong credentials: endpoint reports `wifi:"failed"` and the app can retry.
- Custom endpoint `bindu-pair` (request ignored) answers `{"wifi":"idle|connecting|connected|failed","pair":"none|code|paired|error","code":"123456","expires_in":587}`; `code`/`expires_in` only when `pair` is `code`. The pairing code is the same one the watch says aloud.
- BLE stops ~5 s after pairing is done (and Wi-Fi up) or after `BINDU_BLE_SETUP_TIMEOUT_S` (900 s), and frees the BT memory. The spoken/beeped code flow still works without BLE. LTE builds have BT off (BLE setup for LTE is a follow-up).

**LTE (A7670C), untested:** select *A7670C LTE modem* as transport and set the APN (default `jionet`) and UART. Defaults: UART1, ESP TX GPIO43 (D6) → modem RXD, ESP RX GPIO44 (D7) ← modem TXD, 115200 baud (free because the console uses USB-Serial-JTAG; the ROM prints a few boot bytes on GPIO43 at reset). The driver does not toggle PWRKEY, so the modem must power on by itself. Check the modem board's UART logic level (3.3 V) and give it its own supply (2 A peaks). It builds but has not run on hardware; the first A7670C was damaged (reversed battery) before the UART link worked; awaiting a replacement. Test build: `idf.py -B build-lte -DSDKCONFIG=build-lte/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;<file containing CONFIG_BINDU_UPLINK_LTE=y>" build`.

## Integration boundaries

- Acquire/validate real sensor data before publishing events. Keep raw distance, range validity, timestamps and bus faults; invalid/missing data must never imply a clear path.
- Allocate pins for buttons, I2C, UART, feedback and contact sensing together. GPIO43/44 (D6/D7) are the default modem UART.
- Remote route: LTE/Wi-Fi HTTPS event -> backend -> httpSMS Android gateway. Direct modem SMS is deferred; LTE builds make caregiver calls through the modem (see Voice). No credentials in firmware source.
- Local obstacle feedback stays independent of the internet. No camera integration planned.

## Strap sensor and uplink persistence
- **Strap reed switch** (component `strap`): normally-open reed to GND on GPIO4 (XIAO D3, menuconfig *Bindu strap sensor*), internal pull-up, magnet closes it when fastened. LOW = closed, HIGH = open. A change must hold 200 ms, then `STRAP_OPEN` / `STRAP_CLOSED` goes through the uplink. At boot the state is reported once after 3 s stable (an unwired pin floats open). Until wired, disable with `CONFIG_BINDU_STRAP_ENABLE=n`. GPIO4 is also SCL of the temporary tof-check diagnostic only.
- **Uplink queue** survives reboot: FALL / SOS / FALL_CANCELLED / STRAP_* are mirrored to NVS (namespace `sync`, blob `queue`, max 16), removed on delivery, reloaded at boot with the same event_id. HEARTBEAT is never stored.

## Vitals (HW-827 pulse sensor, 19 Dec, code only: not compiled with ESP-IDF, not tested on hardware)
- Component `vitals`: HW-827 analog pulse sensor, S → D0/GPIO1 (`BINDU_PIN_PULSE_ADC`, ADC1 only, -1 = off), + → 3V3, − → GND. Heart rate only: the HW-827 has no SpO2. It replaces the MAX30102 (driver removed). Its LED is always on (powered from 3V3).
- ADC1 is shared with the battery monitor through component `adc1` (one oneshot unit, reads behind a mutex). Bridge builds (`BINDU_CALL_BRIDGE`) need D0 for the call ADC, so the pulse pin defaults to -1 there.
- Every `BINDU_VITALS_INTERVAL_S` (default 300) a ~20 s measurement samples the pin at 100 Hz (12-bit, 12 dB). Skipped in SAFETY mode. `vitals_measure_now()` starts one on demand; `vitals_get_latest(&hr,&age_s)` returns the last good reading.
- Algorithm (`vitals_algo.c`): drop a railed pin (< 40 or > 4055 counts), DC removal + 4-sample moving average, peaks above 40 % of the envelope, median of the last 7 beat intervals. Nothing is reported unless the pulse amplitude is 12..1400 counts for 3 s and at least 5 intervals agree within ±20 %. Checked on a PC with synthetic signals (72/55/110 bpm read correctly; flat, unwired, random noise and irregular rhythm report nothing); thresholds are first guesses, untested on a real finger.
- Uplink: `{"device_id":...,"event_id":...,"type":"VITALS","value":<hr>,"hr":<bpm>,"ts":...,"mode":...}` (no `spo2`; the backend accepts HR-only VITALS since 19 Dec). Not stored in NVS; at most 4 queued; dropped when the queue is full of alerts.
- Disable with `CONFIG_BINDU_VITALS_ENABLE=n` (menu *Bindu vitals*).

## Pin allocation (XIAO ESP32-S3 Plus)
Every pin is a Kconfig symbol (menu *Bindu pin allocation*; strap and modem pins stay in their own menus). `pins_check()` logs an error at boot if two modules share a GPIO. Code uses these symbols, not literals.

| Function | GPIO (XIAO label) | State |
|---|---|---|
| I2C SDA / SCL (MPU, DRV2605L, VL53L1X, OLED, 100 kHz) | 5 (D4) / 6 (D5) | in use |
| HW-827 pulse signal (ADC1) | 1 (D0) | in use (19 Dec) |
| Buzzer | 42 (MTMS back pad) | in use (moved from D0 on 19 Dec) |
| SOS / CANCEL button | 2 (D1) / 3 (D2) | in use |
| Strap reed | 4 (D3) | in use |
| Modem UART TX / RX (LTE or modem GNSS) | 43 (D6) / 44 (D7) | in use (LTE / modem GNSS) |
| I2S BCLK / WS | 7 (D8) / 8 (D9) | audio (I2S0, full duplex) |
| I2S mic DIN (INMP441) | 9 (D10) | audio (mic) |
| I2S amp DOUT (MAX98357A) | 38 (back pad) | audio (speaker) |
| Call / AI button | 11 (back pad D19 on XIAO ESP32-S3 Plus) | buttons -> voice |
| MPU INT (optional) | 12 (back pad D12) | reserved |
| Battery ADC | 10 (ADC1) | in use if wired |
| Call bridge ADC / sigma-delta out (`BINDU_CALL_BRIDGE` only; HW-827 then off) | 1 (D0) / 41 (MTDI pad) | LTE bridge build |
| GPS UART2 RX / TX (NEO-6M, only if `BINDU_GPS_ENABLE`) | 40 / 39 (back pads) | optional, off by default; modem GNSS uses the modem UART (43 / 44) instead |

Avoid: GPIO0 (BOOT), 45/46 (strapping), 19/20 (USB D-/D+), 21 (user LED), 26-37 (flash/PSRAM). GPIO3 is only a JTAG strapping pin at reset (fine for the button). The Plus's back pads D11+ are free GPIOs; the ADC1 battery pin must be GPIO1-10 (Wi-Fi owns ADC2). Verify back-pad numbers against your board revision before soldering. Mic and amp share BCLK/WS (one I2S bus, full duplex).

## GPS location (component `gps`, compile-only until hardware arrives)
- Off by default: `CONFIG_BINDU_GPS_ENABLE` (menu *Bindu GPS*, source choice NEO-6M or A7672S modem). Disabled or without a fix, events are sent exactly as before.
- Wiring: VCC to 3V3 (or 5V if the breakout has its own regulator, check it), GND, module TX → GPIO40 (ESP RX), module RX ← GPIO39 (ESP TX, optional, `-1` = not wired). UART2, 9600 baud. With LTE enabled the modem keeps UART1 on GPIO43/44 (LTE on UART2 is a build error).
- Wi-Fi showcase without a modem: overlay `tools/sdkconfig.wifi-neo6m` moves the NEO-6M onto the modem's wires (module TX → D7/GPIO44, RX ← D6/GPIO43), so no back-pad soldering. Build with `idf.py -B build-wifineo -DSDKCONFIG=build-wifineo/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.wifi-neo6m" build`. Wiring: [forearm-wiring-wifi-neo6m.svg](../docs/forearm-wiring-wifi-neo6m.svg). Expected log: `NEO-6M on UART2 RX=GPIO44 TX=GPIO43 @9600`. Not compiled yet, untested on hardware.
- Parses `$GPRMC/$GNRMC` (status A) and `$GPGGA/$GNGGA` (quality, satellites, HDOP) with checksum; `gps_get_last_fix()` returns the last valid fix and its age.
- SOS and FALL events get `"lat"`, `"lon"`, `"fix_age_s"` when the fix is younger than `BINDU_GPS_MAX_FIX_AGE_S` (default 600 s). Location is fixed when the event is queued and stored in NVS (blob layout `SYN2`; older `SYN1` queues still restored). Untested on hardware.
- On-demand location (`BINDU_LOCATE_POLL_S`, menu *Bindu alert uplink*, default 30 s, 0 = off): when no alert is queued and the link is already up, the sync task polls `POST /api/v1/device/location/poll`. "Locate now" -> one `POST /api/v1/device/location` with the last fix (`status` `fix` + `lat`/`lon`/`fix_age_s`/`sats`/`hdop`, else `no_fix`; `disabled` without `BINDU_GPS_ENABLE`). Tracking -> the same upload every `interval_s` (backend default 15 s) until the backend says stop or the session time is over (max 15 min). Never brings the link up or powers the GPS just for this. Uses the stored fix, so with modem GNSS it is at most `BINDU_GPS_MODEM_POLL_S` old. Wi-Fi and LTE; not compiled or tested on hardware yet.
- Modem GNSS source (`BINDU_GPS_SOURCE_MODEM`): powers the A7672S GNSS (`AT+CGNSSPWR=1`) and reads `AT+CGNSSINFO` every `BINDU_GPS_MODEM_POLL_S` (default 30 s, 10 s in the overlays because zones ignore fixes older than 60 s). Uses the modem UART (GPIO43/44); the modem's GNSS antenna must be fitted, with open sky. Two ways: overlay `tools/sdkconfig.lte-gnss` (LTE uplink, polled by the sync task) or `tools/sdkconfig.wifi-gnss` (Wi-Fi uplink, modem only as GPS, no SIM). Expected log: `modem GNSS on`, `no fix yet`, then `first fix <lat>,<lon>`. Untested on hardware.

## Obstacle warning (VL53L1X, component `obstacle`)
- VL53L1X at 0x29 on the shared I2C bus (100 kHz), ST ULD v3.5.5 vendored in `components/obstacle/vl53l1x` with its licence. Long-distance mode, 8x8 SPAD ROI, ~14 Hz. Absent sensor: logged, task ends.
- **ON/OFF:** hold the forearm roughly horizontal (sensor forward) and steady 1.5 s, then bend the wrist briskly. ON = triple pulse; OFF = long buzz. The same gesture turns it off; it also turns off after the arm hangs lowered 5 s or after 60 s.
- Haptics (DRV2605L): < 0.5 m continuous, 0.5-1 m fast, 1-2 m slow, > 2 m silent. Optional buzzer pulse: `BINDU_OBST_BUZZER` (default n).
- Suspended (switched off silently) in ALERT mode / fall window and while the strap is open.
- Tuning (menu *Bindu obstacle warning*): forearm and bend gyro axes (defaults X / Y: set to your strap orientation), horizontal tolerance, steady time, gyro limit, bend threshold, timeouts, distance bands. `BINDU_OBST_DEBUG_LOG=y` logs arming, ignored bends and toggles.
- Shared I2C: the ESP-IDF i2c master driver locks per transaction, so MPU, DRV2605L, VL53L1X and the OLED can be used from different tasks. Only the fall task reads the MPU; the gesture uses `fall_detect_get_sample()`.

## Stand-up guard
- `fall_detect.c` raises `BINDU_EVT_STAND_UP` when the wrist was still 3 s (posture reference), then a rise burst (|a| deviates > 0.25 g) with the gravity direction changing by > 25 deg and holding steady 2 s. Never while a fall impact is being evaluated.
- `alerts.c` turns it into `BINDU_EVT_STANDUP_WARNING` when vitals are fresh (< 10 min) with HR > 100 (no SpO2 limit since the HW-827), or always with `BINDU_STANDUP_DEMO_ALWAYS` (default n; an existing `sdkconfig` keeps its old y). Gentle double pulse, uplink event `STANDUP_WARNING` (not persisted), cooldown 2 min. Skipped in ALERT mode. The voice component plays the cached `sit_down` prompt.
- Thresholds in menu *Bindu stand-up guard*; gesture thresholds are first guesses: tune on the wrist.

## Night mode and light sleep
- NIGHT mode: SNTP (Wi-Fi) or modem clock (LTE) gives local time (`BINDU_TZ`, default `IST-5:30`); `BINDU_NIGHT_START_HOUR` 22 to `BINDU_NIGHT_END_HOUR` 6 (wraps midnight; `BINDU_NIGHT_MODE_ENABLE=n` disables). DAY until the clock is valid. ALERT and SAFETY win. SNTP server: `BINDU_NTP_SERVER`.
- Light sleep, off by default (`BINDU_LIGHT_SLEEP_ENABLE`, needs `PM_ENABLE` + tickless idle, both in `sdkconfig.defaults`): CPU 40 MHz min, Wi-Fi modem sleep, GPIO wake on SOS/CANCEL/CALL and MPU6050 INT (`BINDU_PIN_MPU_INT`, GPIO12, motion interrupt armed only in NIGHT). Sleep is blocked while audio is on and during ALERT (`power_hold()`/`power_release()`). Build: `idf.py -B build-sleep -DSDKCONFIG=build-sleep/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.sleep" build`. Thresholds and wake behaviour untested on hardware; the 100 Hz fall-detect poll still wakes the CPU, so savings are unmeasured.

## Battery %
- Component `power`: ADC1 oneshot + calibration on `BINDU_PIN_BATTERY_ADC` (GPIO10), 16-sample average, EMA smoothing, simple 1S LiPo curve (3.3 V = 0 %, 4.2 V = 100 %), read every 60 s.
- Wiring: BAT+ - 100k - GPIO10 - 100k - GND (ratio 2.0 = `BINDU_BATTERY_DIVIDER_X1000` 2000). Seeed doesn't document the Plus's internal ADC_BAT divider ratio: if you use that path, calibrate against a multimeter. Charging voltage reads high.
- Uplink: every HEARTBEAT carries `"battery":<0-100>`; `BATTERY_LOW` (`"value"` and `"battery"` = %) is sent once below 15 % and re-armed above 20 %. Below 15 % the device also goes to SAFETY mode. Readings < 2.5 V (pin unwired) report nothing. Disable with `CONFIG_BINDU_BATTERY_ENABLE=n`.
- Backend note: `STANDUP_WARNING` and `BATTERY_LOW` must be accepted by `/api/v1/events`.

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

**Call / AI button gestures** (SOS and CANCEL unchanged)
- Idle: hold (>= 0.3 s) and speak, release to send to the assistant (max 15 s). Shorter taps ignored.
- Idle: triple-tap (each tap within 0.5 s) = talk to the assistant hands-free: a listening tone, then it records until you stop speaking (press again to send early). Untested on hardware.
- Idle: double-tap = call the caregiver (ringback tone until they accept). The call starts 0.5 s after the second tap, once no third tap follows.
- Incoming call (ringtone + haptic): press = accept. In ALERT mode the watch auto-answers after 5 s. If it stops ringing unanswered (caregiver hangs up or 30 s timeout), the watch publishes MISSED_CALL: two beeps + soft buzz and the cached `missed_call` prompt; the backend logs it.
- Unanswered double-tap call (timeout or reject): error tone; the backend logs it and SMSes the caregiver "Bindu (<name>) tried to call you" (with a map link if a location is known). Wi-Fi calls only.

**Modem calls (LTE builds, `BINDU_CALL_ENABLE`), compile-only, untested on hardware**
- Same button gestures and states, carried by AT commands: double-tap = `ATD<number>;`, press while ringing = `ATA`, hang-up/reject = `AT+CHUP`. Connected on `VOICE CALL: BEGIN`; ended on `VOICE CALL: END`, `NO CARRIER`, `BUSY`, `NO ANSWER` or `MISSED_CALL`.
- Numbers: `POST /api/v1/device/call-numbers` (emergency contacts in order, else `CAREGIVER_SMS_TO`) after pairing and every `BINDU_CALL_NUMBERS_REFRESH_S` (900 s); kept in NVS, cleared when unpaired. The watch dials the first one.
- Incoming: caller ID (`AT+CLIP=1`) must match one of the numbers (last 10 digits); other or withheld callers are rejected with `AT+CHUP`. ALERT auto-answer applies to caregivers only.
- The sync task owns the modem UART: it scans every modem line for these messages (also during HTTP requests) and checks for call requests every 200 ms. A request can still wait behind a running HTTP request or LTE bring-up.
- Call audio: the A7672S has no PCM/I²S (hardware design: analog MIC and SPK only; the board's CLK/CS/MOSI/MISO are 1.8 V SPI). Default: a mic and speaker on the modem's M±/S±. The watch speaker plays ring and ringback tones. No "tried to call you" SMS for modem calls.
- **Analog bridge** (`BINDU_CALL_BRIDGE`, overlay `tools/sdkconfig.lte-bridge`, compile-only, untested): calls use the INMP441 and MAX98357A. Modem S+ → 1 µF → node biased by 100k to 3V3 and 100k to GND → 1k → D0/GPIO1 (ADC1, 16 kHz DMA, DC removed). INMP441 → sigma-delta on GPIO41 (MTDI pad, 16 kHz from a gptimer) → 4.7k → node with 10 nF to GND → 1 µF → 47k → node with 1k to GND → 1 µF → modem M+; M− to GND, S− open. The buzzer moves to GPIO42 (MTMS pad). Gains: `BINDU_CALL_BRIDGE_RX_GAIN_PCT` / `_TX_GAIN_PCT`; the existing mic ducking limits echo. During a bridged call ADC1 runs in continuous mode, so battery % is skipped. Component values are starting points: check levels with a scope or by ear.
- Dialing or in a call: press = hang up.
- While the assistant is talking: press = stop it and start a new question.

**LTE PPP (AI voice over LTE)** (`BINDU_LTE_PPP`, overlay `tools/sdkconfig.lte-ppp`, compile-only, untested on hardware)
- Build: `idf.py -B build-lte-ppp -DSDKCONFIG=build-lte-ppp/sdkconfig "-DSDKCONFIG_DEFAULTS=sdkconfig.defaults;tools/sdkconfig.lte;tools/sdkconfig.lte-ppp" build`. Pulls the managed component `espressif/esp_modem` (2.1.x) only for this option.
- The modem runs as a network link instead of AT+HTTP: first AT handshake at `BINDU_LTE_BAUD` (115200), then `AT+IPR` to `BINDU_LTE_PPP_BAUD` (921600; back to 115200 if the modem stops answering), SIM and registration checks, `AT+CCLK?` for the clock, then CMUX (`AT+CMUX=0`, SIM7600-class DCE).
- CMUX channel 1 (DLC1): PPP (`AT+CGDCONT` with the APN, `ATD*99#`) as a normal esp_netif. Uplink, pairing, location, prompts and the AI assistant use esp_http_client exactly like Wi-Fi.
- CMUX channel 2 (DLC2): AT commands for calls (`ATD`/`ATA`/`AT+CHUP`, caregiver-only `+CLIP` filter, call events to the voice task), GNSS polling and the clock. URCs (RING, +CLIP, VOICE CALL, NO CARRIER...) come through esp_modem's URC hook (`ESP_MODEM_URC_HANDLER`).
- No RTS/CTS: UART RX buffer `BINDU_LTE_PPP_RX_BUF` (16 KB); esp_modem logs `HW FIFO Overflow` / `Ring Buffer Full`, CMUX errors are logged with a count. No IP 60 s after CMUX = leave CMUX and start over (the A7670 family is known not to exit CMUX cleanly).
- Not checked on hardware: CMUX on the A7672S, which channel gets the call URCs, a voice call while PPP is up, 921600 baud without flow control. Without CMUX the watch has no LTE data (no silent fallback that would drop calls).

**Assistant**: the recording is POSTed as WAV to `/api/v1/voice/ask` (bearer token) and the WAV reply is played. `X-Action: sos` raises the normal SOS path after the reply; `X-Action: measure_vitals` calls `vitals_measure_now()`, waits for a new reading (max 45 s), then resends the same recording once. Errors play two low tones. Paused during calls.

**Calls**: WebSocket `/api/v1/call/ws` (Authorization header), kept open while Wi-Fi is up, reconnect backoff 1-30 s. JSON control `call/ring/accept/reject/hangup/busy`; audio = 20 ms binary frames (640 bytes s16le), jitter buffer (prefill 6 frames; delay left by a late burst is removed), mic ducked to 30 % while the caregiver talks (simple echo control, no AEC).

**Prompts**: `sit_down` (STANDUP_WARNING), `fall_check` (fall countdown starts), `sos_sent` (after SOS is queued), `low_battery` (LOW_BATTERY), `missed_call` (MISSED_CALL) are fetched from `/api/v1/voice/prompt/<name>` with If-None-Match, cached on the `storage` FAT partition (`/store/prompts`), refreshed at boot and every 24 h. Not cached = silent (buzzer/haptic as before). Played only when the voice task is idle.

**Wake word** (off by default): ESP-SR WakeNet, built-in English "Hi ESP" (`wn9_hiesp`). Build:
`idf.py -B build-ww -DSDKCONFIG=build-ww/sdkconfig -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;tools/sdkconfig.wakeword" build`;
`idf.py -B build-ww flash` also writes `srmodels.bin` (~285 KB) to the `model` partition. Detection starts a question with a start beep and VAD auto-stop (1 s silence; cancelled after 5 s without speech). Listens only in DAY mode while idle (not during calls, recordings, playback or ALERT). A custom "Hey Bindu" needs a model from Espressif's custom wake word service.

**Kconfig**: menus *Bindu audio (I2S mic + amp)* (gain, volume, DMA) and *Bindu voice, AI assistant and calls* (record limits, gestures, timeouts, jitter, ducking, prompt refresh, wake word model/sensitivity).

**Limitations**
- LTE transport (AT+HTTP): assistant and prompt download are Wi-Fi-only (logged at boot, error tone on use); cached prompts still play. With `BINDU_LTE_PPP` they go over LTE (above, untested). Calls use the modem (above). LTE compile check: `-B build-lte -DSDKCONFIG=build-lte/sdkconfig -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;tools/sdkconfig.lte"`.
- A ring arriving while the assistant waits for the backend is handled after the reply (no busy sent meanwhile).
- No acoustic echo cancellation: half-duplex-ish ducking only. Speaker volume / mic gain are first guesses.
- The recording buffer (480 KB), replies (max 1 MB) and the call jitter buffer (16 KB) live in PSRAM.

**Memory** (19 Dec, not built or measured on hardware yet): 8 MB PSRAM is mostly free; internal RAM (~370 KB at boot on the 2 Dec build) is the tight part. `sdkconfig.defaults` sends Wi-Fi / TCP buffers, TLS, the BLE host and mallocs over 4 KB to PSRAM. An existing `sdkconfig` keeps its old values, so set these in menuconfig: `SPIRAM_TRY_ALLOCATE_WIFI_LWIP`=y, `SPIRAM_MALLOC_ALWAYSINTERNAL`=4096, `MBEDTLS_EXTERNAL_MEM_ALLOC`, `BT_NIMBLE_MEM_ALLOC_MODE_EXTERNAL`. The watch logs `memory: internal ... KB free, lowest ..., largest block ...; PSRAM ...` at boot and every minute, then `stack free min: <task>=<bytes> ...`, the least free stack each Bindu task has had since boot (near 0 = about to overflow). Compare "lowest" and the stack figures during setup over BLE, an AI question and a call. AI voice replies need PSRAM: with no PSRAM free the reply is dropped instead of taking internal RAM.
