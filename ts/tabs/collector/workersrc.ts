// The Collector worker's code, for a bundle: scripts/build.ts replaces this module with worker.ts bundled on its own
// (a bundle or the single executable has no worker.ts beside it). From source it's null: host.ts starts worker.ts itself.
export const WORKER_SOURCE: string | null = null;
