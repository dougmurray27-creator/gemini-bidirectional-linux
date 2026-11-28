#!/usr/bin/env bash
set -euo pipefail

BT_SINK="${BT_SINK:-$(pactl list short sinks | awk '/bluez_output/ {print $2; exit}')}"
MIC_SOURCE="${MIC_SOURCE:-$(pactl list short sources | awk '!/monitor/ && /usb|alsa_input/ {print $2; exit}')}"

if [[ -n "$BT_SINK" ]]; then
  echo "Routing audio output to Bluetooth sink: $BT_SINK"
  pactl set-default-sink "$BT_SINK" || true
  pactl set-sink-mute "$BT_SINK" 0 || true
  export PULSE_SINK="$BT_SINK"
fi

if [[ -n "$MIC_SOURCE" ]]; then
  echo "Setting default microphone source: $MIC_SOURCE"
  pactl set-default-source "$MIC_SOURCE" || true
  pactl set-source-mute "$MIC_SOURCE" 0 || true
  export PULSE_SOURCE="$MIC_SOURCE"
fi

pkill -f "chrome" || true
sleep 1

nohup google-chrome-stable \
  --autoplay-policy=no-user-gesture-required \
  --use-fake-ui-for-media-stream \
  "https://gemini.google.com/app" >/dev/null 2>&1 &
