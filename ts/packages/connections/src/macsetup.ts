// A new Discord Host instance on the MacBook, for one more Discord account of the user's: the one fixed script below, run
// over the same SSH Hub uses for the relay (channel.ts: hub-machines' user, address and key, only known host keys, no
// forwards). It follows the instances already there (ink.fagner.discord-host-<name>): a launchd agent of its own, its
// own data folder "Discord Host <Name>", token folder ~/.config/discord-host-<name> (700; Discord Host writes its token
// there, 600), log folder, a free port on 127.0.0.1 and QUIET mode (its window shows only when asked).
//
// What it never does: use a label, folder or port that's taken; look at the other instances in any way but their files'
// names (their ports are known and skipped: it asks GET /status of its own new port alone); start when the Mac has
// less than 1.5 GB free and inactive memory (an instance takes about 0.7 GB). If any step fails it removes what it made,
// and only that. `remove` takes off an instance only when the marker it left in its data folder names it.
// The script is constant: the name, the only thing that varies, is checked here and there. (In its text below, bash's
// "${" is written "@{", so the template leaves it alone.)
import { homedir } from "node:os";
import { INSTANCE_NAME } from "./hosts.ts";
import { type Machine } from "./channel.ts";

/** Ports the instances already there use (Fagner's, Filipe's, Igor's): never tried, never asked. */
export const KNOWN_PORTS: readonly number[] = [8790, 8795, 8797];
/** Where a new instance's port is looked for. */
export const PORT_RANGE = [8800, 8899] as const;
/** The least free and inactive memory a new instance is started with (bytes), and what one takes. */
export const NEED_BYTES = 1.5 * 1024 ** 3;
export const INSTANCE_GB = 0.7;

export const SETUP_SCRIPT = String.raw`#!/bin/bash
# Hub: a new Discord Host instance (create NAME), or one Hub made taken off again (remove NAME). Prints one JSON line.
set -u
umask 077
PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
say() { printf '%s\n' "$1"; }
fail() { say "{\"ok\":false,\"step\":\"$1\",\"error\":\"$2\"}"; exit 1; }
# (the script comes on stdin: it's read whole, as one function, before anything runs, and nothing it runs reads stdin)
main() {
verb="@{1:-}"
name="@{2:-}"
case "$name" in ""|fagner|filipe|igor) fail check "That name is one of the instances already there.";; esac
if ! printf '%s' "$name" | grep -Eq '^[a-z0-9]{2,20}$'; then fail check "A name of 2 to 20 lowercase letters and digits."; fi
title="$(printf '%s' "@{name:0:1}" | tr '[:lower:]' '[:upper:]')@{name:1}"
uid="$(id -u)"
label="ink.fagner.discord-host-$name"
agents="$HOME/Library/LaunchAgents"
plist="$agents/$label.plist"
data="$HOME/Library/Application Support/Discord Host $title"
conf="$HOME/.config/discord-host-$name"
logs="$HOME/Library/Logs/Discord Host $title"
marker="$data/.hub-made"
repo="$HOME/work/discord-host"

if [ "$verb" = remove ]; then
  # only an instance this script made: its marker names it
  [ -f "$marker" ] && [ "$(cat "$marker")" = "$name" ] || fail check "Hub didn't make that instance, so it doesn't remove it."
  launchctl bootout "gui/$uid/$label" >/dev/null 2>&1
  rm -f "$plist"
  rm -rf "$data" "$conf" "$logs"
  say "{\"ok\":true,\"removed\":\"$label\"}"
  exit 0
fi
[ "$verb" = create ] || fail check "create NAME or remove NAME."

# --- nothing is made before every check passed ---
if launchctl print "gui/$uid/$label" >/dev/null 2>&1; then fail taken "The label $label is in use."; fi
for f in "$plist" "$data" "$conf" "$logs"; do
  if [ -e "$f" ]; then fail taken "$(basename "$f") is there already."; fi
done
[ -f "$repo/scripts/start.ts" ] || fail check "Discord Host isn't in ~/work/discord-host."
bunbin="$(command -v bun || true)"
[ -n "$bunbin" ] || fail check "Bun isn't installed."
bun="$("$bunbin" -e 'process.stdout.write(process.execPath)' 2>/dev/null)"
[ -x "$bun" ] || fail check "Bun doesn't start."

vm="$(vm_stat)" || fail memory "The free memory couldn't be read."
page="$(printf '%s\n' "$vm" | sed -n 's/.*page size of \([0-9][0-9]*\) bytes.*/\1/p')"
free="$(printf '%s\n' "$vm" | awk '/^Pages free:/ {gsub(/\./,"",$3); print $3}')"
inactive="$(printf '%s\n' "$vm" | awk '/^Pages inactive:/ {gsub(/\./,"",$3); print $3}')"
[ -n "$page" ] && [ -n "$free" ] && [ -n "$inactive" ] || fail memory "The free memory couldn't be read."
have=$(( (free + inactive) * page ))
need=1610612736
if [ "$have" -lt "$need" ]; then
  gb="$(awk -v b="$have" 'BEGIN { printf "%.1f", b / 1073741824 }')"
  fail memory "The MacBook has $gb GB free; a new Discord needs 1.5 GB (it uses about 0.7 GB)."
fi

port=""
p=8800
while [ "$p" -le 8899 ]; do
  case "$p" in 8790|8795|8797) p=$((p + 1)); continue;; esac
  taken=""
  for other in "$agents"/ink.fagner.discord-host*.plist; do
    [ -f "$other" ] || continue
    if grep -q "<string>$p</string>" "$other"; then taken=1; fi
  done
  if [ -z "$taken" ] && ! lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then port="$p"; break; fi
  p=$((p + 1))
done
[ -n "$port" ] || fail port "No free port between 8800 and 8899."

# --- made one by one; a failure removes only what was made here ---
made=()
booted=""
step=make
cleanup() {
  if [ -n "$booted" ]; then launchctl bootout "gui/$uid/$label" >/dev/null 2>&1; fi
  local i
  for (( i=@{#made[@]}-1; i>=0; i-- )); do rm -rf "@{made[$i]}"; done
}
trap 'cleanup; fail "$step" "Stopped."' INT TERM HUP
die() { cleanup; fail "$step" "$1"; }

mkdir -m 700 -p "$HOME/.config" || die "The config folder couldn't be made."
mkdir -m 700 "$conf" || die "The token folder couldn't be made."
made+=("$conf")
mkdir -m 700 "$data" || die "The data folder couldn't be made."
made+=("$data")
printf '%s' "$name" > "$marker" || die "The data folder couldn't be written."
mkdir -p "$logs" || die "The log folder couldn't be made."
made+=("$logs")
mkdir -p "$agents" || die "LaunchAgents couldn't be made."
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
step=plist
cat > "$plist" <<PLIST || die "The launchd agent couldn't be written."
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$bun")</string>
    <string>$(xml "$repo/scripts/start.ts")</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml "$repo")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>DISCORD_HOST_PORT</key><string>$port</string>
    <key>DISCORD_HOST_QUIET</key><string>1</string>
    <key>DISCORD_HOST_DATA</key><string>$(xml "$data")</string>
    <key>DISCORD_HOST_CONFIG</key><string>$(xml "$conf")</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "$logs/discord-host.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$logs/discord-host.log")</string>
</dict>
</plist>
PLIST
made+=("$plist")
chmod 644 "$plist" || die "The launchd agent couldn't be written."

step=start
launchctl bootstrap "gui/$uid" "$plist" >/dev/null 2>&1 || die "launchd didn't start it."
booted=1

# its token, made by Discord Host on its first start, then its own /status (only its port is ever asked)
step=answer
token=""
for i in $(seq 1 60); do
  if [ -s "$conf/token" ]; then token="$(tr -d '\n' < "$conf/token")"; fi
  [ -n "$token" ] && break
  sleep 1
done
[ -n "$token" ] || die "It didn't make its token."
chmod 700 "$conf" && chmod 600 "$conf/token" || die "The token's folder couldn't be locked."
answered=""
for i in $(seq 1 90); do
  if curl -s -m 4 -H @<(printf 'authorization: Bearer %s\n' "$token") "http://127.0.0.1:$port/status" 2>/dev/null | grep -q '"discord-host"'; then answered=1; break; fi
  sleep 1
done
token=""
[ -n "$answered" ] || die "It didn't answer on its port."
trap - INT TERM HUP
say "{\"ok\":true,\"label\":\"$label\",\"port\":$port,\"tokenFile\":\".config/discord-host-$name/token\"}"
}
main "$@" </dev/null
`.replaceAll("@{", "${");

/** The one command run there: the script comes on stdin, the verb and the checked name as its arguments. */
export function setupRemote(verb: "create" | "remove", name: string): string {
  if (!INSTANCE_NAME.test(name)) throw new Error("A name of 2 to 20 lowercase letters and digits");
  return `/bin/bash -s -- ${verb} ${name}`;
}

/** ssh to that PC for the script: the relay's options (known host keys only, no forwards, its key). */
export function setupSsh(m: Machine, address: string, remote: string): string[] {
  const o = ["BatchMode=yes", "ConnectTimeout=6", "StrictHostKeyChecking=yes", "ServerAliveInterval=15", "ServerAliveCountMax=4", "ControlMaster=no", "ControlPath=none", "ForwardAgent=no", "ForwardX11=no", "ClearAllForwardings=yes", "LogLevel=ERROR"];
  const key = m.identityFile ? ["-o", "IdentitiesOnly=yes", "-i", m.identityFile.replace(/^~(?=\/)/, homedir())] : [];
  return ["ssh", "-T", ...o.flatMap((x) => ["-o", x]), ...key, ...(m.port ? ["-p", String(m.port)] : []), `${m.user}@${address}`, remote];
}

export type SetupResult = { ok: true; label: string; port: number; tokenFile: string } | { ok: true; removed: string } | { ok: false; step: string; error: string };

/** Runs the script with `command` (ssh to the PC; tests: a fake Mac's shell) and reads its one answer. */
export async function runSetup(command: string[], o: { ms?: number; env?: Record<string, string> } = {}): Promise<SetupResult> {
  const p = Bun.spawn(command, { stdin: "pipe", stdout: "pipe", stderr: "ignore", ...(o.env ? { env: o.env } : {}) });
  p.stdin.write(SETUP_SCRIPT);
  await p.stdin.end();
  const timer = setTimeout(() => p.kill(), o.ms ?? 4 * 60_000);
  const out = await new Response(p.stdout).text();
  await p.exited;
  clearTimeout(timer);
  const line = out.trim().split("\n").at(-1) ?? "";
  try {
    const r = JSON.parse(line) as SetupResult;
    if (r.ok === true && "port" in r && (!Number.isInteger(r.port) || !/^\.config\/discord-host-[a-z0-9]+\/token$/.test(r.tokenFile))) throw new Error("bad");
    if (typeof r.ok === "boolean") return r;
  } catch {
    // said below
  }
  return { ok: false, step: "ssh", error: p.signalCode ? "The MacBook took too long." : "The MacBook didn't answer." };
}
