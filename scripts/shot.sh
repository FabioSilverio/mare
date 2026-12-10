#!/usr/bin/env bash
# Usage: scripts/shot.sh <out.png> "<query>" [delay_ms]
cd "$(dirname "$0")/.."
MARE_WINDOW="${4:-1180x860}" MARE_SCREENSHOT="$1" MARE_QUERY="$2" MARE_SCREENSHOT_DELAY="${3:-7000}" ./node_modules/electron/dist/electron.exe . >/dev/null 2>&1
