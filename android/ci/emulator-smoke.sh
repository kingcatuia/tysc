#!/usr/bin/env bash
# Emulator smoke test of the Android app. It is run by the CI job "emulator" inside android-emulator-runner (see .github/workflows/android.yml).
#
# EVIDENCE LEVEL: an Android EMULATOR (x86_64 test build of the app) and a SIMULATED Minecraft client (android/ci/smoke_bridge.mjs).
# No physical phone, no real Minecraft, no live chat platform. A pass here is NOT proof that the app works on a real phone.
#
# usage: emulator-smoke.sh APK OUT_DIR
# Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
set -u
APK="${1:?usage: emulator-smoke.sh APK OUT_DIR}"
OUT="${2:?usage: emulator-smoke.sh APK OUT_DIR}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG=io.github.kingcatuia.tysc
WS=19131
WEB=8787
mkdir -p "$OUT"
RESULTS="$OUT/results.txt"
: > "$RESULTS"
FAILS=0

log()  { echo "$*" | tee -a "$RESULTS"; }
step() { log ""; log "== $*"; }
pass() { log "PASS  $*"; }
fail() { log "FAIL  $*"; FAILS=$((FAILS + 1)); }
info() { log "INFO  $*"; }
shot() { adb exec-out screencap -p > "$OUT/$1.png" 2>/dev/null || true; }
ui()   { python3 "$HERE/ui.py" "$@"; }
# taps a view of the app and logs what happened; the exit code tells whether the view was found
tap()  { local out rc; out="$(ui tap "$@" 2>&1)"; rc=$?; log "$out"; return $rc; }
# runs smoke_bridge.mjs, copies its PASS/FAIL lines into the results and counts a failed run
smoke() {
  node "$HERE/smoke_bridge.mjs" "$@" --ws "$WS" --web "$WEB" 2>&1 | tee -a "$RESULTS"
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then FAILS=$((FAILS + 1)); return 1; fi
  return 0
}
node_pid() { adb shell pidof "$PKG:node" 2>/dev/null | tr -d '\r' | awk '{print $1}'; }
forward()  { adb forward "tcp:$WS" "tcp:$WS" >/dev/null; adb forward "tcp:$WEB" "tcp:$WEB" >/dev/null; }
status_text() { ui text statusText --scroll 2>/dev/null | tr -d '\r'; }
# waits up to $1 seconds until there is no :node process any more
wait_node_gone() { local end=$((SECONDS + ${1:-20})); while [ "$SECONDS" -lt "$end" ]; do [ -z "$(node_pid)" ] && return 0; sleep 1; done; return 1; }

APPDIR="/data/data/$PKG/files"
ROOTED=0
DIAG_DONE=0
# Prints what the app itself recorded (needs root, which the userdebug emulator image allows), the UI texts and the relevant logcat lines.
# The artifact download is not possible from every environment, so the evidence has to be in the job log itself.
diag() {
  DIAG_DONE=1
  log ""
  log "---- diagnostics: $1"
  if [ "$ROOTED" = "1" ]; then
    for f in run/status.json run/desired; do
      log "--- $f"
      adb shell "cat $APPDIR/$f 2>&1" | tr -d '\r' | tee -a "$RESULTS"
      echo | tee -a "$RESULTS" >/dev/null
    done
    log "--- run/console.log (last 60 lines)"
    adb shell "tail -n 60 $APPDIR/run/console.log 2>&1" | tr -d '\r' | tee -a "$RESULTS"
    log "--- files of the app"
    adb shell "ls -la $APPDIR $APPDIR/node $APPDIR/node/src $APPDIR/data 2>&1 | head -60" | tr -d '\r' | tee -a "$RESULTS"
  else
    log "(no root: the private files of the app are not readable)"
  fi
  log "--- texts on the main screen"
  for id in statusText statusDetail statusError; do log "$id: $(ui text $id 2>/dev/null | tr -d '\r')"; done
  log "--- logcat (TYSC, libnode, linker, crashes; last 80 lines)"
  adb logcat -d 2>/dev/null | grep -E "TYSC|tysc|nodejs|libnode|AndroidRuntime|FATAL|linker|dlopen|UnsatisfiedLink|DEBUG" | tail -n 80 | tee -a "$RESULTS"
  log "---- end of diagnostics"
}
# waits up to $1 seconds for the Dashboard; returns 0 = answers, 1 = no answer in time, 2 = the app wrote an error status
wait_bridge() {
  local end=$((SECONDS + $1)) code
  while [ "$SECONDS" -lt "$end" ]; do
    code="$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$WEB/api/state" 2>/dev/null)"
    [ "$code" = "200" ] && return 0
    if [ "$ROOTED" = "1" ] && adb shell "cat $APPDIR/run/status.json 2>/dev/null" | grep -q '"state":"error"'; then return 2; fi
    sleep 2
  done
  return 1
}

finish() {
  if [ "$FAILS" -gt 0 ] && [ "$DIAG_DONE" -eq 0 ]; then diag "final state"; fi
  step "logcat"
  adb logcat -d > "$OUT/logcat-full.txt" 2>/dev/null
  grep -E "TYSC|nodejs|libnode|AndroidRuntime|FATAL" "$OUT/logcat-full.txt" > "$OUT/logcat-tysc.txt" 2>/dev/null || true
  if grep -A8 "FATAL EXCEPTION" "$OUT/logcat-full.txt" 2>/dev/null | grep -q "$PKG"; then
    fail "logcat: a FATAL EXCEPTION of the app was logged (see logcat-full.txt)"
  else
    pass "logcat: no fatal exception of the app"
  fi
  {
    echo "## Emulator smoke test - Android $(sed -n 's/^android: *//p' "$OUT/device.txt" 2>/dev/null)"
    echo
    echo "> Evidence level: **Android emulator** ($(sed -n 's/^abi: *//p' "$OUT/device.txt" 2>/dev/null) test build), simulated Minecraft client, no live chat platform. **Not** a physical-device test."
    echo
    echo '```'
    grep -E '^(PASS|FAIL|INFO)' "$RESULTS"
    echo '```'
    echo
    echo "Result: $([ "$FAILS" -eq 0 ] && echo PASSED || echo "FAILED ($FAILS)")"
  } > "$OUT/summary.md"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then cat "$OUT/summary.md" >> "$GITHUB_STEP_SUMMARY"; fi
  log ""
  log "RESULT: $([ "$FAILS" -eq 0 ] && echo PASSED || echo "FAILED ($FAILS failed)")"
  [ "$FAILS" -eq 0 ]
  exit $?
}

# ------------------------------------------------------------------------------------------------------------------ device
step "device"
adb wait-for-device
for _ in $(seq 1 120); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && break
  sleep 2
done
{
  echo "model:   $(adb shell getprop ro.product.model | tr -d '\r')"
  echo "android: $(adb shell getprop ro.build.version.release | tr -d '\r') (API $(adb shell getprop ro.build.version.sdk | tr -d '\r'))"
  echo "abi:     $(adb shell getprop ro.product.cpu.abi | tr -d '\r')"
  echo "qemu:    $(adb shell getprop ro.kernel.qemu | tr -d '\r') (1 = this is an emulator)"
  echo "build:   $(adb shell getprop ro.build.fingerprint | tr -d '\r')"
} | tee "$OUT/device.txt" | tee -a "$RESULTS"
# the emulator image is a userdebug build: with root the script can read the private files of the app for its diagnostics
if adb root >/dev/null 2>&1; then sleep 3; adb wait-for-device; fi
if [ "$(adb shell id -u 2>/dev/null | tr -d '\r')" = "0" ]; then ROOTED=1; info "adb root: available (diagnostics can read the private files of the app)"; else info "adb root: not available"; fi
adb logcat -c

# ------------------------------------------------------------------------------------------------------------------ install
step "install"
adb install -r "$APK" > "$OUT/install.txt" 2>&1
cat "$OUT/install.txt" | tee -a "$RESULTS"
if grep -q "Success" "$OUT/install.txt"; then
  pass "install: the APK installs"
else
  fail "install: adb install failed"
  finish
fi
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || info "POST_NOTIFICATIONS is not a runtime permission on this Android version"

# ------------------------------------------------------------------------------------------------------------------ launch
step "launch"
adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/launch.txt" 2>&1
if grep -q "Status: ok" "$OUT/launch.txt"; then pass "launch: MainActivity starts"; else fail "launch: MainActivity did not start"; cat "$OUT/launch.txt" | tee -a "$RESULTS"; fi
sleep 3
ui dump "$OUT/ui-main-before-start.xml"
shot 01-main
if ui has statusText && ui has btnToggle; then
  pass "launch: the main screen shows the status and the Start button"
  info "status before start: \"$(status_text)\", button: \"$(ui text btnToggle | tr -d '\r')\""
else
  fail "launch: status view or button not found on the main screen"
fi
forward

# ------------------------------------------------------------------------------------------------------------------ start
step "start the Bridge with the touch UI"
if tap btnToggle; then pass "tapped the Start button"; else fail "could not tap the Start button"; fi
wait_bridge 100
WB=$?
if [ "$WB" -eq 0 ]; then
  pass "the Bridge answers on the Dashboard port after the tap"
  smoke check --fresh
else
  fail "the Bridge did not start (result $WB: 1 = no answer in time, 2 = the app wrote an error status)"
  shot 02-not-running
  diag "the Bridge did not start"
  finish
fi
sleep 2
shot 02-running
ST="$(status_text)"
case "$ST" in
  *Running*|*"Đang chạy"*) pass "the UI shows the running state (\"$ST\")";;
  *) fail "the UI does not show the running state (\"$ST\")";;
esac

step "foreground service and separate Node.js process"
adb shell dumpsys activity services "$PKG" > "$OUT/services.txt" 2>&1
if grep -q "isForeground=true" "$OUT/services.txt"; then pass "BridgeService runs as a foreground service"; else fail "BridgeService is not a foreground service"; fi
adb shell ps -A 2>/dev/null | grep -F "$PKG" > "$OUT/ps.txt"
cat "$OUT/ps.txt" | tee -a "$RESULTS" >/dev/null
if grep -qF "$PKG:node" "$OUT/ps.txt"; then pass "Node.js runs in its own process ($PKG:node)"; else fail "no $PKG:node process"; fi
adb shell dumpsys notification --noredact 2>/dev/null | grep -F "$PKG" | head -5 > "$OUT/notification.txt"
if [ -s "$OUT/notification.txt" ]; then pass "the foreground notification is posted"; else info "no notification line found for the app (it may be hidden on this image)"; fi

# ------------------------------------------------------------------------------------------------------------------ dashboard in the app
step "Dashboard (chat preview) inside the app"
STAMP="Dashboard WebView $(date +%s)"
if tap btnDashboard; then
  sleep 5
  smoke say --text "$STAMP"
  sleep 3
  shot 03-dashboard
  ui dump "$OUT/ui-dashboard.xml"
  if adb shell dumpsys activity activities 2>/dev/null | grep -i "ResumedActivity\|topResumedActivity" | grep -q "DashboardActivity"; then
    pass "the Dashboard opens inside the app (DashboardActivity / WebView)"
  else
    fail "DashboardActivity is not the resumed activity"
  fi
  if grep -q "Dashboard WebView" "$OUT/ui-dashboard.xml"; then
    pass "the test message is visible in the Dashboard chat preview (found in the view hierarchy)"
  else
    info "the message text is not exposed to uiautomator; look at screenshots/03-dashboard.png (this is not counted as a failure)"
  fi
  adb shell input keyevent KEYCODE_BACK
  sleep 2
else
  fail "could not open the Dashboard from the main screen"
fi

# ------------------------------------------------------------------------------------------------------------------ licences
step "Open-source licences screen (the licence texts that must travel with the app)"
if tap btnLicenses; then
  sleep 2
  shot 04-licenses
  ui dump "$OUT/ui-licenses.xml"
  if grep -q "licences and notices" "$OUT/ui-licenses.xml" && grep -q "Original Mod Author: ijustseen" "$OUT/ui-licenses.xml"; then
    pass "the licence screen opens and shows the credits (Original Mod Author: ijustseen / Bedrock Port Developer: King Cat Uia)"
  elif grep -q 'text="Close"' "$OUT/ui-licenses.xml"; then
    info "the licence dialog is open but its long text is not exposed to uiautomator (the text itself is checked inside the APK by the build job)"
  else
    fail "the licence screen did not open"
  fi
  adb shell input keyevent KEYCODE_BACK
  sleep 1
else
  fail "could not open the licences screen from the main screen"
fi

# ------------------------------------------------------------------------------------------------------------------ live probe
step "live probe: Twitch from inside the app (informational, never fails the test)"
info "anonymous read-only chat connection of the Bridge to a public Twitch channel, from the CI emulator; it shows whether DNS, TLS and WebSocket client work in the Node.js of the app"
smoke probe-twitch --channel twitch --seconds 30

# ------------------------------------------------------------------------------------------------------------------ settings persist
step "settings persist across a stop and a start"
adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1
sleep 2
smoke config-set --channel smokechannel
if tap btnToggle; then pass "tapped the Stop button"; else fail "could not tap the Stop button"; fi
if smoke down --timeout 40; then
  T0=$SECONDS
  if wait_node_gone 25; then pass "the Node.js process ended $((SECONDS - T0)) s after the ports closed"; else fail "the Node.js process is still alive 25 s after Stop (pid $(node_pid))"; fi
fi
sleep 1
if tap btnToggle; then pass "tapped the Start button again"; else fail "could not tap the Start button again"; fi
if smoke wait --timeout 120; then smoke config-expect --channel smokechannel; fi
shot 04-restarted

# ------------------------------------------------------------------------------------------------------------------ process death
step "process death: kill -9 of the Node.js process, then the automatic restart"
ROOT_OUT="$(adb root 2>&1)"
case "$ROOT_OUT" in
  *"cannot run as root"*|*"not permitted"*) info "adb root is not available on this image: the process-kill test is skipped";;
  *)
    sleep 3
    adb wait-for-device
    forward
    OLD="$(node_pid)"
    if [ -n "$OLD" ]; then
      adb shell kill -9 "$OLD"
      info "killed pid $OLD"
      sleep 3
      if smoke wait --timeout 120; then
        NEW="$(node_pid)"
        if [ -n "$NEW" ] && [ "$NEW" != "$OLD" ]; then pass "the Bridge came back by itself in a new Node.js process (pid $OLD -> $NEW)"; else fail "the Bridge answers but the process did not change (pid $OLD -> ${NEW:-none})"; fi
        smoke check
      else
        fail "the Bridge did not come back after the Node.js process was killed"
      fi
    else
      fail "no Node.js process to kill"
    fi
    ;;
esac

# ------------------------------------------------------------------------------------------------------------------ background
step "background operation (app in the background for 20 s)"
adb shell input keyevent KEYCODE_HOME
sleep 20
if smoke wait --timeout 15; then pass "the Bridge still answers 20 s after the app went to the background"; fi

# ------------------------------------------------------------------------------------------------------------------ stop
step "stop the Bridge with the touch UI"
adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1
sleep 2
info "button before stop: \"$(ui text btnToggle | tr -d '\r')\""
if tap btnToggle; then pass "tapped the Stop button"; else fail "could not tap the Stop button"; fi
if smoke down --timeout 40; then
  T0=$SECONDS
  if wait_node_gone 25; then pass "safe stop: ports closed and the Node.js process ended $((SECONDS - T0)) s later"; else fail "the Node.js process is still alive 25 s after Stop (pid $(node_pid))"; fi
fi
shot 05-stopped
case "$(status_text)" in
  *Stopped*|*"Đã dừng"*) pass "the UI shows the stopped state";;
  *) info "status text after stop: \"$(status_text)\"";;
esac

finish
