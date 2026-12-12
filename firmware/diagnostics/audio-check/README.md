# Audio check

![Bench wiring](wiring.svg)

## Unpowered wiring

Disconnect USB, battery, modem and any other peripherals sharing these lines.
Hold the XIAO ESP32-S3 Plus back up, USB-C at top. Count the left header down.

| Header | Wire to |
| --- | --- |
| 1 VUSB | MAX98357A VIN (USB-powered bench) |
| 2 GND | MAX98357A GND, INMP441 GND and L/R, one button contact |
| 3 3V3 | INMP441 VDD only |
| 4 D10 GPIO9 | INMP441 SD |
| 5 D9 GPIO8 | INMP441 WS and MAX98357A LRC |
| 6 D8 GPIO7 | INMP441 SCK and MAX98357A BCLK |
| 7 D7 GPIO44 | Other normally open button contact (internal pull-up) |
| Bottom right D6 GPIO43 | MAX98357A DIN |

Wire a 4–8 ohm speaker directly across OUT+ and OUT−. Neither lead goes to ground.
Leave amp SD and GAIN open. Use a common ground rail. Check for shorts between
supply rails and ground, and check that pressing the button connects D7 to ground.
Keep the speaker away from ears. Check the module labels as layouts vary.

The [Seeed Plus pin map](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/#xiao-esp32-s3-plus-back)
assigns D11 to GPIO38 and D19 to GPIO11. The photographed central test pads
do not show either label. Leave them alone. For a verified breakout using the
original watch GPIOs, set AUDIO_CHECK_AMP_DIN to 38 and AUDIO_CHECK_BUTTON to 11
in menuconfig. Disconnect the bench wiring before restoring modem firmware.

## Run

From this directory with ESP-IDF 5.5.6 activated, use a data USB cable after inspection.

    idf.py -B build menuconfig
    idf.py -B build build
    idf.py -B build -p COM17 flash monitor

Check the Bindu audio check menu and boot log for GPIO43/44 and 30% volume.
For timed capture use flash alone then run ./capture.ps1 immediately in place
of monitor. Only one reader can use COM17. Reset once if the opening log is missed.

Default mode boots silently. Wait 3 seconds after reset. Press and release D7
to start recording, speak, then press D7 again to stop and play the clip.
A held button counts once. At 30 seconds the clip plays automatically.
Wait for playback to finish before the next recording. Each clip overwrites
the previous one in PSRAM. Only levels and status go to the serial log.

## Optional guided test

Enable AUDIO_CHECK_GUIDED in menuconfig, rebuild and flash.
Listen for 1 kHz then a rising sweep. Stay silent for 5 seconds after the sweep,
then speak for 5 seconds. At SPEAK NOW say a short phrase for 3 seconds and
listen for playback. Press and release Call/AI when prompted to repeat the meter
and recording. Note tone, sweep, loudness, distortion and playback quality.

I2S0 uses 16 kHz Philips format, two 32-bit slots, left mic shifted right 16,
mono PCM16 duplicated into both slots. RMS uses all samples per interval.
Zero signal reads -inf dBFS. Check mic SD, L/R and clocks for constant readings.
Clipping means a sample reached a rail. Measurements use unity gain.

## Silent channel check

Set AUDIO_CHECK_VOLUME to 0 in menuconfig and rebuild and flash for a continuous
silent probe. It reports signed 24-bit minima and maxima for left and right
every second. No recording, button cycle or tone runs in this mode. Rebuild
and flash with 30% for normal testing. Use ./capture.ps1 -Name probe -Seconds 10
for a separate log. A varying right slot alone suggests checking L/R first.

The RECORD line reports raw RMS and peak for the actual recorded clip.
Playback scales the clip toward a peak of 26000 PCM counts, limited to 32x
gain, before applying speaker volume. This also amplifies background noise.
TX peak is a digital estimate. Meter and recording statistics remain unscaled.
