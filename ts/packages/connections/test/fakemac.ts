// A made-up MacBook for the setup script (macsetup.ts): a home of its own with the three instances that are there
// (Fagner's, Filipe's, Igor's: their launchd agents, folders and tokens, all invented), and fake launchctl, vm_stat,
// lsof, curl, bun and sleep that write down every call. launchctl's bootstrap "starts" Discord Host the way it starts:
// its token appears in its config folder and it answers /status on its port. Nothing here reaches a real Mac.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

export const EXISTING = [
  { name: "", title: "", port: 8790 },
  { name: "filipe", title: "Filipe", port: 8795 },
  { name: "igor", title: "Igor", port: 8797 },
];

export interface FakeMac {
  root: string;
  home: string;
  bin: string;
  /** Every fake command's call, one line each. */
  calls(): string[];
  /** The ports curl asked and the ports lsof looked at. */
  asked(): number[];
  looked(): number[];
  env(extra?: Record<string, string>): Record<string, string>;
  /** Path → sha256 of every file and folder in the home (what must be as it was after a failure). */
  tree(): Record<string, string>;
  loaded(): string[];
}

export interface FakeMacOptions {
  /** Free and inactive pages (16 KiB each). */
  freePages?: number;
  inactivePages?: number;
  /** Ports something already listens on. */
  listening?: number[];
  /** Where it fails: "bootstrap", "token", "answer", "mkdir:<part of a path>", "plist". */
  fail?: string;
}

export function fakeMac(o: FakeMacOptions = {}): FakeMac {
  const root = mkdtempSync(join(tmpdir(), "hub-fake-mac-"));
  const home = join(root, "Users", "test");
  const bin = join(root, "bin");
  const state = join(root, "state");
  for (const d of [home, bin, state, join(home, "Library", "LaunchAgents"), join(home, "work", "discord-host", "scripts")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, "work", "discord-host", "scripts", "start.ts"), "// Discord Host\n");
  for (const e of EXISTING) {
    const label = e.name ? `ink.fagner.discord-host-${e.name}` : "ink.fagner.discord-host";
    const conf = join(home, ".config", e.name ? `discord-host-${e.name}` : "discord-host");
    const data = join(home, "Library", "Application Support", e.title ? `Discord Host ${e.title}` : "Discord Host");
    const logs = join(home, "Library", "Logs", e.title ? `Discord Host ${e.title}` : "Discord Host");
    for (const d of [conf, data, logs]) mkdirSync(d, { recursive: true, mode: 0o700 });
    writeFileSync(join(conf, "token"), `existing-token-${e.port}\n`, { mode: 0o600 });
    writeFileSync(join(home, "Library", "LaunchAgents", `${label}.plist`), `<plist><dict><key>Label</key><string>${label}</string><key>DISCORD_HOST_PORT</key><string>${e.port}</string></dict></plist>\n`);
    writeFileSync(join(state, "loaded"), `${existsSync(join(state, "loaded")) ? readFileSync(join(state, "loaded"), "utf8") : ""}${label}\n`);
  }
  writeFileSync(join(state, "listening"), [...EXISTING.map((e) => e.port), ...(o.listening ?? [])].join("\n") + "\n");
  writeFileSync(join(state, "calls"), "");
  const sh = (name: string, body: string): void => {
    writeFileSync(join(bin, name), `#!/bin/bash\nSTATE='${state}'\nFAIL='${o.fail ?? ""}'\necho "${name} $*" >> "$STATE/calls"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  sh(
    "launchctl",
    String.raw`case "$1" in
  print) grep -qx "$(basename "$2")" "$STATE/loaded"; exit $?;;
  bootout) l="$(basename "$2")"; grep -vx "$l" "$STATE/loaded" > "$STATE/loaded.new"; mv "$STATE/loaded.new" "$STATE/loaded"; port="$(cat "$STATE/port-$l" 2>/dev/null)"; [ -n "$port" ] && { grep -vx "$port" "$STATE/listening" > "$STATE/l.new"; mv "$STATE/l.new" "$STATE/listening"; }; exit 0;;
  bootstrap)
    [ "$FAIL" = bootstrap ] && exit 5
    p="$3"; l="$(sed -n 's:.*<key>Label</key><string>\(.*\)</string>.*:\1:p' "$p")"
    echo "$l" >> "$STATE/loaded"
    conf="$(grep -A0 DISCORD_HOST_CONFIG "$p" | sed -n 's:.*<string>\(.*\)</string>.*:\1:p')"
    port="$(grep DISCORD_HOST_PORT "$p" | sed -n 's:.*<string>\(.*\)</string>.*:\1:p')"
    echo "$port" > "$STATE/port-$l"
    if [ "$FAIL" != token ]; then mkdir -p "$conf"; printf 'new-instance-token-0123456789abcdef0123\n' > "$conf/token"; fi
    [ "$FAIL" != answer ] && echo "$port" >> "$STATE/listening"
    exit 0;;
esac
exit 1`,
  );
  sh("vm_stat", `printf 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\\nPages free:                               ${o.freePages ?? 60000}.\\nPages active:                             400000.\\nPages inactive:                           ${o.inactivePages ?? 50000}.\\nPages speculative:                         1000.\\n'`);
  sh("lsof", String.raw`port="$(printf '%s\n' "$@" | sed -n 's/^-iTCP:\([0-9]*\)$/\1/p')"; echo "$port" >> "$STATE/looked"; grep -qx "$port" "$STATE/listening"`);
  sh(
    "curl",
    String.raw`url="${"$"}{@: -1}"; port="$(printf '%s' "$url" | sed -n 's#^http://127.0.0.1:\([0-9]*\)/.*#\1#p')"; echo "$port" >> "$STATE/asked"
hdr=""; prev=""; for a in "$@"; do [ "$prev" = -H ] && hdr="$a"; prev="$a"; done
case "$hdr" in @*) hdr="$(cat "${"$"}{hdr#@}")";; esac
grep -qx "$port" "$STATE/listening" || exit 7
[ "$hdr" = "authorization: Bearer new-instance-token-0123456789abcdef0123" ] || { echo '{"error":"Missing or wrong bearer token."}'; exit 0; }
echo '{"name":"discord-host","ready":false,"user":null,"page":"login","window":"hidden","captcha":false}'`,
  );
  sh("bun", `[ "$1" = -e ] && printf '%s' '${join(root, "Cellar", "bun", "1.3.14", "bin", "bun")}'`);
  mkdirSync(join(root, "Cellar", "bun", "1.3.14", "bin"), { recursive: true });
  writeFileSync(join(root, "Cellar", "bun", "1.3.14", "bin", "bun"), "#!/bin/sh\n");
  chmodSync(join(root, "Cellar", "bun", "1.3.14", "bin", "bun"), 0o755);
  sh("sleep", "exit 0");
  if (o.fail?.startsWith("mkdir:")) sh("mkdir", `for a in "$@"; do case "$a" in *"${o.fail.slice(6)}"*) exit 1;; esac; done; exec /bin/mkdir "$@"`);
  if (o.fail === "plist") chmodSync(join(home, "Library", "LaunchAgents"), 0o555);
  const lines = (f: string): string[] => (existsSync(join(state, f)) ? readFileSync(join(state, f), "utf8").split("\n").filter(Boolean) : []);
  const tree = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        const st = statSync(p);
        if (st.isDirectory()) {
          out[p.slice(home.length)] = `dir ${(st.mode & 0o777).toString(8)}`;
          walk(p);
        } else out[p.slice(home.length)] = createHash("sha256").update(readFileSync(p)).digest("hex") + ` ${(st.mode & 0o777).toString(8)}`;
      }
    };
    walk(home);
    return out;
  };
  return {
    root,
    home,
    bin,
    calls: () => lines("calls"),
    asked: () => lines("asked").map(Number),
    looked: () => lines("looked").map(Number),
    env: (extra = {}) => ({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...extra }),
    tree,
    loaded: () => lines("loaded"),
  };
}
