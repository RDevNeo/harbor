// Collector's engine runs on a thread of its own (worker.ts, started by host.ts): its searches, its several-MB
// state.json, the view of 2,000 leads it builds on every change and the pictures it fetches no longer take turns with
// the window, Projects' chats and Persons' connections on Hub's main thread. What goes between the two:
//
// - routes: every `v1/collector/…` call (window, phones, `hub api`) goes to the worker as {method, path, query, body};
//   its Reply comes back as it is.
// - Persons: Collector asks Persons (on the main thread) things it needs at once (who is already there, the connections,
//   the send guard): a synchronous call that waits on a SharedArrayBuffer flag while the main thread answers on a
//   MessagePort (~0.1 ms); a send is an ordinary async call. Messages Persons sent come to the worker as events.
// - changed / log / notify: the TabEngineCtx's, from the worker.
import { receiveMessageOnPort } from "node:worker_threads";
import type { Reply } from "../../packages/net/src/http.ts";
import type { PersonsBridge, SentEvent } from "./persons-bridge.ts";

/** The Persons calls Collector makes at once (answered on the sync port). */
export const SYNC_METHODS = ["up", "creatorKeys", "places", "channels", "refused", "guard", "add", "discordKnown", "instagramSession"] as const;
export type SyncMethod = (typeof SYNC_METHODS)[number];

export interface Init {
  t: "init";
  dir: string;
  offline: boolean;
  /** HUB_COLLECTOR_SEND=fake: the worker's own fake Persons (nothing goes out), no calls to the main thread. */
  fake: boolean;
  port: MessagePort;
  flag: SharedArrayBuffer;
}

/** A call as the worker gets it (what collectorRoute reads of a Call). */
export interface RouteCall {
  method: string;
  path: string[];
  query: [string, string][];
  body: unknown;
}

export type ToWorker =
  | Init
  | { t: "route"; id: number; call: RouteCall }
  | { t: "sent"; e: SentEvent }
  | { t: "answer"; id: number; ok: boolean; value?: unknown; error?: string }
  | { t: "stop"; id: number };

export type FromWorker =
  | { t: "ready" }
  | { t: "failed"; error: string }
  | { t: "routed"; id: number; reply: Reply }
  | { t: "changed" }
  | { t: "log"; line: string }
  | { t: "notify"; key: string; title: string; body: string }
  | { t: "send"; id: number; input: unknown }
  | { t: "stopped"; id: number };

export interface SyncAsk {
  seq: number;
  method: SyncMethod;
  args: unknown[];
}
export interface SyncAnswer {
  seq: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

/** How long the worker waits for the main thread's answer to a synchronous Persons call. */
export const SYNC_WAIT_MS = 15_000;

/** The worker's side of a synchronous call: posts it, sleeps on the flag until the answer is on the port. */
export function syncCaller(port: MessagePort, flag: SharedArrayBuffer, waitMs = SYNC_WAIT_MS): (method: SyncMethod, args: unknown[]) => unknown {
  const f = new Int32Array(flag);
  let seq = 0;
  return (method, args) => {
    const n = ++seq;
    Atomics.store(f, 0, 0);
    port.postMessage({ seq: n, method, args } satisfies SyncAsk);
    const until = Date.now() + waitMs;
    for (;;) {
      const got = receiveMessageOnPort(port as never) as { message: SyncAnswer } | undefined;
      if (got) {
        const a = got.message;
        // (an answer to a call that timed out earlier: dropped)
        if (a.seq !== n) continue;
        if (a.ok) return a.value;
        throw new Error(a.error ?? "Persons failed");
      }
      const left = until - Date.now();
      if (left <= 0) throw new Error(`Persons didn't answer ${method} in ${waitMs / 1000} s`);
      Atomics.wait(f, 0, 0, Math.min(left, 50));
      Atomics.store(f, 0, 0);
    }
  };
}

/** The main thread's side: answers the worker's synchronous calls from the real bridge. Returns the unsubscribe. */
export function syncAnswerer(port: MessagePort, flag: SharedArrayBuffer, bridge: () => PersonsBridge): () => void {
  const f = new Int32Array(flag);
  port.onmessage = (e: { data: unknown }) => {
    const { seq, method, args } = e.data as SyncAsk;
    let a: SyncAnswer;
    try {
      const b = bridge() as unknown as Record<string, ((...x: unknown[]) => unknown) | undefined>;
      const fn = (SYNC_METHODS as readonly string[]).includes(method) ? b[method] : undefined;
      // (an optional one Persons doesn't have: what Collector reads as "none")
      a = { seq, ok: true, value: fn ? fn.apply(b, args) : method === "refused" || method === "instagramSession" ? null : undefined };
    } catch (err) {
      a = { seq, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    port.postMessage(a);
    Atomics.store(f, 0, 1);
    Atomics.notify(f, 0);
  };
  return () => {
    port.onmessage = null;
    port.close();
  };
}
