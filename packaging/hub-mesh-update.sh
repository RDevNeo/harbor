#!/usr/bin/env bash
# Brings the backup PCs to the Hub version this PC runs, installed headless there (hub-install.sh --headless: the
# service only, no menu entry, launcher, autostart or tray). The main PC runs it (hub-mesh-update.path: when its
# VERSION changes; hub-mesh-update.timer: every 15 minutes, for a PC that was off). Nothing here can touch this PC's own
# install: it only reads ~/.local/lib/hub, and a backup that fails is logged and tried again at the next look.
#
#   ~/.config/hub/backups        the backup PCs: one machines.json name per line (# comments). None: nothing to do.
#   machines.json                how to reach them (user, hosts, port, identityFile): Hub's hub-machines one, over SSH
#                                on Tailscale as the machines tools do (HUB_MACHINES_CONFIG names another)
#   ~/.local/share/hub/hub-mesh-update.log   what happened (only changes: a push, a failure, a PC going away or back)
#
# Per PC: the first of its hosts that answers; its platform, installed and running version, headless or not. When a
# version isn't this PC's or it isn't headless yet, it gets this PC's bundle (harbor-app.js: the same file on Linux and macOS), the runtime only when its RUNTIME
# differs (its platform's: this PC's own file when it's the same platform, else hub-install.sh --fetch-runtime), and
# this PC's copy of the installer (~/.local/lib/hub-service/packaging), which installs it there with --headless (stops
# the service, installs, starts it). Then it waits until that PC's service runs the version (its starting.json says
# so for the service's own main process), restarting the service once if it doesn't come.
# Only a version this PC itself runs is pushed (its starting.json, waited for up to HUB_MESH_WAIT seconds).
#
# Usage: hub-mesh-update.sh [NAME…]   (names: only those, even if they aren't in the backups file)
set -uo pipefail
LIB=${HUB_LIB:-$HOME/.local/lib/hub}
PKG=$(cd "$(dirname "$0")" && pwd)
CONF=${XDG_CONFIG_HOME:-$HOME/.config}/hub/backups
MACHINES=${HUB_MACHINES_CONFIG:-$LIB/hub-machines/machines.json}
DATA=${XDG_DATA_HOME:-$HOME/.local/share}/hub
LOG=$DATA/hub-mesh-update.log
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/hub-build
STATE=$CACHE/mesh-update.state
WAIT_LOCAL=${HUB_MESH_WAIT:-180}
REMOTE_DIR='.cache/hub-build/mesh-in'

mkdir -p "$CACHE" "$DATA"
log() { printf '%s %s\n' "$(date '+%F %T')" "$*" >> "$LOG"; echo "hub-mesh-update: $*"; }
say() { echo "hub-mesh-update: $*"; }

names=("$@")
if [[ ${#names[@]} -eq 0 ]]; then
  [[ -s $CONF ]] || exit 0
  while read -r n _; do [[ -n $n && $n != \#* ]] && names+=("$n"); done < "$CONF"
fi
[[ ${#names[@]} -gt 0 ]] || exit 0

# One run at a time (the path unit and the timer can meet).
LOCKD=$CACHE/mesh-update.lock.d
if ! mkdir "$LOCKD" 2>/dev/null; then
  pid=$(cat "$LOCKD/pid" 2>/dev/null)
  if [[ -n $pid ]] && kill -0 "$pid" 2>/dev/null; then say "another run ($pid) is on"; exit 0; fi
  rm -rf "$LOCKD"; mkdir "$LOCKD" || exit 0
fi
echo $$ > "$LOCKD/pid"
TMP=$(mktemp -d "$CACHE/mesh-out.XXXXXX")
trap 'rm -rf "$LOCKD" "$TMP"' EXIT

field() { sed -n "s/.*\"$1\":\"\\{0,1\\}\\([^\",}]*\\).*/\\1/p" "$2" 2>/dev/null | head -1; }
# This PC's version, once its Hub runs it (a build that's rolled back here goes nowhere).
V=$(cat "$LIB/VERSION" 2>/dev/null) || { say "no Hub installed in $LIB"; exit 0; }
for (( i = 0; ; i += 5 )); do
  sj=$LIB/starting.json
  pid=$(field pid "$sj")
  if [[ $(field version "$sj") == "$V" && $(field stage "$sj") == ok && -n $pid ]] && kill -0 "$pid" 2>/dev/null; then break; fi
  if (( i >= WAIT_LOCAL )); then log "this PC doesn't run $V (yet): nothing pushed"; exit 0; fi
  sleep 5
  [[ $(cat "$LIB/VERSION" 2>/dev/null) == "$V" ]] || { say "VERSION changed again: the next run takes it"; exit 0; }
done
RT_VERSION=$(cat "$LIB/RUNTIME")

state_get() { sed -n "s/^$1 //p" "$STATE" 2>/dev/null | tail -1; }
state_set() { { grep -v "^$1 " "$STATE" 2>/dev/null; echo "$1 $2"; } > "$STATE.new"; mv -f "$STATE.new" "$STATE"; }
# Logs only when a PC's state changes (the timer looks every 15 minutes).
note() { local n=$1 s=$2; shift 2; [[ $(state_get "$n") == "$s" ]] || log "$n: $*"; state_set "$n" "$s"; }

machine() { # NAME → "user port identityFile host…" from machines.json
  HUB_M="$MACHINES" HUB_N="$1" BUN_BE_BUN=1 "$LIB/hub" -e 'const m = JSON.parse(require("fs").readFileSync(process.env.HUB_M, "utf8"))[process.env.HUB_N]; if (m && m.user && m.hosts?.length) console.log([m.user, m.port || 22, m.identityFile || "-", ...m.hosts].join(" "));' 2>/dev/null
}
mkdir -p "$HOME/.cache/hub-machines" && chmod 700 "$HOME/.cache/hub-machines"
SSH_BASE=(-o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=15 -o ServerAliveCountMax=4
  -o ControlMaster=auto -o "ControlPath=$HOME/.cache/hub-machines/cm-%C" -o ControlPersist=120 -o LogLevel=ERROR)

# What runs on the backup PC: its platform, its installed and running versions, its runtime.
read -r -d '' PROBE <<'SH'
L=$HOME/.local/lib/hub
f() { sed -n "s/.*\"$1\":\"\{0,1\}\([^\",}]*\).*/\1/p" "$L/starting.json" 2>/dev/null | head -1; }
running() {
  pid=$(f pid)
  if [ "$(uname -s)" = Darwin ]; then svc=$(launchctl list dev.hub.service 2>/dev/null | sed -n 's/.*"PID" = \([0-9]*\);.*/\1/p')
  else svc=$(systemctl --user show -p MainPID --value hub.service 2>/dev/null); fi
  if [ "$(f stage)" = ok ] && [ -n "$pid" ] && [ "$pid" = "$svc" ] && kill -0 "$pid" 2>/dev/null; then f version; else echo "-"; fi
}
SH
probe_cmd="$PROBE
echo \"os=\$(uname -s) arch=\$(uname -m) installed=\$(cat \$L/VERSION 2>/dev/null || echo -) runtime=\$(cat \$L/RUNTIME 2>/dev/null || echo -) running=\$(running) headless=\$(sed -n 's/^HEADLESS=//p' \${XDG_CONFIG_HOME:-\$HOME/.config}/hub/install.conf 2>/dev/null | tail -1)\""
# Waits up to $1 seconds for the service to run $2; prints the running version at the end.
wait_cmd() { printf '%s\nfor i in $(seq %d); do r=$(running); [ "$r" = "%s" ] && break; sleep 5; done; echo "running=$(running)"\n' "$PROBE" "$(( $1 / 5 ))" "$2"; }

update_one() {
  local name=$1 m user port id host h info os arch installed runtime running headless out rc
  m=$(machine "$name")
  [[ -n $m ]] || { note "$name" unknown "not in $MACHINES"; return 1; }
  read -r user port id hosts <<< "$m"
  local ssh_args=("${SSH_BASE[@]}" -p "$port")
  [[ $id != - ]] && ssh_args+=(-o IdentitiesOnly=yes -i "${id/#\~/$HOME}")
  host=""
  for h in $hosts; do
    if ssh "${ssh_args[@]}" -o ConnectTimeout=6 "$user@$h" 'echo __hub_ok__' 2>/dev/null | grep -q __hub_ok__; then host=$h; break; fi
  done
  [[ -n $host ]] || { note "$name" away "unreachable ($hosts): updated when it's back"; return 0; }
  rs() { ssh "${ssh_args[@]}" -o ConnectTimeout=10 "$user@$host" "$@"; }
  info=$(rs bash -s <<< "$probe_cmd" 2>&1 | tail -1)
  for kv in $info; do case $kv in os=*) os=${kv#os=} ;; arch=*) arch=${kv#arch=} ;; installed=*) installed=${kv#installed=} ;; runtime=*) runtime=${kv#runtime=} ;; running=*) running=${kv#running=} ;; headless=*) headless=${kv#headless=} ;; esac; done
  [[ -n ${os:-} ]] || { note "$name" failed "couldn't read its state: $info"; return 1; }
  if [[ $installed == "$V" && $running == "$V" && $headless == 1 ]]; then note "$name" "ok $V" "runs $V"; return 0; fi
  log "$name ($host, $os $arch): installed $installed, running $running$([[ $headless == 1 ]] || echo ", not headless yet") → $V headless"

  # The stage: this PC's bundle, its runtime only when that PC's differs, and the installer.
  local out=$TMP/$name
  rm -rf "$out"; mkdir -p "$out/stage"
  cp -R "$PKG" "$out/packaging"
  cp "$LIB/harbor-app.js" "$LIB/RUNTIME" "$out/stage/"
  [[ -f $LIB/hub.svg ]] && cp "$LIB/hub.svg" "$out/stage/"
  echo "$V" > "$out/stage/VERSION"
  if [[ $runtime != "$RT_VERSION" ]]; then
    if [[ $os == "$(uname -s)" && $arch == "$(uname -m)" ]]; then cp "$LIB/hub" "$out/stage/hub"
    else
      local rtf
      [[ $(grep -m1 '^RUNTIME=' "$PKG/hub-install.sh" | cut -d= -f2) == "$RT_VERSION" ]] && rtf=$(bash "$PKG/hub-install.sh" --fetch-runtime "$os" "$arch") \
        || { note "$name" failed "no runtime $RT_VERSION for $os $arch (hub-install.sh pins another, or the download failed)"; return 1; }
      cp "$rtf" "$out/stage/hub"
    fi
    say "$name: with runtime $RT_VERSION"
  fi
  # Over: the files, then the install (its output goes to the log).
  if ! tar -C "$out" -cf - packaging stage | gzip -1 | rs "rm -rf ~/$REMOTE_DIR && mkdir -p ~/$REMOTE_DIR && gzip -dc | tar -C ~/$REMOTE_DIR -xf -" 2>>"$LOG"; then
    note "$name" failed "copying to it failed"; return 1
  fi
  out=$(rs "bash ~/$REMOTE_DIR/packaging/hub-install.sh --install-stage ~/$REMOTE_DIR/stage --headless 2>&1; echo \"exit=\$?\"; rm -rf ~/$REMOTE_DIR" 2>&1)
  printf '%s\n' "$out" | sed "s/^/  $name: /" >> "$LOG"
  rc=$(printf '%s\n' "$out" | sed -n 's/^exit=//p' | tail -1)
  [[ $rc == 0 ]] || { note "$name" failed "its install failed (exit ${rc:-?}): above"; return 1; }
  running=$(rs bash -s <<< "$(wait_cmd 120 "$V")" 2>&1 | sed -n 's/^running=//p' | tail -1)
  if [[ $running != "$V" ]]; then
    log "$name: its service doesn't run $V after 2 minutes (${running:-?}): restarting it"
    rs 'if [ "$(uname -s)" = Darwin ]; then launchctl kickstart -k gui/$(id -u)/dev.hub.service; else systemctl --user restart hub.service; fi' >>"$LOG" 2>&1
    running=$(rs bash -s <<< "$(wait_cmd 90 "$V")" 2>&1 | sed -n 's/^running=//p' | tail -1)
  fi
  [[ $running == "$V" ]] || { note "$name" failed "installed $V but its service runs ${running:-nothing}"; return 1; }
  log "$name: updated: its service runs $V"; state_set "$name" "ok $V"
  return 0
}

fails=0
for n in "${names[@]}"; do update_one "$n" || fails=$((fails + 1)); done
exit 0
