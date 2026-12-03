#!/usr/bin/env bash
# Builds Hub (this checkout: Harbor's app forked as Hub, its own world) and installs it for this user:
#   ~/.local/lib/hub/{hub, harbor-app.js, VERSION, RUNTIME, hub-machines/}   the app (runtime + bundle)
#   ~/.local/bin/hub                                                       the command (a link)
#   ~/.local/share/applications/hub.desktop, ~/.local/share/icons/hicolor/scalable/apps/hub.svg
#   ~/.config/systemd/user/hub.service, ~/.local/lib/hub-service/          Hub as a systemd user service: up from boot
#                                                                          (with lingering), started again if it dies
#   ~/Library/LaunchAgents/dev.hub.service.plist                           macOS: the same, as a launchd agent
#   ~/.config/autostart/hub-session.desktop                                gives that service the desktop session at login
#   ~/.config/autostart/hub.desktop                                        without systemd: starts at login (`hub --background`)
#   ~/.local/lib/hub-service/packaging/                                    this installer and what it needs, with
#                                                                          hub-mesh-update.sh (ships it to the backup PCs)
#   ~/.config/systemd/user/hub-mesh-update.{path,timer,service}            main PC (Linux): each new version goes to the
#                                                                          backup PCs named in ~/.config/hub/backups
# Data: ~/.local/share/hub, state ~/.local/state/hub (made at its first start; scripts/hub-cutover.sh in
# creators-hub copies Harbor's there). Port 47940. It never updates itself from Harbor. It does follow Hub's own branch:
# the running Hub builds every push to `hub` of RDevNeo/harbor and restarts into it (HUB.md "Updates"; SOURCE names
# the checkout it watches for this PC's own pushes). Running this again is a manual update.
#
# Headless (--headless; remembered in ~/.config/hub/install.conf, so later updates keep it; HUB_HEADLESS=1 too): a
# backup PC where Hub is only a background service. The runtime, the bundle, the `hub` command and the service (systemd;
# launchd on macOS), nothing of the app: no menu entry or icon, no window launcher, no autostart or session entry, no
# tray icon (HARBOR_NO_TRAY in the service), Hub's own start-at-login default taken, follow-main off (the main PC's
# hub-mesh-update.sh brings each version). An update there stops the service, installs, and starts it again.
#
# The runtime is Harbor's signed release runtime (compiled Bun + native addons), pinned below and checked by sha256.
# Google sign-in clients (baked into Harbor's bundles) come from HARBOR_GOOGLE_* in the environment, else from an
# existing bundle (--google-from FILE, else Person Hub's engine or an old Harbor install).
# hub-machines (the agents' tools for the other PCs) comes from --machines DIR (creators-hub's tools/hub-machines).
#
# Usage: bash packaging/hub-install.sh [--prefix DIR] [--stage DIR | --install-stage DIR] [--google-from BUNDLE] [--machines DIR] [--no-desktop]
#   --stage DIR          only builds into DIR (nothing installed; for checks, and for the cutover's build step)
#   --install-stage DIR  installs what --stage built in DIR (no build); DIR may leave out `hub` (the runtime) when its
#                        RUNTIME is the installed one's
#   --apk FILE           Hub for Android (android/build.sh) to serve to phones at /app.apk (versionCode from its name's
#                        version file, else ts/package.json's version)
#   --prefix DIR         install the app there instead of ~/.local/lib/hub (and no launcher, menu entry or autostart)
#   --no-service         the old way: Hub starts at login from ~/.config/autostart, nothing restarts it
#   --headless           a backup PC: the service only (above); --desktop goes back to the full app
#   --service-only       only the service, this installer's copy and the mesh update units (no build, the app's files
#                        untouched, a running Hub left running)
#   --fetch-runtime OS ARCH  prints the path of the pinned runtime for `uname -s` OS and `uname -m` ARCH (from the build
#                        cache, else downloaded and checked): hub-mesh-update.sh's way to another platform's runtime
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

RUNTIME=0.189.0
# Harbor's release asset per platform (`uname -s`/`uname -m`) and its pinned sha256 (the release's own digest).
runtime_asset() {
  case "$1/$2" in
    Linux/x86_64|Linux/amd64) echo harbor-runtime-x86_64 ;;
    Linux/aarch64|Linux/arm64) echo harbor-runtime-aarch64 ;;
    Darwin/arm64|Darwin/aarch64) echo harbor-runtime-aarch64-macos ;;
    *) return 1 ;;
  esac
}
runtime_sha256() {
  case "$1" in
    harbor-runtime-x86_64) echo e3e0151608d17a0e32465c065d42537004fb18841a2c81c9a985d0ddd3d9d5b8 ;;
    harbor-runtime-aarch64) echo 0d052a3c081d95b54e28742e8ebc0f66a3a3b1a3291914d487ec3a62f5e2e3d8 ;;
    harbor-runtime-aarch64-macos) echo 1779b37e36da1bff4868a54d44b05def21b4921517527999c3fc73d56dcd52dc ;;
    *) return 1 ;;
  esac
}
OS=$(uname -s)
LIB="$HOME/.local/lib/hub"
CONF_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/hub"
INSTALL_CONF="$CONF_DIR/install.conf"
SVC="$HOME/.local/lib/hub-service"
UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
STAGE_ONLY=""
FROM_STAGE=""
APK=""
DESKTOP=1
SERVICE=1
SERVICE_ONLY=""
FETCH_RUNTIME=""
SAVE_MODE=""
# Headless is remembered per PC: the file, then HUB_HEADLESS, then the flags.
HEADLESS=0
[[ -f "$INSTALL_CONF" ]] && HEADLESS=$(sed -n 's/^HEADLESS=//p' "$INSTALL_CONF" | tail -1)
[[ "${HUB_HEADLESS:-}" == 1 ]] && HEADLESS=1
[[ "$HEADLESS" == 1 ]] || HEADLESS=0
GOOGLE_FROM=()
MACHINES=""
for d in "$HOME/Documents/harbor-projects/creators-hub/tools/hub-machines" "$HOME/Documents/harbor-projects/creators-hub-machines/tools/hub-machines"; do
  [[ -z "$MACHINES" && -f "$d/server.ts" ]] && MACHINES="$d"
done
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix) LIB="$2"; DESKTOP=0; shift ;;
    --stage) STAGE_ONLY="$2"; shift ;;
    --install-stage) FROM_STAGE="$2"; shift ;;
    --apk) APK="$2"; shift ;;
    --google-from) GOOGLE_FROM+=("$2"); shift ;;
    --machines) MACHINES="$2"; shift ;;
    --no-desktop) DESKTOP=0 ;;
    --no-service) SERVICE=0 ;;
    --headless) HEADLESS=1; SAVE_MODE=1 ;;
    --desktop) HEADLESS=0; SAVE_MODE=1 ;;
    --service-only) SERVICE_ONLY=1 ;;
    --fetch-runtime) FETCH_RUNTIME="$2/$3"; shift 2 ;;
    *) sed -n '2,46p' "$0"; exit 2 ;;
  esac
  shift
done

say() { echo "hub-install: $*"; }
sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
# The pinned runtime for OS/ARCH in the build cache (downloaded and checked when it isn't there); prints its path.
fetch_runtime() {
  local asset want cache rt c
  asset=$(runtime_asset "$1" "$2") || { say "no Hub runtime for $1 $2" >&2; return 1; }
  want=$(runtime_sha256 "$asset")
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/hub-build"
  mkdir -p "$cache"
  rt="$cache/$asset-$RUNTIME"
  ok() { [[ -f "$1" ]] && [[ "$(sha256_of "$1")" == "$want" ]]; }
  if ! ok "$rt"; then
    for c in "$cache/harbor-runtime-$RUNTIME" "$cache/harbor-runtime-$RUNTIME-${asset#harbor-runtime-}" "$HOME/.cache/creators-hub/engine/harbor-runtime-$RUNTIME" "$LIB/hub"; do
      if ok "$c"; then cp "$c" "$rt.tmp" && mv "$rt.tmp" "$rt"; break; fi
    done
  fi
  if ! ok "$rt"; then
    say "downloading the runtime $RUNTIME ($asset)…" >&2
    curl -fsSL -o "$rt.tmp" "https://github.com/RDevNeo/harbor/releases/download/v$RUNTIME/$asset"
    ok "$rt.tmp" || { rm -f "$rt.tmp"; say "the runtime's sha256 isn't the pinned one" >&2; return 1; }
    mv "$rt.tmp" "$rt"
  fi
  chmod 755 "$rt"
  echo "$rt"
}
save_mode() {
  [[ -n "$SAVE_MODE" ]] || return 0
  mkdir -p "$CONF_DIR"
  printf '# packaging/hub-install.sh: HEADLESS=1 installs Hub as a background service only (a backup PC)\nHEADLESS=%s\n' "$HEADLESS" > "$INSTALL_CONF"
}
# A hard link when it can (no space taken), else a copy.
keep() { ln -f "$1" "$2" 2>/dev/null || cp -p "$1" "$2"; }
install_files() { # DIR with harbor-app.js, RUNTIME, VERSION(.new), and hub, hub.svg, SOURCE, hub-machines/ if it has them
  local from="$1" version old oldrt newrt
  version=$(cat "$from/VERSION.new" 2>/dev/null || cat "$from/VERSION")
  newrt=$(cat "$from/RUNTIME")
  old=$(cat "$LIB/VERSION" 2>/dev/null || true)
  oldrt=$(cat "$LIB/RUNTIME" 2>/dev/null || true)
  mkdir -p "$LIB"
  # Harbor's mark of an install it runs from (the start watchdog, the VERSION watch that restarts into a new build, the
  # APK it serves). Hub's updater never fetches Harbor's releases (delivery.ts harborsReleases).
  touch "$LIB/.managed"
  # What ran until now, for the start watchdog's rollback (install.ts PREVIOUS) if the new one doesn't come up.
  if [[ -n "$old" && "$old" != "$version" && -f "$LIB/harbor-app.js" ]]; then
    rm -rf "$LIB/.previous" && mkdir -p "$LIB/.previous"
    echo "$old" > "$LIB/.previous/VERSION"
    echo "$oldrt" > "$LIB/.previous/RUNTIME"
    keep "$LIB/harbor-app.js" "$LIB/.previous/harbor-app.js"
    [[ -f "$from/hub" && -f "$LIB/hub" && "$oldrt" != "$newrt" ]] && keep "$LIB/hub" "$LIB/.previous/hub"
  fi
  # The runtime only when it changes (it's 200 MB); a stage without one keeps the installed one (checked above).
  if [[ -f "$from/hub" ]] && { [[ ! -f "$LIB/hub" || "$oldrt" != "$newrt" ]] || ! cmp -s "$from/hub" "$LIB/hub"; }; then
    cp "$from/hub" "$LIB/.hub.new" && chmod 755 "$LIB/.hub.new" && mv -f "$LIB/.hub.new" "$LIB/hub"
  fi
  for f in harbor-app.js RUNTIME hub.svg; do
    [[ -f "$from/$f" ]] || continue
    cp "$from/$f" "$LIB/.$f.new" && mv -f "$LIB/.$f.new" "$LIB/$f"
  done
  # The checkout it was built from: the running Hub follows its `hub` branch (followmain.ts, HUB.md "Updates").
  [[ -f "$from/SOURCE" ]] && cp "$from/SOURCE" "$LIB/SOURCE"
  if [[ -d "$from/hub-machines" ]]; then
    rm -rf "$LIB/hub-machines.new"; cp -r "$from/hub-machines" "$LIB/hub-machines.new"
    # the machines' policies are this PC's own once installed: an edited machines.json stays
    [[ -f "$LIB/hub-machines/machines.json" ]] && cp "$LIB/hub-machines/machines.json" "$LIB/hub-machines.new/machines.json"
    rm -rf "$LIB/hub-machines"; mv "$LIB/hub-machines.new" "$LIB/hub-machines"
  fi
  if [[ -n "$APK" ]]; then
    local code
    code=$(node -p "const [a,b,c]=require('./ts/package.json').version.split('.').map(Number); a*1000000+b*1000+c")
    cp "$APK" "$LIB/.harbor-android.apk.new" && mv -f "$LIB/.harbor-android.apk.new" "$LIB/harbor-android.apk"
    echo "$code" > "$LIB/harbor-android.version"
    say "serving Hub for Android ($code) to phones"
  fi
  echo "$version" > "$LIB/.VERSION.new" && mv -f "$LIB/.VERSION.new" "$LIB/VERSION"
  say "installed Hub $version in $LIB"
}
# This installer and what it needs, kept beside the service: hub-mesh-update.sh ships it to the backup PCs.
install_packaging() {
  [[ -f packaging/hub-install.sh ]] || return 0
  local to="$SVC/packaging"
  [[ "$(cd packaging && pwd -P)" == "$(mkdir -p "$to" && cd "$to" && pwd -P)" ]] && return 0
  rm -rf "$to.new"; mkdir -p "$to.new/service"
  cp packaging/hub-install.sh packaging/hub.desktop packaging/hub.svg "$to.new/"
  [[ -f packaging/hub-mesh-update.sh ]] && cp packaging/hub-mesh-update.sh "$to.new/"
  cp packaging/service/* "$to.new/service/"
  rm -rf "$to"; mv "$to.new" "$to"
}
headless_off() { # the app's parts a backup PC doesn't show: menu entry, icon, autostart, session entry, login item
  rm -f "$HOME/.local/share/applications/hub.desktop" "$HOME/.local/share/icons/hicolor/scalable/apps/hub.svg" \
    "$HOME/.config/autostart/hub.desktop" "$HOME/.config/autostart/hub-session.desktop"
  if [[ "$OS" == Darwin ]]; then
    launchctl bootout "gui/$(id -u)/dev.hub.Hub" 2>/dev/null || true
    rm -f "$HOME/Library/LaunchAgents/dev.hub.Hub.plist"
  fi
}
# Before a headless start: follow-main off (the main PC brings each version) and Hub's start-at-login default taken
# (run.ts autostartByDefault writes ~/.config/autostart/hub.desktop or dev.hub.Hub.plist once, when this isn't set).
headless_settings() {
  "$LIB/hub" follow-main off >/dev/null 2>&1 || say "WARNING: couldn't turn follow-main off (hub follow-main off)" >&2
  local db="${XDG_DATA_HOME:-$HOME/.local/share}/hub/harbor.db"
  mkdir -p "$(dirname "$db")"
  HUB_DB="$db" BUN_BE_BUN=1 "$LIB/hub" -e 'const { Database } = require("bun:sqlite"); const d = new Database(process.env.HUB_DB); d.run("PRAGMA busy_timeout = 5000"); d.run("CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)"); d.run("INSERT OR REPLACE INTO kv(k, v) VALUES (?, ?)", ["autostart_default", "1"]); d.close();' \
    || say "WARNING: couldn't turn Hub's start at login off" >&2
}
# Stops Hub's service (headless updates: stop, install, start; no self-restart racing the service manager).
stop_service() {
  if [[ "$OS" == Darwin ]]; then
    launchctl print "gui/$(id -u)/dev.hub.service" >/dev/null 2>&1 || return 0
    launchctl bootout "gui/$(id -u)/dev.hub.service" 2>/dev/null || true
    local i; for i in $(seq 60); do pgrep -f "$LIB/hub --background" >/dev/null || return 0; sleep 0.5; done
    say "WARNING: Hub is still running after its service stopped" >&2
  elif command -v systemctl >/dev/null && systemctl --user is-active --quiet hub.service 2>/dev/null; then
    systemctl --user stop hub.service
  fi
}
# Hub as a systemd user service (packaging/service/hub.service): false where there's no systemd --user to run it.
install_service() {
  command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1 || return 1
  local dropin="$UNITS/hub.service.d"
  mkdir -p "$SVC" "$UNITS"
  for f in start session; do cp packaging/service/$f "$SVC/.$f.new" && chmod 755 "$SVC/.$f.new" && mv -f "$SVC/.$f.new" "$SVC/$f"; done
  cp packaging/service/hub.service "$UNITS/hub.service"
  if [[ $HEADLESS == 1 ]]; then
    # No tray icon; and no session entry (a service that took the desktop's display would show it).
    mkdir -p "$dropin"
    printf '# packaging/hub-install.sh --headless: a backup PC, Hub only in the background (no tray icon)\n[Service]\nEnvironment=HARBOR_NO_TRAY=1\n' > "$dropin/headless.conf"
    rm -f "$HOME/.config/autostart/hub-session.desktop"
  else
    rm -f "$dropin/headless.conf"
    rmdir "$dropin" 2>/dev/null || true
    mkdir -p "$HOME/.config/autostart"
    printf '[Desktop Entry]\nType=Application\nName=Hub session\nComment=Gives Hub'"'"'s service this desktop session (display, tray)\nExec=%s\nTerminal=false\nNoDisplay=true\nX-GNOME-Autostart-enabled=true\n' "$SVC/session" > "$HOME/.config/autostart/hub-session.desktop"
  fi
  systemctl --user daemon-reload
  systemctl --user enable hub.service 2>/dev/null
  [[ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" == yes ]] || say "lingering is off: Hub's service starts at login, not at boot (loginctl enable-linger $(id -un) turns it on)"
  if systemctl --user is-active --quiet hub.service; then
    :
  elif ! flock -n "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/hub.lock" true 2>/dev/null; then
    say "hub.service is enabled; the Hub running now isn't it: it takes over at the next boot, or now with: $LIB/hub quit; systemctl --user start hub"
  else
    systemctl --user start hub.service && say "started hub.service"
  fi
  return 0
}
# macOS: the same as a launchd agent (dev.hub.service): at login, and again whenever it exits.
install_launchd() {
  local plist="$HOME/Library/LaunchAgents/dev.hub.service.plist" uid path notray="" log="$HOME/Library/Logs/hub.log"
  uid=$(id -u)
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  # The login shell's PATH (agents need ~/.local/bin, Homebrew…): the one written before, else the shell's.
  path=$(plutil -extract EnvironmentVariables.PATH raw "$plist" 2>/dev/null || true)
  [[ -n "$path" ]] || path=$("${SHELL:-/bin/zsh}" -lc 'printf %s "$PATH"' 2>/dev/null || true)
  [[ -n "$path" ]] || path="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  [[ $HEADLESS == 1 ]] && notray='
    <key>HARBOR_NO_TRAY</key>
    <string>1</string>'
  cat > "$plist.new" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <!-- packaging/hub-install.sh: Hub in the background, kept up by launchd: started at login and again whenever it exits.
       Restart: launchctl kickstart -k gui/\$(id -u)/dev.hub.service   Stop until next login: launchctl bootout gui/\$(id -u)/dev.hub.service
       Log: ~/Library/Logs/hub.log -->
  <key>Label</key>
  <string>dev.hub.service</string>
  <key>ProgramArguments</key>
  <array>
    <string>$LIB/hub</string>
    <string>--background</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$path</string>
    <key>HUB_SERVICE</key>
    <string>launchd</string>$notray
  </dict>
  <key>StandardOutPath</key>
  <string>$log</string>
  <key>StandardErrorPath</key>
  <string>$log</string>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
PLIST
  local changed=1
  if cmp -s "$plist.new" "$plist"; then rm -f "$plist.new"; changed=0; else mv -f "$plist.new" "$plist"; fi
  if launchctl print "gui/$uid/dev.hub.service" >/dev/null 2>&1; then
    [[ $changed == 1 ]] || return 0
    launchctl bootout "gui/$uid/dev.hub.service" 2>/dev/null || true
    sleep 1
  fi
  launchctl bootstrap "gui/$uid" "$plist" && say "started dev.hub.service"
}
# The main PC (Linux, not headless): each new version goes to the backup PCs (hub-mesh-update.sh): when VERSION
# changes here (this installer, follow-main, a rollback) and every 15 minutes (a backup that was off).
install_mesh_units() {
  command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1 || return 0
  [[ -f packaging/service/hub-mesh-update.service ]] || return 0
  if [[ $HEADLESS == 1 ]]; then
    systemctl --user disable --now hub-mesh-update.path hub-mesh-update.timer 2>/dev/null || true
    rm -f "$UNITS"/hub-mesh-update.{path,timer,service}
    return 0
  fi
  mkdir -p "$UNITS"
  cp packaging/service/hub-mesh-update.{path,timer,service} "$UNITS/"
  systemctl --user daemon-reload
  systemctl --user enable --now hub-mesh-update.path hub-mesh-update.timer 2>/dev/null || say "WARNING: couldn't enable hub-mesh-update" >&2
  [[ -s "$CONF_DIR/backups" ]] || say "no backup PCs (one name of machines.json per line in $CONF_DIR/backups): hub-mesh-update does nothing"
}
# What sits in the user's session: the command, the launcher and menu entry or not, the service.
user_level() {
  [[ $DESKTOP == 1 ]] || return 0
  mkdir -p "$HOME/.local/bin"
  ln -sfn "$LIB/hub" "$HOME/.local/bin/hub"
  if [[ $HEADLESS == 1 ]]; then
    headless_off
    if [[ "$OS" == Darwin ]]; then install_launchd
    elif ! install_service; then say "WARNING: no systemd --user here: nothing starts Hub (headless has no autostart entry)" >&2
    fi
  elif [[ "$OS" == Darwin ]]; then
    install_launchd
  else
    mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/scalable/apps" "$HOME/.config/autostart"
    sed "s#^Exec=hub#Exec=$LIB/hub#" packaging/hub.desktop > "$HOME/.local/share/applications/hub.desktop"
    cp packaging/hub.svg "$HOME/.local/share/icons/hicolor/scalable/apps/hub.svg"
    if [[ $SERVICE == 1 ]] && install_service; then
      # The service runs Hub; this entry stays (Settings › General shows start at login from it) but off.
      printf '[Desktop Entry]\nType=Application\nName=Hub\nComment=Hub runs as the systemd user service hub.service\nExec=%s --background\nIcon=hub\nTerminal=false\nHidden=true\nX-GNOME-Autostart-enabled=false\n' "$LIB/hub" > "$HOME/.config/autostart/hub.desktop"
    else
      printf '[Desktop Entry]\nType=Application\nName=Hub\nComment=Starts Hub in the background\nExec=%s --background\nIcon=hub\nTerminal=false\nX-GNOME-Autostart-enabled=true\n' "$LIB/hub" > "$HOME/.config/autostart/hub.desktop"
    fi
    command -v update-desktop-database >/dev/null && update-desktop-database -q "$HOME/.local/share/applications" 2>/dev/null || true
    command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
  fi
  [[ $SERVICE == 1 ]] && install_mesh_units
  return 0
}
# Installs the files in DIR, then everything around them. Headless: the service is stopped first and started after.
install_all() {
  save_mode
  install_packaging
  if [[ $HEADLESS == 1 && $DESKTOP == 1 ]]; then
    stop_service
    install_files "$1"
    headless_settings
  else
    install_files "$1"
  fi
  user_level
}
if [[ -n "$FETCH_RUNTIME" ]]; then
  fetch_runtime "${FETCH_RUNTIME%%/*}" "${FETCH_RUNTIME#*/}"
  exit
fi
if [[ -n "$SERVICE_ONLY" ]]; then
  [[ -x "$LIB/hub" ]] || { say "no Hub installed in $LIB" >&2; exit 1; }
  save_mode
  install_packaging
  [[ $HEADLESS == 1 ]] && headless_settings
  user_level
  exit 0
fi
if [[ -n "$FROM_STAGE" ]]; then
  [[ -f "$FROM_STAGE/harbor-app.js" && -f "$FROM_STAGE/RUNTIME" ]] || { say "no staged build in $FROM_STAGE" >&2; exit 1; }
  if [[ ! -x "$FROM_STAGE/hub" ]] && { [[ ! -x "$LIB/hub" ]] || [[ "$(cat "$FROM_STAGE/RUNTIME")" != "$(cat "$LIB/RUNTIME" 2>/dev/null)" ]]; }; then
    say "$FROM_STAGE has no runtime (hub) and the installed one isn't runtime $(cat "$FROM_STAGE/RUNTIME")" >&2; exit 1
  fi
  install_all "$FROM_STAGE"
  exit 0
fi
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/hub-build"
mkdir -p "$CACHE"
RT=$(fetch_runtime "$OS" "$(uname -m)")

COMMIT=$(git rev-parse HEAD)
VERSION="$(sed -n 's/^  "version": *"\([^"]*\)".*/\1/p' ts/package.json | head -1)+${COMMIT:0:7}"
[[ -z "$(git status --porcelain -- ts)" ]] || VERSION="$VERSION-dirty"
STAGE=$(mktemp -d "$CACHE/stage.XXXXXX")
trap 'rm -rf "$STAGE"' EXIT
GENV="$STAGE/google.env"
if [[ -n "${HARBOR_GOOGLE_CLIENT_ID:-}" ]]; then say "google clients: from the environment"
elif ! BUN_BE_BUN=1 "$RT" packaging/hub-google.cjs "$GENV" ${GOOGLE_FROM[@]+"${GOOGLE_FROM[@]}"} "$LIB/harbor-app.js" "$HOME/.local/opt/creators-hub/engine/harbor-app.js" "$HOME/.local/lib/harbor/harbor-app.js"; then
  say "WARNING: no Google clients found (Google sign-ins of integrations won't work); pass --google-from BUNDLE" >&2
fi

say "building $VERSION…"
(
  cd ts
  export BUN_BE_BUN=1
  if [[ -f "$GENV" ]]; then set -a; . "$GENV"; set +a; fi
  nice "$RT" install --frozen-lockfile >/dev/null
  nice "$RT" node_modules/typescript/bin/tsc --noEmit
  nice "$RT" scripts/build.ts app "$STAGE/harbor-app.js" --version "$VERSION" --min-runtime "$RUNTIME" --sha "$COMMIT" >/dev/null
)
"$RT" smoke-bundle "$STAGE/harbor-app.js"

OUT="$STAGE/hub"
mkdir -p "$OUT"
cp "$RT" "$OUT/hub"
mv "$STAGE/harbor-app.js" "$OUT/harbor-app.js"
echo "$RUNTIME" > "$OUT/RUNTIME"
COMMON=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)
[[ -n "$COMMON" && "$(basename "$COMMON")" == ".git" ]] && dirname "$COMMON" > "$OUT/SOURCE"
cp packaging/hub.svg "$OUT/hub.svg"
if [[ -n "$MACHINES" ]]; then
  mkdir -p "$OUT/hub-machines"
  (cd "$MACHINES" && for f in *.ts *.json; do [[ -f "$f" ]] && cp "$f" "$OUT/hub-machines/"; done)
  say "hub-machines from $MACHINES"
else
  say "WARNING: no hub-machines (--machines DIR): agents won't have the other PCs' tools" >&2
fi
echo "$VERSION" > "$OUT/VERSION.new"

if [[ -n "$STAGE_ONLY" ]]; then
  rm -rf "$STAGE_ONLY"; mkdir -p "$(dirname "$STAGE_ONLY")"
  mv "$OUT/VERSION.new" "$OUT/VERSION"
  mv "$OUT" "$STAGE_ONLY"
  say "built $VERSION in $STAGE_ONLY (not installed)"
  exit 0
fi

# Install: the files beside the running ones, then VERSION last (a running Hub restarts into the new build on it).
install_all "$OUT"
