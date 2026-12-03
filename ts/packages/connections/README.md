# Connections

Hub's accounts (Discord, Gmail, WhatsApp, Instagram, TikTok), kept apart from where each is used, for every tab and app. Import
it as `@harbor/connections`.

## The registry (`src/registry.ts`)

`<hub data>/connections/registry.json` (0600, `version: 1`) holds four kinds of records. Each has a `rev`, and the
document has one too.

| Record | What it says |
| --- | --- |
| `accounts` | `id` (opaque, random, stable), `kind`, `label` (the user's, editable), `identity` (`value` pinned, `username` how it reads; null until verified), `owner` (`me`, `person` + name, or `unknown`), `removed` |
| `runtimes` | one sign-in, or the service holding it: `id`, `account`, `type` (`discord-host`, `local`, `none`), `host` (the PC, "" = this one), `instance` (`{port}`), `secret` (**where** it's kept, never the secret), `aliases` |
| `uses` | `place` (`{type, id}`), `account`, `runtime`, `default` |
| `ai` | always empty now: kept so an older Hub reads the file (grants are gone: see "AI") |

A place is `persons` (id: the section), `store`, `project` (their own ids), `collector` or `coach` (id `main`). A store's
own accounts of a kind win over the Stores section's.

### Rules

1. **Ids.** Never build an id from a label, address, port or section. A runtime's id is the old connection id: it names
   the cache, the session files and the read marks, so it never changes. `aliases` are the ids merged into it:
   `runtime(id)` takes either. Store account ids and these ids as they are, and read nothing into them.
2. **Identity.** Only what the provider itself said: a Discord user id, a Gmail address, a WhatsApp number. The first one
   is pinned. After that, `sawIdentity` returns false for anyone else, and the account must not be used.
   A Discord user id or WhatsApp number that's already here is the same account, with its sign-ins kept apart. A Gmail
   address isn't enough: `sameAddress(id)` is a suggestion for the user.
3. **Owner.** `unknown` counts as someone else's. `isMine` is true only for `me`.
4. **Resolve, never guess.** `resolve(place, kind, account?)` returns exactly that account, or the place's default (or its
   only one), or throws a `ConnectionError` to show. It never returns another account. Don't search for "a connected one".
   A chat keeps its own account when a default changes.
5. **AI uses every account.** There are no grants or switches (see "AI" below); a use is only where Persons, stores and
   Collector work.
6. **Three operations.** `removeUse` takes an account off one place; `removeAccount` takes it off Hub's list
   (`restoreAccount` brings back the same one, unused). Neither signs out, revokes, or deletes a session, cache or history.
   Signing out is the provider's own step (Persons: `signOut(connection)`, then `dropRuntime`; or Settings › Connections'
   Remove: `signOutKeepChats` on each sign-in here, then `removeAccount`, the runtime and its chats kept). Gmail's revokes
   Hub's access at Google, which also ends the AI's Gmail of that address when it shares the Google client.
7. **One owner per session.** Never run one session's files twice, even for one WhatsApp number (two sign-ins are two
   linked devices). Every place shares the account's one client. `HostClient.hold()` is the Discord lock.
8. **One writer.** Only the running Hub writes: it holds the one `Registry` (Persons' `service.registry`); other processes
   use `readRegistry()`. Go through its methods (`update` for anything else). Each change is checked, written in one step,
   then told to `onChange({rev, accounts})`; Persons opens and
   stops its connections from that, whoever made the change. A damaged file throws: never replace it.
9. **No secrets**, and no port in `REFUSED_PORTS`.

### API

- Read: `accounts(kind?)`, `account(id)`, `byIdentity`, `runtimes(account?)`, `runtime(id)`, `accountOf(connection)`,
  `usesOf(account)`, `usesIn(place, kind?)`, `resolve`, `sameAddress`, `data`, `rev`.
- Change: `addUse(place, account, {runtime?, instead?})`, `removeUse`, `setDefault`, `addRuntime`,
  `sawIdentity`, `setLabel`, `removeAccount`, `restoreAccount`, `dropRuntime`, `update(fn)`.
- `addUse` needs `runtime` when the account has more than one sign-in. `instead` swaps one account for another in that
  place, along with its default.

## Settings › Connections (`src/center.ts`, the hub's `connections.ts`)

The rules for the PC's page, the phone's section and `/v1/connections` (PROTOCOL.md "Connections"), in one place:

- **What a place may use** (`whyNot`): a store chooses among the Stores section's accounts and Collector among any
  section's, because both send through Persons, which runs only the sections' connections. So a choice there never
  starts or stops a sign-in. Taking an account off the Stores section, or off its last section, is refused while a store
  or Collector still uses it (`useRemovalBlocker`): no use is taken off as a side effect.
- **Removing** (`removalPlan`, `Center.remove`): every use and what stays (`KEEPS`) is said, with a sum of them; only
  that same sum removes it, so a list that changed is shown again. It's `removeAccount`: nothing is signed out.
- **The PC's page** shows `cards`: one per login (`loginKey`: kind + verified identity), the login as the provider says
  it, why not and its `action` only when not ready. A card's Remove (`cardRemoval`, `Center.removeCard`) asks one
  question saying what happens, signs out its sign-ins on this PC (never Discord's), then removes every account of it;
  the same `expect` sum is checked again.
- **Signed out** (`status().signedOut`: Discord at its sign-in page, a sign-in here that says so; not one connecting or
  away): a Discord, Gmail or WhatsApp has no card (`HIDE_SIGNED_OUT`), on the PC and the phone. It isn't removed, and
  Add signs the same account in again: Discord's Add opens your own signed-out one's sign-in (no new instance); Persons
  hands an added Gmail or WhatsApp that is an account Hub has, signed out, to that account's own sign-in (`handOver`:
  both stopped, the session moved, the old one kept beside it, the added runtime dropped, the account restored).
- **The phone's section** (`phoneScreen`, `phoneDo`) is the same cards: a head per kind with Add, a row per login with
  its status and one action only when not ready, and Remove with the card's one question (`cardRemoval` `detail` under
  "Remove <login>?") and the same `expect` sum, checked again. What a phone can't do says where: Discord's Add and Sign in
  and Gmail's Add are done on the PC. WhatsApp's Add shows its code on the phone (another phone scans it).
- **The AI's own sign-ins** (its Gmail addresses, its WhatsApp link: what Settings › Integrations had) are logins on the
  same page (`CenterFacts.ai`, the hub's `AiSignIns`): an address or number Persons has too joins that card (`card.ai`;
  a Persons account of it that's signed out goes with it), one only the AI has is a card of its own (no account ids).
  Remove signs out Persons' sign-ins, takes the accounts off, then signs the AI out of it (Google's revoke, or the AI's
  own unlink); the two WhatsApp sessions of one number are never merged or run twice. While the AI has no WhatsApp, a
  WhatsApp card offers **Link for the AI** (its own linked device; its code under the WhatsApp heading, PC and phone).
- **Apps** (the AI's other apps and this PC's MCP servers: `ui/src/logic/apps-cards.ts`) are cards under the kinds, on
  the PC and the phone: logo, who's signed in, Sign in / Sign out, a server's Turn on / Turn off.
- **Projects and the Coach** are places like the others, and nothing reads them for a chat.
- Persons' composer keeps to a store's own accounts (`model/accounts.ts` `storeChats`), and Collector to its own
  (`persons-bridge.ts` `collectorAllows`), each refusing any other.

## Discord (`src/host.ts`, `channel.ts`, `relay.ts`)

Discord runs only on Discord Host, on the MacBook. Hub holds no Discord login and never calls Discord's API or gateway.

- **Setup.** `<hub data>/connections/discord-hosts.json` (0600, no secrets) lists the instances. It isn't in the repo,
  and Hub looks for no others. Hub adds to it only through Settings › Connections' Add (below). `user` must match **both** the id and the username. Each entry is matched to its account
  by user id when Hub starts:

  ```json
  {"version": 1, "machine": "<name in hub-machines' machines.json>", "hosts": [
    {"port": 9001, "tokenFile": ".config/<folder>/token", "name": "Ana",
     "user": {"id": "100000000000000001", "username": "ana"}, "owner": {"who": "me"}}]}
  ```

- **A new instance** (Settings › Connections › Discord › Add, `persons` `addDiscord`): the one fixed script in
  `src/macsetup.ts`, over the same SSH as the relay (`/bin/bash -s -- create <name>`, the script on stdin; the name is 2
  to 20 lowercase letters and digits, checked here and there; Add gives none, and Hub takes the next free `discord2`,
  `discord3`… not in the file or among its Discord accounts, trying the next, 5 at most, when the script answers `taken`:
  a label or folder already on the Mac). It follows the instances already there: launchd label
  `ink.fagner.discord-host-<name>`, data "Discord Host <Name>", token folder `~/.config/discord-host-<name>` (700, the
  token 600, made by Discord Host itself), its own log folder, `DISCORD_HOST_QUIET=1`, and the first free port from 8800
  (one no agent file names and nothing listens on). It refuses a label, folder or port in use and the names of the
  instances already there, starts nothing with less than 1.5 GB free and inactive memory (an instance takes about
  0.7 GB), asks `GET /status` of its own new port only (8790, 8795 and 8797 are never tried), and on any failure removes
  what it made and only that. It leaves a marker in its data folder: `remove <name>` takes off only an instance that has
  it. The new instance goes into the file as `pending` (`{port, tokenFile, made, owner: me}`: an older Hub reads `hosts`
  only) and into the registry as your account with no identity. Its sign-in (`HostSignIn`: `/status`, the picture,
  `/show`, `/hide`; the relay refuses every tool on a pending instance) pins whoever signs in from `/status` (id and
  username), first in the registry, then in the file (`pinPending`: it becomes a host with `user`), unless that account
  is in the registry or the file already: then it's refused, and "Remove it from the MacBook" takes the new instance
  off the MacBook, the file and Hub.
- **Sign-in picture** (`src/qrcrop.ts`): Discord Host's screenshot is the whole page; Hub finds the QR code by its three
  finder patterns and sends it alone, 360 px on a 40 px white border (the whole page when there's none). Kept in memory
  only, never logged.
- **Transport.** One SSH session per PC (hub-machines' user, addresses and key; only known host keys; no forwards, so
  nothing listens). It runs the relay, whose source is constant. Requests are JSON lines on stdin. For each call the relay
  reads the token there, checks who's signed in, and calls 127.0.0.1. It removes the token from anything it returns. It
  refuses unlisted tools, local paths, calls with no channel id, and everything while a captcha shows.
- **Files** go through the same session into a private folder on that PC, removed after their one call, on any error,
  when the session ends, or by the next relay if one was killed.
- **`DiscordHosts.client(account)`** gives that account's one `HostClient`: `status`, `read`, `write`, `can(tool)`. Writes
  go one at a time and are never retried. A message to one person says who (`to`; always, on someone else's account): right
  before it, the relay checks that the channel is the direct chat with them, then who's signed in. `hostFailure(e).unsure` means it may have been done: say so, don't resend.
- **Someone else's account** (`owner` isn't `me`) is limited to `SHARED`, because another program uses the same page.
  No opening DMs, no marking read, no editing or deleting, no sign-in picture.
- **Pacing** (`src/pace.ts`): one log per real account (kind + pinned identity) in `<connections>/pace/`, shared by
  everything. A place is saved before the call. If the log can't be read or written, nothing is sent.

## Adding accounts (Settings › Connections)

Each kind's heading has **Add**. Gmail and WhatsApp use Persons' own sign-in (`addAccount`: Google's page in the
browser, WhatsApp's code to scan; Instagram: the sign-in imported from the browser, below), with no section: a local sign-in that no Persons
section uses runs as a **spare** (it signs in, its identity is pinned, the AI may use it; nothing of its chats is shown,
and it stops before a section's own connection of it starts, so one session never runs twice). A WhatsApp number or
Instagram account Hub has already is refused: WhatsApp's new link alone is unlinked, Instagram's session is just
forgotten (no sign-out: it's the same session), and the new account goes. A Gmail address twice is one card. Discord:
see "A new instance" above. Which section uses a new account is still chosen in that section's own menu.

**TikTok** (one per PC): Add imports the sign-in from the user's own browser (Helium first, else Chrome, Chromium or
Brave: the first one signed in to tiktok.com), into the TikTok browser profile Hub shares with the agents' TikTok tool
(`~/.local/share/tiktok-mcp`). No password is ever typed anywhere. The card is `@username` (pinned by TikTok's user id),
and its action is **Import again** (also on the phone, where Add and Import again run on the PC). A second Add is
refused. Remove and Sign out only make Hub forget it: the browser and the agents' tool stay signed in, because the
session is theirs too. A card signed out by TikTok (or held up by a captcha) says so in amber: sign in to TikTok in
Helium, then Import again.

**Instagram**: Add imports the sign-in from the user's own browser the same way (Helium first, else Chrome, Chromium
or Brave: the first one signed in to instagram.com; `@harbor/os` browserCookies copies the cookie database to a private
temporary folder and decrypts it with the keyring's key, Linux only), kept as the connection's session (0600). No
password is typed. The card is `@username` (pinned by Instagram's user id; another account in that browser is refused:
add it as its own account), its action is **Import again**. A section's Instagram talks through Instagram's app API
(`persons/src/conn/instagram.ts`) and only answers conversations the account already wrote in. Remove and Sign out only
make Hub forget the session (the browser stays signed in). A checkpoint/challenge or Instagram signing the session out
shows in amber: do it on instagram.com in Helium, then Import again. Collector uses this sign-in when it has no pasted
session of its own.

**Rollback.** A registry with a `tiktok` account is read as damaged by a Hub from before TikTok (an unknown kind). To
go back to one, Remove the TikTok card first.

## AI

Hub's AI may use every account in the registry, always: no grant, switch or place decides it (the user's choice).

- **Discord** (`persons/src/agent/index.ts`, `hub app discord` in `mcp/src/discord.ts`, over `POST
  v1/persons/agent/discord`): every Discord account through its one `HostClient` (Persons' own, so one pace log). The
  default is the one account whose owner is `me`; another only when a call names it (`account`: username or user id).
  One that isn't signed in is said, never replaced; every answer says which account it used. Someone else's account
  keeps to `SHARED`, and a send there must name its one person (`toUserId`), checked by the relay against the DM list.
  Sends' files come from the chat's own folder or the temporary folder only. No sign-in, sign-out, `/show`, screenshot
  or captcha tool exists.
- **Gmail**: the `gmail` app keeps its own sign-ins (cards in Settings › Connections), and reaches Persons' connected Gmail logins over `v1/persons/agent/gmail`:
  Persons' connection gives a fresh access token, renewed with its own client (`agentToken`); the refresh token never
  leaves it.
- **WhatsApp**: the AI's WhatsApp app keeps its own linked device (a card in Settings › Connections, Link for the AI).
  Persons' WhatsApp isn't bridged: never run one session twice.
- Guests' and limited chats get no apps (`claudeServers(…, false)`), and the hub refuses `v1/persons/agent/*` for a chat
  that's a guest's, limited or another PC's.

## Going live, migration and rollback

**The danger.** The version before this one signs in to Discord directly, using whatever Discord connections
`connections.json` lists. If a new version doesn't start, a separate watchdog puts the old one back. That can happen
before any of the new code runs, and a normal update has no step between stopping the old Hub and starting the new one.
So `connections.json` must list no Discord **before** the update.

**What guarantees it**
- `persons/scripts/connections-prepare.ts` runs once, **with Hub stopped**. It holds Hub's own lock and also checks that
  Hub's last process is gone. It makes a whole backup first, reads it back, compares it and waits until it's on disk,
  then takes out only the Discord connections. The old Hub then runs without Discord, and its chats and read marks
  stay. The migration gets the Discord connections from the backup. Safe to run again, also after a power cut.
- The backup's `manifest.json` has the connections, every file's sum and its own. One that doesn't match is never used.
  It's made again only from a `connections.json` with every Discord connection that the chats, or what can be read of
  that backup, show there was. Otherwise it stops, with nothing changed. A good backup's files are never replaced.
- `connections-prepare.ts --check` says Ready only when `connections.json` lists no Discord, the backup is whole, and
  the migration, done on a copy (deleted after), gives back all its Discord connections and messages.
- A build can't be installed on an unprepared PC (`src/prepared.ts`). The running Hub loads each new build once before
  installing it (`smoke-bundle`), and the build refuses, so nothing is replaced. The failed build shows "the new bundle
  doesn't run here", and it isn't tried again until the branch moves.

**Order**
1. Set up `discord-hosts.json` (0600). Run `connections-dry-run.ts --hosts <file>`: nothing lost, and a second run
   changes nothing.
2. `hub quit`, and wait for it to end. Agents' turns that are running go on.
3. `bun ts/packages/persons/scripts/connections-prepare.ts`, from this version's checkout. If it fails, stop: nothing
   changed, or run it again.
4. Start the old Hub as usual. Persons shows no Discord. **Don't connect Discord in it.**
5. Merge and push. Hub updates itself and migrates when it starts.

**Migration** (`persons/src/connmigrate.ts`). It can be stopped at any point, also by a power cut, and run
again: each file is on disk before its name, and both before anything that counts on them changes (`src/durable.ts`). It
puts the backup and what's here now together, so nothing newer is lost, and writes `registry.json` last. `connections.json` stays as a copy for an
older Hub, never with Discord. What an older Hub adds after a rollback is kept on the next start. A Discord someone
signed in to there by hand stops signing in and keeps its chats (that PC must be prepared again before its next update).

**Rollback.** Whether automatic or by hand, only the program's files change. Nothing puts Discord back in
`connections.json`. Keep `registry.json`: the next newer version goes on from it.
- **Never** restore the backup's `connections.json`, and don't use Connect Discord, the Discord sign-in in Settings or
  Person Hub's import (`scripts/migrate.ts --force`) on an old Hub: each one can bring direct Discord back.
- On an old Hub with no Discord connection, a Discord server from the user's own CLI config can show up in its chats.
  Turn it off in that Hub's Settings › Integrations.
- To go back to the old chats or read marks as well, copy only `data.json`, `audio.json` and `discord-cache-*.json` from
  the backup, with Hub stopped. Everything since is lost from them.

Deleting the old saved logins (the keyring's "Hub Persons: Discord …") is a second safeguard, for the user to decide. It
can't be the only one: an old Hub could get new ones by signing in again.
