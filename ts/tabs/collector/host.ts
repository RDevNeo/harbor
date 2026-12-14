// Collector tab, Hub's side: its engine runs on a thread of its own (worker.ts; thread.ts says why), and this is the
// TabEngine hub.ts knows: it starts the worker, hands it every `v1/collector/…` call, answers its Persons calls from the
// Persons tab, and passes on its changes, log lines and notifications. Pictures for the phone (GET avatar) are answered
// here: they're files and sharp, both off the main thread already.
//
// A worker that can't start runs the engine here, as before (logged); one that dies is started again (its state is on
// disk; what it hadn't saved yet, at most SAVE_GAP_MS of a run, is lost), and after MAX_RESPAWNS in a row here too.
// HUB_COLLECTOR_THREAD=0 keeps it on the main thread.
import { join } from "node:path";
import { err, type Reply } from "../../packages/net/src/http.ts";
import type { Call } from "../../packages/net/src/api.ts";
import type { TabEngine, TabEngineCtx } from "../api.ts";
import { personsService } from "../persons/engine.ts";
import { Collector, collectorRoute, startCollector, stopCollector } from "./engine.ts";
import { fakePersons, livePersons, type PersonsBridge } from "./persons-bridge.ts";
import { avatarReply } from "./sized.ts";
import { syncAnswerer, type FromWorker, type RouteCall, type ToWorker } from "./thread.ts";
import { WORKER_SOURCE } from "./workersrc.ts";

/** How long a worker may take to load state.json and say it's ready. */
const START_MS = 60_000;
/** Stop: how long the worker gets to end a run and write what it hasn't. */
const STOP_MS = 15_000;
const RESPAWN_MS = 3_000;
const MAX_RESPAWNS = 5;
/** Changes are passed on at most this often (a run changes something every second; each wakes every phone). */
const CHANGED_MS = 250;

export interface CollectorHostDeps {
  dir: string;
  offline: boolean;
  /** Persons as Collector uses it (answered here, on the main thread); "fake": the worker's own (nothing goes out). */
  persons: PersonsBridge | "fake";
  changed(): void;
  log(line: string): void;
  notify?(key: string, title: string, body: string): void;
  /** false: the engine on this thread (HUB_COLLECTOR_THREAD=0, or a worker that couldn't start). */
  thread?: boolean;
  /** The worker's code (a bundle's, workersrc.ts); null: worker.ts beside this file. */
  source?: string | null;
}

/** Collector's engine, wherever it runs. */
export interface CollectorHost {
  route(call: RouteCall): Promise<Reply>;
  stop(): Promise<void>;
  /** "thread" while the engine runs on its worker, "here" on this thread, "" not up (starting, or gone). */
  where(): "thread" | "here" | "";
  /** Settles once the engine took its first call (ready, or running here after a failed start). */
  ready: Promise<void>;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function workerUrl(source: string | null): string {
  return source ? URL.createObjectURL(new Blob([source], { type: "application/javascript" })) : new URL("./worker.ts", import.meta.url).href;
}

export function startCollectorHost(d: CollectorHostDeps): CollectorHost {
  const persons = (): PersonsBridge => (d.persons === "fake" ? fakeHere : d.persons);
  const fakeHere = fakePersons();
  // changes, coalesced
  let changeTimer: ReturnType<typeof setTimeout> | null = null;
  const changed = (): void => {
    if (changeTimer) return;
    changeTimer = setTimeout(() => {
      changeTimer = null;
      d.changed();
    }, CHANGED_MS);
    (changeTimer as { unref?: () => void }).unref?.();
  };

  let here: Collector | null = null;
  let worker: Worker | null = null;
  let up = false;
  let stopping = false;
  let respawns = 0;
  let seq = 0;
  const pending = new Map<number, (r: Reply) => void>();
  const stops = new Map<number, () => void>();
  let closeSync: (() => void) | null = null;
  let markReady: () => void = () => {};
  const ready = new Promise<void>((res) => (markReady = res));
  // the calls that came before the engine was up anywhere
  const waiting: (() => void)[] = [];
  const release = (): void => {
    markReady();
    for (const f of waiting.splice(0)) f();
  };

  const runHere = (why: string): void => {
    if (here || stopping) return;
    d.log(`collector: the engine runs on Hub's main thread (${why})`);
    try {
      here = new Collector(d.dir, { offline: d.offline, changed: () => d.changed(), log: d.log, ...(d.notify ? { notify: d.notify } : {}), persons: persons() });
      startCollector(here, d.offline);
    } catch (e) {
      d.log(`collector: couldn't start: ${errText(e)}`);
    }
    release();
  };

  const post = (m: ToWorker): void => {
    if (worker) worker.postMessage(m);
  };

  const drop = (status: number, why: string): void => {
    for (const [, f] of pending) f(err(status, why));
    pending.clear();
    for (const [, f] of stops) f();
    stops.clear();
  };

  const spawn = (): void => {
    let w: Worker;
    try {
      w = new Worker(workerUrl(d.source ?? null));
    } catch (e) {
      runHere(`no worker: ${errText(e)}`);
      return;
    }
    worker = w;
    up = false;
    const { port1, port2 } = new MessageChannel();
    const flag = new SharedArrayBuffer(4);
    closeSync?.();
    closeSync = syncAnswerer(port1, flag, persons);
    const startTimer = setTimeout(() => {
      if (!up && worker === w) gone(`not ready in ${START_MS / 1000} s`);
    }, START_MS);
    (startTimer as { unref?: () => void }).unref?.();
    const gone = (why: string): void => {
      if (worker !== w) return;
      worker = null;
      up = false;
      clearTimeout(startTimer);
      try {
        w.terminate();
      } catch {
        // already gone
      }
      drop(503, "Collector restarted; try again");
      if (stopping) return;
      d.log(`collector: its thread ended (${why})`);
      if (++respawns > MAX_RESPAWNS) {
        runHere(`its thread ended ${MAX_RESPAWNS} times`);
        return;
      }
      const t = setTimeout(spawn, RESPAWN_MS);
      (t as { unref?: () => void }).unref?.();
    };
    w.onerror = (e) => gone(e.message || "an error");
    w.addEventListener("close", () => gone("closed"));
    w.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      switch (m.t) {
        case "ready":
          up = true;
          clearTimeout(startTimer);
          d.log("collector: the engine runs on its own thread");
          release();
          return;
        case "failed":
          // its state couldn't be loaded there: the same would fail here, but say it and try as before
          worker = null;
          clearTimeout(startTimer);
          w.terminate();
          runHere(`its thread failed: ${m.error}`);
          return;
        case "routed": {
          const f = pending.get(m.id);
          pending.delete(m.id);
          f?.(m.reply);
          return;
        }
        case "changed":
          changed();
          return;
        case "log":
          d.log(m.line);
          return;
        case "notify":
          d.notify?.(m.key, m.title, m.body);
          return;
        case "send":
          persons()
            .send(m.input as never)
            .then(
              (value) => post({ t: "answer", id: m.id, ok: true, value }),
              (e: unknown) => post({ t: "answer", id: m.id, ok: false, error: errText(e) }),
            );
          return;
        case "stopped": {
          const f = stops.get(m.id);
          stops.delete(m.id);
          f?.();
          return;
        }
      }
    };
    w.postMessage({ t: "init", dir: d.dir, offline: d.offline, fake: d.persons === "fake", port: port2, flag } satisfies ToWorker, [port2]);
  };

  // Messages Persons sent: to the worker's engine (Collector moves those leads to Sent).
  const offSent = d.persons === "fake" ? null : (d.persons.onSent?.((e) => post({ t: "sent", e })) ?? null);

  if (d.thread === false) runHere("HUB_COLLECTOR_THREAD=0");
  else spawn();

  const route = async (call: RouteCall): Promise<Reply> => {
    if (!here && !up) await new Promise<void>((res) => waiting.push(res));
    if (here) return (await collectorRoute(here, { ...call, token: "", device: "", global: false })) ?? err(404, "No such Collector route");
    if (!worker || !up) return err(503, "Collector is starting");
    const id = ++seq;
    return new Promise<Reply>((res) => {
      pending.set(id, res);
      post({ t: "route", id, call });
    });
  };

  return {
    ready,
    where: () => (here ? "here" : up ? "thread" : ""),
    route,
    stop: async () => {
      stopping = true;
      offSent?.();
      if (changeTimer) clearTimeout(changeTimer);
      if (here) {
        await stopCollector(here);
        return;
      }
      const w = worker;
      if (w && up) {
        const id = ++seq;
        await Promise.race([new Promise<void>((res) => (stops.set(id, res), post({ t: "stop", id }))), Bun.sleep(STOP_MS)]);
      }
      worker = null;
      up = false;
      drop(503, "Hub is closing");
      closeSync?.();
      closeSync = null;
      w?.terminate();
      // (calls still waiting for a start that won't come)
      release();
    },
  };
}

let host: CollectorHost | null = null;
/** Where the engine keeps its data (GET avatar reads its pictures). */
let dataDir = "";

export const collectorEngine: TabEngine = {
  id: "collector",
  start(ctx: TabEngineCtx) {
    const offline = ctx.env.HARBOR_OFFLINE === "1" || ctx.env.HUB_COLLECTOR_OFFLINE === "1";
    dataDir = ctx.env.HUB_COLLECTOR_DIR || ctx.dir;
    host = startCollectorHost({
      dir: dataDir,
      offline,
      persons: ctx.env.HUB_COLLECTOR_SEND === "fake" ? "fake" : livePersons(personsService),
      changed: () => ctx.changed(),
      log: (l) => ctx.log(l),
      notify: (key, title, body) => ctx.notify?.(key, title, body),
      thread: ctx.env.HUB_COLLECTOR_THREAD !== "0",
      source: WORKER_SOURCE,
    });
  },
  async route(call: Call): Promise<Reply | null> {
    if (call.path[0] !== "v1" || call.path[1] !== "collector") return null;
    if (!host) return err(503, "Collector is starting");
    // pictures: files and sharp, answered here (the phone asks for dozens at once)
    if (call.method === "GET" && call.path.length === 3 && call.path[2] === "avatar") {
      const q = (k: string): string => call.query.find(([key]) => key === k)?.[1] ?? "";
      return avatarReply(join(dataDir, "avatars"), join(dataDir, "avatars-sized"), q("id"), q("max"));
    }
    return host.route({ method: call.method, path: call.path, query: call.query, body: call.body });
  },
  async stop() {
    await host?.stop();
    host = null;
  },
};
