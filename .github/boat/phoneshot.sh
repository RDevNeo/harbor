#!/bin/bash
# Run by scripts/boat/phoneshot on a boat.dev sandbox, from the copied working tree: screenshots of
# the phone app. Builds a test APK (android/build.sh with HARBOR_RIG_PORT: signed in to nobody, it
# knows one PC on loopback, Rig.java) and boots an Android emulator (KVM, headless, SwiftShader),
# both while a hub with made-up data starts (ts/rig/phonehub.ts); then plays the steps given and
# leaves the PNGs in ~/out/shots, packed as ~/out/shots.tgz.
#
# Steps, one argument each: screen:<chats|chat|chat:lead|chat:files|chat:composer|chat:<gid>|settings|new|palette|collector|collector-available|collector-restricted|collector-history|collector-history-run|collector-send|collector-detail|collector-detail:<id>[@Their_name]|collector-sent|persons|persons:ana|persons:files|persons:lia|persons:rafa|persons:ulisses|persons:yago|persons:yago-lind|routine|home>,
# tap:<x>,<y>, press:<x>,<y> (long), swipe:<x1>,<y1>,<x2>,<y2>, text:<words>, key:<BACK|ENTER|…>,
# broadcast:<action> (to the app; a test build's Rig hooks), wait:<seconds>, front:now (prints the
# activity in front), cold:now (Harbor's process restarted by its service Listen alone, the test caller in front), view:/via-plain:/via-shared:<chat>[~<base64 query>] (a chat link; via-*: opened by
# the test caller app android/rigcaller),
# record:<name>[:<seconds>] (screenrecord in the background while the next steps run, ~/out/shots/<name>.mp4),
# gfx:<name> (the app's frame times since the last gfx step, printed; gfx:reset only starts counting),
# shot:<name>. A screen ends with a shot of its own. Env: DARK=1 the system's dark theme; LEADS=N more
# made-up Collector leads (ts/rig/collector-fixture.ts); IMAGE (an
# sdkmanager system image) and GPU (the emulator's -gpu) replace the defaults; CODE=1 runs the app
# from downloaded app code (the build's hub-phone-code.zip, one patch version newer than the APK,
# staged as root where the shell keeps it: android/README.md, "Shell and code").
#
# SAVE=1 (scripts/boat/phoneshot --save-snapshot): after the shots, leave this sandbox ready to be
# saved as harbor-phone: the app uninstalled, the emulator and the hub stopped, the build images
# unmounted. The AVD keeps its booted data partition (later boots skip the first boot's setup), not a
# quickboot snapshot: one saved on one boat machine is refused on another ("The emulator hardware
# cannot load snapshot").
. "$(dirname "$0")/lib.sh"
s0=$SECONDS
phase() { echo "<== $1 $((SECONDS - ${2:-$s0}))s"; }
port=47931 token=rig-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
ver=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' ts/package.json | head -1)
IFS=.- read -r cma cmi cpa _ <<< "$ver"
cver=$cma.$cmi.$((cpa + 1)) ccode=$((cma * 1000000 + cmi * 1000 + cpa + 1))
sdk=$cache/android/sdk adb=$cache/android/sdk/platform-tools/adb
sysimg=${IMAGE:-system-images;android-34;default;x86_64} gpu=${GPU:-swiftshader_indirect}
shots=$HOME/out/shots logs=$HOME/out/logs
mkdir -p "$shots" "$logs"
# What there is, also after a failure: the shots so far and the logs.
trap 'tar -czf "$HOME/out/shots.tgz" -C "$HOME/out" shots logs 2>/dev/null' EXIT
cpu_mark
# When the sandbox's lazy disk stops loading (as build.sh): a fresh restore loads its whole snapshot
# in the background, and what runs meanwhile waits on it.
( while [ "$(findmnt -no FSTYPE -T "$cache")" = fuse ]; do sleep 2; done; echo "disk loaded at $SECONDS s" ) > "$logs/disk.log" 2>&1 &
[ -r /dev/kvm ] && [ -w /dev/kvm ] || { echo "no usable /dev/kvm on this sandbox: the emulator needs it"; exit 1; }

# A snapshot older than this tree's build images still works (docker builds them, slowly).
for f in harbor-android:.github/boat/Dockerfile.android harbor-builder:.github/boat/Dockerfile; do
  [ -d "$cache/root/${f%%:*}:$(sha256sum "${f#*:}" | cut -c1-12)/usr" ] ||
    echo "note: this snapshot has no ${f%%:*} image for this tree's ${f#*:}: slower; scripts/boat/phoneshot --save-snapshot makes a new harbor-phone"
done
andr=$(image harbor-android .github/boat/Dockerfile.android)
core=$(image harbor-builder .github/boat/Dockerfile)

# The SDK, the emulator and its system image (once per snapshot; minutes when missing).
s=$SECONDS
echo "==> sdk"
android_sdk "$andr" emulator platform-tools "$sysimg"
echo "sdk: $(du -sh "$sdk" | cut -f1) (system image $(du -sh "$sdk/${sysimg//;//}" | cut -f1))"
phase sdk $s

# The device: a Pixel-sized phone (1080x2400, 420 dpi), written here rather than by avdmanager.
avd=$cache/avd
first=""; [ -f "$avd/rig.avd/userdata-qemu.img" ] || first=1
mkdir -p "$avd/rig.avd"
printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-34\n' "$avd/rig.avd" > "$avd/rig.ini"
cat > "$avd/rig.avd/config.ini" <<EOF
AvdId=rig
avd.ini.displayname=rig
abi.type=x86_64
hw.cpu.arch=x86_64
hw.cpu.ncore=4
hw.ramSize=4096
vm.heapSize=512
disk.dataPartition.size=4G
image.sysdir.1=${sysimg//;//}/
tag.id=$(cut -d";" -f3 <<< "$sysimg")
hw.lcd.width=1080
hw.lcd.height=2400
hw.lcd.density=420
hw.keyboard=yes
hw.mainKeys=no
hw.gpu.enabled=yes
hw.gpu.mode=$gpu
hw.audioInput=no
hw.audioOutput=no
hw.camera.back=none
hw.camera.front=none
showDeviceFrame=no
EOF
s=$SECONDS
echo "==> emulator (booting in the background)"
# Stale locks from a sandbox saved with the emulator up make the boot fail.
find "$avd" -name '*.lock' -exec rm -rf {} + 2>/dev/null || true
ANDROID_SDK_ROOT=$sdk ANDROID_HOME=$sdk ANDROID_AVD_HOME=$avd ANDROID_EMULATOR_HOME=$cache/android \
  setsid "$sdk/emulator/emulator" -avd rig -no-window -gpu "$gpu" -no-audio -no-boot-anim \
  -no-snapshot -no-metrics -accel on -netdelay none -netspeed full > "$logs/emulator.log" 2>&1 < /dev/null &
emu=$! boot0=$s

# The test APK, for the emulator's ABI, signed with a throwaway key: built while the hub starts.
s=$SECONDS
echo "==> apk (building in the background)"
( run_in "$andr" -- bash -euo pipefail -c '[ -f /c/android/rig.jks ] || keytool -genkeypair -keystore /c/android/rig.jks -storepass rig-only -keypass rig-only \
    -alias harbor -keyalg RSA -keysize 2048 -validity 10000 -dname CN=rig >/dev/null 2>&1'
  run_in "$andr" -e ANDROID_BUILD=/c/android -e HARBOR_ANDROID_DEPS=/c/android/deps -e ANDROID_ABIS=x86_64 \
    -e ANDROID_KEYSTORE=/c/android/rig.jks -e ANDROID_KEYSTORE_PASS=rig-only -e HARBOR_RIG_PORT="$port" -e HARBOR_RIG_TOKEN="$token" \
    -e HARBOR_CODE_VERSION="$([ -n "${CODE:-}" ] && echo "$cver" || echo "$ver")" -e OUT=/out/harbor-rig.apk -- bash -euo pipefail -c 'ANDROID_HOME=/c/android/sdk android/build.sh'
  # The test caller ("Shift Planner", android/rigcaller): opens links as a Capacitor app does (via: steps).
  run_in "$andr" -e ANDROID_BUILD=/c/android -e ANDROID_KEYSTORE=/c/android/rig.jks -e ANDROID_KEYSTORE_PASS=rig-only \
    -e OUT=/out/rigcaller.apk -- bash -euo pipefail -c 'ANDROID_HOME=/c/android/sdk android/rigcaller/build.sh'
) > "$logs/apk.log" 2>&1 &
apkjob=$! apk0=$s

# The hub, from source: Bun as the release pins it, the made-up data, the phone API on loopback.
s=$SECONDS
echo "==> hub"
b=$(bun_get "$core" x64)
run_in "$core" -e PATH="$b:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" -e BUN_INSTALL_CACHE_DIR=/c/bun-cache -- \
  bash -euo pipefail -c 'cd ts && bun install --frozen-lockfile >/dev/null'
rm -rf /tmp/phonehub
run_in "$core" -e PATH="$b:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" -e HUB_RIG_COLLECTOR_LEADS="${LEADS:-0}" -- \
  bash -c "cd ts && exec bun rig/phonehub.ts /tmp/phonehub $port $token" > "$logs/hub.log" 2>&1 &
for _ in $(seq 480); do grep -q '^phonehub ready' "$logs/hub.log" && break; sleep 0.5; done
grep -q '^phonehub ready' "$logs/hub.log" || {
  echo "the hub didn't start within 240 s:"; tail -40 "$logs/hub.log"; cat "$logs/disk.log"; cpu_report
  ps -eo pid,stat,etime,wchan:24,args | grep -E '[b]un |[q]emu' | cut -c1-160; exit 1; }
gids=$(grep '^{' "$logs/hub.log" | head -1)
phase hub $s

s=$SECONDS
wait "$apkjob" || { tail -60 "$logs/apk.log"; echo "<== apk FAILED"; exit 1; }
tail -1 "$logs/apk.log"
phase apk "$apk0"

# The emulator, booted.
s=$SECONDS
echo "==> boot"
timeout 240 "$adb" wait-for-device || { tail -40 "$logs/emulator.log"; echo "the emulator never showed up"; exit 1; }
for _ in $(seq 300); do
  [ "$(timeout 10 "$adb" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  kill -0 "$emu" 2>/dev/null || { tail -40 "$logs/emulator.log"; echo "the emulator quit"; exit 1; }
  sleep 1
done
[ "$(timeout 10 "$adb" shell getprop sys.boot_completed | tr -d '\r')" = 1 ] || { tail -40 "$logs/emulator.log"; echo "the emulator didn't boot"; exit 1; }
echo "booted $((SECONDS - boot0))s after its start ($([ -n "$first" ] && echo "its first boot" || echo "a boot of the saved phone"))"
# root: the app's screens other than its first aren't exported, and only root may open them.
"$adb" root >/dev/null 2>&1 && timeout 60 "$adb" wait-for-device
ad() { timeout 30 "$adb" shell "$@"; }
for k in window_animation_scale transition_animation_scale animator_duration_scale; do ad settings put global "$k" 0; done
ad settings put system screen_off_timeout 2147483647
ad svc power stayon true
ad wm dismiss-keyguard >/dev/null 2>&1 || true
ad input keyevent KEYCODE_WAKEUP
ad cmd uimode night "$([ -n "${DARK:-}" ] && echo yes || echo no)" >/dev/null
timeout 120 "$adb" install -r -g "$HOME/out/harbor-rig.apk" >/dev/null || { echo "the APK didn't install"; exit 1; }
timeout 60 "$adb" install -r "$HOME/out/rigcaller.apk" >/dev/null || { echo "the test caller didn't install"; exit 1; }
"$adb" reverse "tcp:$port" "tcp:$port" >/dev/null
ad logcat -c
phase boot $s

# Downloaded app code, as Shell.stage leaves it (Boot: <code>.zip read-only, <code>.properties,
# state.properties naming it staged), owned by the app and labelled as its data.
if [ -n "${CODE:-}" ]; then
  pkg_name=dev.hub.app d=/data/data/dev.hub.app/harbor-code
  size=$(stat -c %s "$HOME/out/hub-phone-code.zip")
  timeout 60 "$adb" push "$HOME/out/hub-phone-code.zip" /data/local/tmp/code.zip >/dev/null
  ad "am force-stop $pkg_name; mkdir -p $d && cp /data/local/tmp/code.zip $d/$ccode.zip && chmod 444 $d/$ccode.zip \
    && printf 'code=$ccode\nversion=$cver\nminShell=0\nsize=$size\n' > $d/$ccode.properties \
    && printf 'staged=$ccode\nstagedAt=1\n' > $d/state.properties \
    && chown -R \$(stat -c %u:%g /data/data/$pkg_name) $d && restorecon -RF $d && ls -lZ $d" || { echo "couldn't stage the code"; exit 1; }
  echo "staged code $cver ($size bytes) for the app's next start"
fi

# Hub's APK: applicationId dev.hub.app (android/build.sh), its classes still in dev.harbor.app.
pkg=dev.hub.app cls=dev.harbor.app
pid() { ad pidof "$pkg" | tr -d '\r'; }
# Fails when the app crashed (its last words from logcat) or isn't the screen in front.
alive() {
  if ad logcat -d -b crash | grep -q "Process: $pkg"; then
    echo "THE APP CRASHED ($1):"; ad logcat -d -b crash | tail -40; return 1
  fi
  [ -n "$(pid)" ] || { echo "THE APP IS NOT RUNNING ($1)"; ad logcat -d | grep -E 'AndroidRuntime|ActivityManager.*harbor' | tail -30; return 1; }
  local top; top=$(ad dumpsys activity activities | grep -m1 -E 'mResumedActivity|topResumedActivity' | tr -d '\r')
  [[ $top == *"$pkg"* ]] || { echo "THE APP IS NOT IN FRONT ($1): $top"; return 1; }
}
# capture <png>: the screen as SurfaceFlinger composed it. One colour all over (the system image
# composes nothing headless: the ATD images do that, and the emulator's own screenshot is a grey
# blank then) is a failure, not a shot.
uniform() { python3 -c '
import sys
d = open(sys.argv[1], "rb").read()[16:]
px = {d[i:i + 3] for i in range(0, len(d) - 4, 4 * 97)}
sys.exit(0 if len(px) <= 1 else 1)' "$1"; }
capture() {
  timeout 20 "$adb" exec-out screencap > "$logs/raw"
  if uniform "$logs/raw"; then
    echo "THE SCREEN IS BLANK: one colour all over ($(ad dumpsys power | grep -m1 -o 'mWakefulness=[A-Za-z]*' | tr -d '\r'), image $sysimg, gpu $gpu)"
    return 1
  fi
  timeout 20 "$adb" exec-out screencap -p > "$1"
}
# record:<name>[:<seconds>]: screenrecord runs while the next steps do; record_end waits for it and
# brings its file over (a shot, another record and the end of the steps wait for it).
rec_pid="" rec_name=""
record() {
  record_end
  rec_name=${1%%:*}; local secs=5; [ "$1" = "$rec_name" ] || secs=${1#*:}
  ad rm -f /sdcard/rec.mp4 >/dev/null 2>&1 || true
  timeout $((secs + 20)) "$adb" shell screenrecord --time-limit "$secs" --bit-rate 16000000 /sdcard/rec.mp4 > "$logs/rec-$rec_name.log" 2>&1 &
  rec_pid=$!
  sleep 0.4
}
record_end() {
  [ -n "$rec_pid" ] || return 0
  wait "$rec_pid" || echo "record $rec_name: screenrecord said $(tr -d '\r' < "$logs/rec-$rec_name.log" | tail -2)"
  rec_pid=""
  sleep 0.5
  if timeout 60 "$adb" pull /sdcard/rec.mp4 "$shots/$rec_name.mp4" >/dev/null 2>&1; then echo "record $rec_name.mp4 $(stat -c %s "$shots/$rec_name.mp4") bytes"
  else echo "record $rec_name: nothing recorded"; fi
}
# Waits until the screen stops changing (two equal frames 0.6 s apart, after at least 1.5 s; at
# most 25 s), then keeps a PNG of it.
n=0
shot() {
  record_end
  local name="$1" a="" b t=$SECONDS out
  sleep 1.5
  while [ $((SECONDS - t)) -lt 25 ]; do
    b=$(timeout 20 "$adb" exec-out screencap | md5sum)
    [ "$b" = "$a" ] && break
    a=$b; sleep 0.6
  done
  alive "$name" || return 1
  n=$((n + 1)); out=$(printf '%s/%02d-%s.png' "$shots" "$n" "${name//[^a-zA-Z0-9_-]/_}")
  capture "$out" || return 1
  # Nothing drawn: no text on the screen at all (the dump lists every view's text).
  ad uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && "$adb" pull /sdcard/ui.xml "$logs/ui-$n.xml" >/dev/null 2>&1 &&
    ! grep -qE 'text="[^"]+"' "$logs/ui-$n.xml" && { echo "THE APP SHOWED NOTHING ($name): no text on the screen"; return 1; }
  echo "shot $(basename "$out") after $((SECONDS - t + 1))s"
}
gid() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" <<< "$gids"; }
open() {
  local what="$1" a=(-W -S -n)
  case "$what" in
    home|chats) a+=("$pkg/$cls.Hubs") ;;
    chat) a+=("$pkg/$cls.Chat" --es hub ws:org_sam --es chat "$(gid cards)") ;;
    chat:lead) a+=("$pkg/$cls.Chat" --es hub ws:org_sam --es chat "$(gid lead)") ;;
    chat:files) a+=("$pkg/$cls.Chat" --es hub ws:org_sam --es chat "$(gid files)") ;;
    chat:composer) a+=("$pkg/$cls.Chat" --es hub ws:org_sam --es chat "$(gid composer)") ;;
    chat:*) a+=("$pkg/$cls.Chat" --es hub ws:org_sam --es chat "${what#chat:}") ;;
    settings) a+=("$pkg/$cls.Settings" --es hub ws:org_sam) ;;
    new) a+=("$pkg/$cls.NewChat" --es hub ws:org_sam) ;;
    palette) a+=("$pkg/$cls.Palette" --es hub ws:org_sam) ;;
    collector) a+=("$pkg/$cls.Collector") ;;
    collector-available) a+=("$pkg/$cls.Collector" --es page available) ;;
    collector-restricted) a+=("$pkg/$cls.Collector" --es page restricted) ;;
    collector-history) a+=("$pkg/$cls.Collector" --es page history) ;;
    collector-history-run) a+=("$pkg/$cls.Collector" --es page history --es run first) ;;
    collector-send) a+=("$pkg/$cls.Collector" --es creator youtube:UCrig0001lia --es name "'Lia Looks'" --ez send true) ;;
    collector-detail) a+=("$pkg/$cls.Collector" --es creator youtube:UCrig0001lia --es name "'Lia Looks'" --ez detail true) ;;
    collector-detail:*) local l="${what#collector-detail:}" n=Lead; [[ $l == *@* ]] && { n="${l#*@}"; n="${n//_/ }"; l="${l%%@*}"; }
      a+=("$pkg/$cls.Collector" --es creator "$l" --es name "'$n'" --ez detail true) ;;
    collector-sent) a+=("$pkg/$cls.Collector" --es page sent) ;;
    persons) a+=("$pkg/$cls.Persons") ;;
    persons:files) a+=("$pkg/$cls.Persons" --es person p2 --es section stores) ;;
    persons:ana) a+=("$pkg/$cls.Persons" --es person p1 --es section stores) ;;
    persons:lia) a+=("$pkg/$cls.Persons" --es person p10 --es section creators) ;;
    persons:rafa) a+=("$pkg/$cls.Persons" --es person p11 --es section creators) ;;
    persons:ulisses) a+=("$pkg/$cls.Persons" --es person p12 --es section spokpay) ;;
    # Yago: two Discord accounts' DMs; yago-lind opens on mara_lind's chat, as its notification does
    persons:yago) a+=("$pkg/$cls.Persons" --es person p13 --es section personal) ;;
    persons:yago-lind) a+=("$pkg/$cls.Persons" --es person p13 --es section personal --es account stores:100000000000000013) ;;
    routine) a+=("$pkg/$cls.Routine") ;;
    routine:*) a+=("$pkg/$cls.Routine" --es section "${what#routine:}") ;;
    *) echo "unknown screen: $what"; return 2 ;;
  esac
  ad am start "${a[@]}" >/dev/null || { echo "could not open $what"; return 1; }
}

# xy: the middle of the first view on screen whose text matches $1 (a Python regex from its start), "" for none.
onscreen() {
  rm -f "$logs/tap.xml"; ad rm -f /sdcard/ui.xml
  for _ in 1 2 3; do d=$(ad uiautomator dump /sdcard/ui.xml 2>&1 | tr -d '\r'); "$adb" pull /sdcard/ui.xml "$logs/tap.xml" >/dev/null 2>&1 && break; sleep 1; done
  [ -f "$logs/tap.xml" ] || echo "uiautomator dump failed: $d"
  xy=$(python3 -c '
import re, sys, xml.etree.ElementTree as ET
for e in ET.parse(sys.argv[1]).iter("node"):
    if re.match(sys.argv[2], e.get("text", "")):
        a = list(map(int, re.findall(r"\d+", e.get("bounds"))))
        print("%d,%d" % ((a[0] + a[2]) // 2, (a[1] + a[3]) // 2)); break' "$logs/tap.xml" "$1" 2>/dev/null || true)
}

s=$SECONDS
echo "==> shots"
[ $# -gt 0 ] || set -- screen:chats
fail=0
for st in "$@"; do
  case "$st" in
    screen:*) open "${st#screen:}" && shot "${st#screen:}" || { fail=1; break; } ;;
    tap:*) xy=${st#tap:}; ad input tap "${xy%,*}" "${xy#*,}" ;;
    taptext:*) onscreen "${st#taptext:}"
      [ -n "$xy" ] || { echo "no view with text \"${st#taptext:}\" on screen; its texts:"; grep -oE '(text|content-desc)="[^"]+"' "$logs/tap.xml" | head -40 | sed 's/^/  /'; fail=1; break; }
      echo "tap \"${st#taptext:}\" at $xy"; ad input tap "${xy%,*}" "${xy#*,}" ;;
    # scrolled down in short steps until it's on screen
    find:*) for _ in $(seq 12); do onscreen "${st#find:}"; [ -z "$xy" ] || break; ad input swipe 540 1500 540 1000 600; sleep 1; done
      [ -n "$xy" ] || { echo "no view with text \"${st#find:}\" after scrolling; the texts last on screen:"; grep -oE '(text|content-desc)="[^"]+"' "$logs/tap.xml" | head -40 | sed 's/^/  /'; fail=1; break; }
      echo "found \"${st#find:}\" at $xy" ;;
    press:*) xy=${st#press:}; ad input swipe "${xy%,*}" "${xy#*,}" "${xy%,*}" "${xy#*,}" 900 ;;
    swipe:*) IFS=, read -r x1 y1 x2 y2 <<< "${st#swipe:}"; ad input swipe "$x1" "$y1" "$x2" "$y2" 300 ;;
    text:*) t=${st#text:}; ad input text "$(printf %q "${t// /%s}")" ;;
    key:*) ad input keyevent "KEYCODE_${st#key:}" ;;
    broadcast:*) ad am broadcast -a "${st#broadcast:}" -p "$pkg" >/dev/null ;;
    # A chat link from another app: CHAT[@PC], CHAT a rig chat's name (its gid) or a gid as it is.
    # ~BASE64 after it: more of the query (scripts/boat/phoneshot --context/--from), percent-encoded.
    # via-plain: / via-shared: the same link, opened by the test caller app (android/rigcaller) with a
    # plain startActivity as Capacitor does, or sharing its identity (Android 14's ActivityOptions).
    view:*|via-plain:*|via-shared:*) mode=${st%%:*} v=${st#*:}; q=""; case "$v" in *~*) q=$(printf %s "${v#*~}" | base64 -d); v=${v%%~*} ;; esac
      c=${v%%@*}; g=$(gid "$c"); u="harbor://chat/${g:-$c}"; [ "$v" = "$c" ] || u="$u?pc=${v#*@}"
      [ -z "$q" ] || { case "$u" in *\?*) u="$u&$q" ;; *) u="$u?$q" ;; esac; }
      if [ "$mode" = view ]; then echo "view $u"; ad am start -W -a android.intent.action.VIEW -d "'$u'" >/dev/null || { echo "could not open $u"; fail=1; break; }
      else echo "$mode $u"; ad am start -W -n dev.harbor.rigcaller/.Open --es link "'$u'" $([ "$mode" = via-shared ] && echo --ez share true) >/dev/null ||
        { echo "could not open $u from the test caller"; fail=1; break; }; fi ;;
    # Harbor's process ends; the test caller comes in front; Listen alone starts Harbor again (as root: it
    # isn't exported), so the process has no screen at all.
    cold:*) ad am force-stop "$pkg"; ad am start -W -n dev.harbor.rigcaller/.Open >/dev/null
      ad am start-foreground-service -n "$pkg/$cls.Listen" >/dev/null || { echo "could not start Listen"; fail=1; break; }
      sleep 3; echo "cold: pid $(pid), front: $(ad dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -d '\r' | sed 's/^ *//')" ;;
    front:*) echo "front: $(ad dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -d '\r' | sed 's/^ *//')" ;;
    wait:*) sleep "${st#wait:}" ;;
    # The Clock app's alarms, as Android and the Clock app know them, and the screen as it is (any app in front).
    alarms:*) echo "front: $(ad dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -d '\r' | sed 's/^ *//')"
      echo "alarm clocks (dumpsys alarm):"; ad dumpsys alarm | tr -d '\r' | grep -iE -A3 'next ?alarm ?clock|AlarmClockInfo|deskclock' | head -30 | sed 's/^/  /'
      echo "clock app's alarms:"; ad content query --uri content://com.android.deskclock/alarms 2>&1 | tr -d '\r' | head -10 | sed 's/^/  /'
      n=$((n + 1)); capture "$(printf '%s/%02d-alarms.png' "$shots" "$n")" && echo "shot $(printf '%02d' "$n")-alarms.png" ;;
    gfx:reset) ad dumpsys gfxinfo "$pkg" reset >/dev/null ;;
    gfx:*) echo "gfx ${st#gfx:}:"; ad dumpsys gfxinfo "$pkg" reset | tr -d '\r' |
      grep -E '^(Total frames rendered|Janky frames|[0-9]+th percentile|Number (Slow|Frozen|High input))' | sed 's/^/  /' ;;
    shot:*) shot "${st#shot:}" || { fail=1; break; } ;;
    record:*) record "${st#record:}" ;;
    *) echo "unknown step: $st"; fail=1; break ;;
  esac
done
record_end
phase shots $s
ad logcat -d > "$logs/logcat.txt" 2>/dev/null || true
grep -E 'LOCALAPI|RIGCALLER' "$logs/logcat.txt" | sed 's/^[^:]*: //' | tail -80 || true
[ -z "${CODE:-}" ] || { echo "the shell said:"; grep -E 'harbor-shell' "$logs/logcat.txt" | tail -20 || echo "  (nothing: no harbor-shell lines in logcat)"; }
tar -czf "$HOME/out/shots.tgz" -C "$HOME/out" shots logs
[ "$fail" = 0 ] || { phase total; echo "<== phoneshot FAILED"; tail -20 "$logs/hub.log"; exit 1; }

if [ -n "${SAVE:-}" ]; then
  s=$SECONDS
  echo "==> ready to save"
  ad am force-stop "$pkg"
  timeout 60 "$adb" uninstall "$pkg" >/dev/null
  "$adb" reverse --remove-all >/dev/null 2>&1 || true
  ad logcat -c
  timeout 60 "$adb" emu kill >/dev/null 2>&1 || true
  for _ in $(seq 60); do kill -0 "$emu" 2>/dev/null || break; sleep 1; done
  kill -0 "$emu" 2>/dev/null && { kill "$emu"; sleep 3; }
  "$adb" kill-server >/dev/null 2>&1 || true
  find "$avd" -name '*.lock' -exec rm -rf {} + 2>/dev/null || true
  rm -rf "$avd/rig.avd/snapshots"
  pkill -u "$(id -u)" -f '^bun rig/phonehub\.ts' || true
  sleep 1
  rootfs_down
  rm -rf /tmp/phonehub "$cache/android/emu-update-last-check.ini"
  # Not used here, and a restored sandbox waits for its whole disk to load: Rust's toolchain and
  # build caches go (harbor-build keeps them for the releases).
  rm -rf "$cache/rustup" "$cache/cargo" "$cache"/target*
  echo "home: $(du -xsh "$HOME" 2>/dev/null | cut -f1); biggest: $(du -xsh "$HOME"/* "$HOME"/.[!.]* 2>/dev/null | sort -h | tail -6 | awk '{printf "%s %s, ", $2, $1}')"
  echo "kept: $(du -sh "$sdk" | cut -f1) SDK, $(du -sh "$avd" | cut -f1) AVD, $(du -sh "$cache" | cut -f1) in ~/cache"
  phase save $s
fi
cat "$logs/disk.log"; cpu_report
phase total
echo "<== phoneshot ok"
