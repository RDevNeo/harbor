#!/bin/bash
# rig/personsscroll.ts on a private headless sway, in its own namespaces (no network, no screen of this PC): its output.
# Usage: ts/rig/personsscroll.sh [CASE]   (CASE: only those whose name starts with it, like 3a)
# BUN=/path/to/bun: the real binary (a version manager's shim needs the home this run doesn't have).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
if [ "${1:-}" != --inner ]; then exec unshare -Urnm "$0" --inner "$@"; fi
shift
mount -t sysfs sysfs /sys 2>/dev/null || true
[ "$(ls /sys/class/net)" = lo ] || { echo "refused: not in a network namespace with only lo" >&2; exit 99; }
for c in /dev/dri/card*; do [ -e "$c" ] || continue; mount --bind /dev/null "$c" || { echo "refused: can't hide $c" >&2; exit 99; }; done
T=$(mktemp -d); chmod 700 "$T"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$T"' EXIT
env -i HOME="$T" XDG_RUNTIME_DIR="$T" WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 PATH=/usr/bin:/bin sway -c "$here/sway.conf" > "$T/sway.log" 2>&1 &
for _ in $(seq 100); do [ -S "$T/wayland-1" ] && break; sleep 0.05; done
[ -S "$T/wayland-1" ] || { cat "$T/sway.log" >&2; exit 1; }
cd "$here/.."
env -i HOME="$T" XDG_RUNTIME_DIR="$T" WAYLAND_DISPLAY=wayland-1 PATH=/usr/bin:/bin LANG=C.UTF-8 PERSONS_BENCH_TS="${PERSONS_BENCH_TS:-}" \
  ${BUN:-$(command -v bun)} rig/personsscroll.ts "$@"
