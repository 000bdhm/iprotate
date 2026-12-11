#!/bin/bash
# Builds the iOS app and installs it on the USB-connected iPhone.
# Runs inside WSL. Prints machine-readable RESULT= lines at the end.

cd "$(dirname "${BASH_SOURCE[0]}")" || { echo "RESULT=NO_DIR"; exit 1; }

source ~/.ios-env.sh 2>/dev/null
export PATH=/usr/local/bin:$PATH

RELAY="${USBMUXD_SOCKET_ADDRESS:-172.30.128.1:27015}"
HOST="${RELAY%:*}"
PORT="${RELAY##*:}"

echo "[ship] relay $RELAY"
if ! timeout 5 bash -c "</dev/tcp/$HOST/$PORT" 2>/dev/null; then
  echo "[ship] Apple Devices relay is not reachable"
  echo "RESULT=NO_RELAY"
  exit 2
fi

UDID="$(idevice_id -l 2>/dev/null | head -n 1)"
if [ -z "$UDID" ]; then
  echo "[ship] No iPhone found on the relay"
  echo "RESULT=NO_DEVICE"
  exit 3
fi
echo "[ship] device $UDID"
echo "DEVICE=$UDID"

echo "== build =="
if ! xtool dev build --ipa > /tmp/iprotate-build.log 2>&1; then
  echo "[ship] build failed"
  tail -n 40 /tmp/iprotate-build.log
  echo "RESULT=BUILD_FAILED"
  exit 4
fi
tail -n 3 /tmp/iprotate-build.log

echo "== install =="
if ! xtool install --udid "$UDID" xtool/IpRotate.ipa > /tmp/iprotate-install.log 2>&1; then
  echo "[ship] install failed"
  tail -n 25 /tmp/iprotate-install.log
  echo "RESULT=INSTALL_FAILED"
  exit 5
fi
tail -n 3 /tmp/iprotate-install.log

echo "RESULT=OK"
