// A picture's cache name (engine) and id (the phone's GET v1/collector/avatar?id=).
import { createHash } from "node:crypto";

/** Each URL's key, kept (the lists ask for ~8,000 of them on every change). */
const keys = new Map<string, string>();

export const avatarKey = (url: string): string => {
  let k = keys.get(url);
  if (k === undefined) {
    k = createHash("sha1").update(url).digest("hex").slice(0, 20);
    if (keys.size >= 50_000) keys.clear();
    keys.set(url, k);
  }
  return k;
};
