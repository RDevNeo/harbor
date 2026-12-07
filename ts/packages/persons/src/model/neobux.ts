// Neobux: the user's own Robux store, a section of its own. It used to write through Creators' logins (shared with
// `also`, as Personal shares the Stores ones); Creators is gone since data version 9, and an older connections.json's
// Creators logins are Neobux's own now (store.ts loadConnections). A login of its own of a kind takes that kind over:
// another one of that kind shared with Neobux stops serving it. Pure, so it is unit tested.
import { KINDS, type ConnMeta } from './accounts.ts'

/** The connections with Neobux in place (run at start and after a connection is added or removed); the same array when
 *  nothing changes. */
export function neobuxShares<T extends ConnMeta>(metas: T[]): T[] {
  let out = metas
  const set = (m: T, on: boolean): T => {
    const rest = (m.also ?? []).filter((s) => s !== 'neobux')
    const also = on ? [...rest, 'neobux' as const] : rest
    const next = { ...m } as T
    if (also.length) next.also = also
    else delete next.also
    return next
  }
  for (const kind of KINDS) {
    const of = out.filter((m) => m.kind === kind)
    // its own login of that kind: no other one serves Neobux
    if (of.some((m) => m.section === 'neobux')) out = out.map((m) => (m.kind === kind && m.section !== 'neobux' && m.also?.includes('neobux') ? set(m, false) : m))
  }
  return out.every((m, i) => m === metas[i]) ? metas : out
}
