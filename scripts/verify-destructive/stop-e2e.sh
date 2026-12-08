#!/usr/bin/env bash
# Live end-to-end proof for `iprotate stop`, in a throwaway config directory.
#
# Every process here is a real Windows process: bash's $! is an MSYS pid, which
# Node's process.kill() cannot address, so each child records its own real pid.
set -u

if [ "${IPROTATE_ALLOW_DESTRUCTIVE:-}" != "1" ]; then
  echo "Refusing to run: this harness mutates real Windows proxy settings." >&2
  echo "Set IPROTATE_ALLOW_DESTRUCTIVE=1 to proceed." >&2
  exit 2
fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

TMP="$(mktemp -d)"
export USERPROFILE="$TMP"
export HOME="$TMP"
NODE="$(command -v node)"
CFG="$TMP/.iprotate/config.json"
fails=0

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

read_pid() {
  "$NODE" -e 'const fs=require("fs");try{const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(String(d.runningPid ?? ""))}catch{process.stdout.write("")}' "$CFG"
}
write_pid() {
  "$NODE" -e 'const fs=require("fs");const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));d.runningPid=Number(process.argv[2]);fs.writeFileSync(process.argv[1],JSON.stringify(d));' "$CFG" "$1"
}
alive() {
  "$NODE" -e 'try{process.kill(Number(process.argv[1]),0);process.stdout.write("1")}catch(e){process.stdout.write(e.code==="EPERM"?"1":"0")}' "$1"
}
kill_win() {
  "$NODE" -e 'try{process.kill(Number(process.argv[1]))}catch{}' "$1"
}

# Start a long-lived node process and wait until it has published its real pid.
spawn_keepalive() {
  local pidfile="$1"; shift
  "$NODE" -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1e9)' "$pidfile" "$@" >/dev/null 2>&1 &
  for _ in $(seq 1 100); do
    [ -s "$pidfile" ] && break
    sleep 0.1
  done
  cat "$pidfile" 2>/dev/null
}

echo "== throwaway config: $CFG"

# ---------------------------------------------------------------- live case
"$NODE" bin/iprotate.js start -p socks5h://127.0.0.1:9 --no-tor --no-log -i 300 >"$TMP/start.log" 2>&1 &
for _ in $(seq 1 60); do
  [ -n "$(read_pid)" ] && break
  sleep 0.5
done
RECORDED="$(read_pid)"
echo "live rotation: recorded runningPid=$RECORDED alive=$(alive "$RECORDED")"

OUT="$("$NODE" bin/iprotate.js stop 2>&1)"; CODE=$?
echo "stop exit: $CODE"
echo "$OUT" | sed 's/^/  | /'
[ "$CODE" -eq 0 ] && pass "live: exit 0" || fail "live: exit $CODE"
echo "$OUT" | grep -q "Stopped rotation" && pass "live: reported stopped" || fail "live: wrong message"
sleep 1
[ "$(alive "$RECORDED")" = "0" ] && pass "live: rotation process gone" || fail "live: process still alive"
[ -z "$(read_pid)" ] && pass "live: record cleared" || fail "live: record still set"
kill_win "$RECORDED" 2>/dev/null

# ------------------------------------------------------------- reused case
FOREIGN="$(spawn_keepalive "$TMP/foreign.pid")"
echo "foreign process: pid=$FOREIGN cmdline=$(cd "$TMP" && "$NODE" -e '1')"
write_pid "$FOREIGN"
[ "$(alive "$FOREIGN")" = "1" ] || echo "  (warning: foreign pid not alive)"
OUT="$("$NODE" bin/iprotate.js stop 2>&1)"; CODE=$?
echo "reused pid ($FOREIGN) exit: $CODE"
echo "$OUT" | sed 's/^/  | /'
[ "$CODE" -ne 0 ] && pass "reused: non-zero exit ($CODE)" || fail "reused: exit 0, expected refusal"
echo "$OUT" | grep -qi "refusing" && pass "reused: refusal reported" || fail "reused: no refusal message"
[ "$(alive "$FOREIGN")" = "1" ] && pass "reused: foreign process not signalled" || fail "reused: foreign process was killed"
[ -z "$(read_pid)" ] && pass "reused: stale record cleared" || fail "reused: record still set"
kill_win "$FOREIGN"

# -------------------------------------------------------------- stale case
write_pid 999999
OUT="$("$NODE" bin/iprotate.js stop 2>&1)"; CODE=$?
echo "stale pid (999999) exit: $CODE"
echo "$OUT" | sed 's/^/  | /'
[ "$CODE" -eq 0 ] && pass "stale: exit 0" || fail "stale: exit $CODE"
echo "$OUT" | grep -q "no longer running" && pass "stale: cleared silently" || fail "stale: wrong message"
[ -z "$(read_pid)" ] && pass "stale: record cleared" || fail "stale: record still set"

# --------------------------------------------------------- unverified case
# A real process whose command line contains "iprotate", stopped with a PATH
# that cannot reach powershell.exe, so the command line genuinely cannot be read.
A=$("$NODE" -e 'process.stdout.write("iprotate")')
OURS="$(spawn_keepalive "$TMP/ours.pid" "$("$NODE" -e 'process.stdout.write("iprotate")')")"
write_pid "$OURS"
[ "$(alive "$OURS")" = "1" ] || echo "  (warning: pid not alive)"
mkdir -p "$TMP/empty-path"
OUT="$(PATH="$TMP/empty-path" "$NODE" bin/iprotate.js stop 2>&1)"; CODE=$?
echo "unverified pid ($OURS) exit: $CODE"
echo "$OUT" | sed 's/^/  | /'
[ "$CODE" -eq 0 ] && pass "unverified: exit 0" || fail "unverified: exit $CODE"
echo "$OUT" | grep -qi "Could not confirm" && pass "unverified: warned" || fail "unverified: no warning"
sleep 1
[ "$(alive "$OURS")" = "0" ] && pass "unverified: stopped anyway" || fail "unverified: process still alive"
[ -z "$(read_pid)" ] && pass "unverified: record cleared" || fail "unverified: record still set"
kill_win "$OURS"

rm -rf "$TMP"
echo "RESULT: $([ "$fails" -eq 0 ] && echo 'ALL PASS' || echo "$fails FAILURE(S)")"
exit "$([ "$fails" -eq 0 ] && echo 0 || echo 1)"
