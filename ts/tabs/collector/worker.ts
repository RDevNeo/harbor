// Collector's engine on its own thread (thread.ts says why and how; host.ts starts it). Nothing here may need the
// window, Slint or a native addon: this file is bundled on its own (scripts/build.ts) and runs in a Worker.
import { Collector, collectorRoute, startCollector, stopCollector } from "./engine.ts";
import { fakePersons, type PersonsBridge, type SendInput, type SendOutcome, type SentEvent } from "./persons-bridge.ts";
import { syncCaller, type FromWorker, type Init, type ToWorker } from "./thread.ts";

declare const self: Worker;

const post = (m: FromWorker): void => self.postMessage(m);
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// A promise nobody waited for, or a throw in a callback, would end the thread (and the run with it): said, and it goes on.
process.on("unhandledRejection", (e) => post({ t: "log", line: `collector: unhandled: ${errText(e)}` }));
process.on("uncaughtException", (e) => post({ t: "log", line: `collector: uncaught: ${errText(e)}` }));

let collector: Collector | null = null;
const sentTo = new Set<(e: SentEvent) => void>();
const sends = new Map<number, (o: SendOutcome) => void>();
let sendSeq = 0;

/** Persons on the main thread, as Collector sees it. */
function remotePersons(init: Init): PersonsBridge {
  // (arguments left out go as undefined: each method's defaults apply on the main thread)
  const call = syncCaller(init.port, init.flag);
  return {
    up: () => call("up", []) as boolean,
    creatorKeys: (places) => call("creatorKeys", [places]) as string[],
    places: () => call("places", []) as ReturnType<PersonsBridge["places"]>,
    channels: (section, place) => call("channels", [section, place]) as ReturnType<PersonsBridge["channels"]>,
    refused: (channel, section) => call("refused", [channel, section]) as ReturnType<NonNullable<PersonsBridge["refused"]>>,
    guard: (channel, to, now) => call("guard", [channel, to, now]) as ReturnType<PersonsBridge["guard"]>,
    add: (rec, place, via) => call("add", [rec, place, via]) as SendOutcome,
    discordKnown: (id) => call("discordKnown", [id]) as string,
    instagramSession: () => call("instagramSession", []) as ReturnType<NonNullable<PersonsBridge["instagramSession"]>>,
    send: (input: SendInput) =>
      new Promise<SendOutcome>((resolve) => {
        const id = ++sendSeq;
        sends.set(id, resolve);
        post({ t: "send", id, input });
      }),
    onSent: (cb) => {
      sentTo.add(cb);
      return () => sentTo.delete(cb);
    },
  };
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.t) {
    case "init": {
      try {
        collector = new Collector(m.dir, {
          offline: m.offline,
          changed: () => post({ t: "changed" }),
          log: (line) => post({ t: "log", line }),
          notify: (key, title, body) => post({ t: "notify", key, title, body }),
          persons: m.fake ? fakePersons() : remotePersons(m),
        });
        startCollector(collector, m.offline);
        post({ t: "ready" });
      } catch (e) {
        post({ t: "failed", error: errText(e) });
      }
      return;
    }
    case "route": {
      const c = collector;
      if (!c) {
        post({ t: "routed", id: m.id, reply: { status: 503, body: { error: "Collector is starting" } } });
        return;
      }
      collectorRoute(c, { ...m.call, token: "", device: "", global: false }).then(
        (reply) => post({ t: "routed", id: m.id, reply: reply ?? { status: 404, body: { error: "No such Collector route" } } }),
        (e: unknown) => post({ t: "routed", id: m.id, reply: { status: 500, body: { error: errText(e) } } }),
      );
      return;
    }
    case "sent":
      for (const f of [...sentTo]) f(m.e);
      return;
    case "answer": {
      const done = sends.get(m.id);
      sends.delete(m.id);
      done?.(m.ok ? (m.value as SendOutcome) : { ok: false, error: m.error ?? "Persons failed" });
      return;
    }
    case "stop": {
      const c = collector;
      void (c ? stopCollector(c) : Promise.resolve()).finally(() => post({ t: "stopped", id: m.id }));
      return;
    }
  }
};
