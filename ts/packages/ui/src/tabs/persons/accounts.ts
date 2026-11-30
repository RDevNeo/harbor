// What a place's account picker offers (a Persons section's + menu now; the phone's PersonsAccounts.java keeps the same
// rules). Choosing only changes what the place uses: it never signs in or out. Pure, so it is unit tested.

/** An account as the engine lists it (GET v1/persons/accounts). */
export interface AccountJson {
  id: string;
  kind: string;
  label: string;
  ready: boolean;
  note: string;
  used: boolean;
  default: boolean;
  sections: string[];
  runtimes: string[];
  canSignIn: boolean;
}

export type AccountAct =
  | { act: "use"; account: string; instead?: string; runtime?: string }
  | { act: "unuse" | "default" | "sign-in"; account: string };

export interface AccountEntry {
  label: string;
  sub: string;
  do: AccountAct;
}

/** How an account is, in a word or the engine's. */
export const accountState = (a: AccountJson): string => (a.ready ? "Connected" : a.note || "Not connected");

/** The accounts of a kind a place can start to use. One with two sign-ins is offered once for each. */
export function accountsToAdd(list: readonly AccountJson[]): AccountEntry[] {
  return list
    .filter((a) => !a.used)
    .flatMap((a) => (a.runtimes.length < 2 ? [{ a, n: 0 }] : a.runtimes.map((_, n) => ({ a, n: n + 1 }))))
    .map(({ a, n }) => ({ label: n ? `${a.label} (sign-in ${n})` : a.label, sub: accountState(a), do: { act: "use" as const, account: a.id, ...(n ? { runtime: a.runtimes[n - 1]! } : {}) } }));
}

/** What can be done with an account the place uses. `place`: its name. */
export function accountActions(list: readonly AccountJson[], id: string, place: string): AccountEntry[] {
  const me = list.find((a) => a.id === id);
  if (!me?.used) return [];
  return [
    ...(me.canSignIn ? [{ label: "Show the sign-in code", sub: "Scan it with Discord on your phone", do: { act: "sign-in" as const, account: id } }] : []),
    ...accountsToAdd(list).map((e) => ({ ...e, label: `Change to ${e.label}`, do: { ...e.do, instead: id } as AccountAct })),
    ...(!me.default && list.filter((a) => a.used).length > 1 ? [{ label: "Use by default", sub: "", do: { act: "default" as const, account: id } }] : []),
    { label: `Remove from ${place}`, sub: "It stays signed in", do: { act: "unuse" as const, account: id } },
  ];
}
