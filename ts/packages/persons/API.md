# Persons phone API (Hub's phone API, port 47950, same TLS + auth as every /v1 call)

All JSON. Times are ISO strings. `section` is `stores` | `creators` | `spokpay` | `neobux` | `personal` | `` (All people).
Pictures are URLs on this same API (`/v1/persons/img/...`), fetched with the same client as JSON.

## GET /v1/persons/state?rev=N&tag=T
Long-poll. With `tag` (the phone): answers with the whole state once its content differs from the one tagged `T`,
else after 25 s with only `{ rev, tag: T, same: true }`. `rev` also moves on things the state doesn't show (presence or
typing of people not in it, a chat page read again, a picture checked), so the phone waits on the content, not on
`rev`: an idle Persons tab downloads nothing. Without `tag` (the PC's tab, which reloads its open chat on every
`rev`): with `rev` equal to the current one, waits up to 25 s for `rev` to move, then answers. A read without `rev`
carries the `tag` to go on from. `GET /v1/persons/revs` → `{ rev, shown, by: { cause: count } }`: what moved `rev` this
run (a connection's slice part like `whatsapp.presence`, `data`, `touch`, `other`) and how often the content changed.
```
{ rev: 12, tag: "Qx…", unread: 4,
  connections: [{ id, kind: "discord"|"gmail"|"whatsapp"|"instagram"|"tiktok", section, also: [sections it serves too], status: "connected"|"connecting"|"signed-out"|"signing-in"|"starting",
                  label: "Discord · igor", error: null, qr: null|"<raw QR payload>", qrRows: null|["0101…", …] }],
  stores: [{ id, name, color: "#3b82f6", image: "/v1/persons/img/store/ID"|null, ownerId|null, count }],
  lists:  [{ id: "spokpay"|"neobux"|"personal", name, accountId }],   (no "creators" since data version 9)
  people: [{ id, name, avatar: "/v1/persons/img/person/ID?v=HASH"|null, initials: "AB", color: "#hex",
             storeIds: [], listIds: [], settled: { stores?: true, ... },
             rows: { "": RowInfo, stores?: RowInfo, creators?: RowInfo, spokpay?: RowInfo, neobux?: RowInfo, personal?: RowInfo } }],
  siteRequests: null | { waits: bool, notices: [{ title, text }],
                         rows: [{ ref: "SR-121", subject, store, storeSlug|null, initials, line, waiting, unread, at: <ms>,
                                  side: { text: "Store replied"|"Store waiting", tone: "info"|"warning" }|null,
                                  icon: "/v1/persons/img/url?u=…"|null, url: "https://spokpay.com/admin/requests?thread=SR-121" }] } }
RowInfo = { lastAt|null, unread: 0, presence: "online"|"idle"|"dnd"|"offline"|null,
            status: { text: "Online", tone: "green"|"yellow"|"red"|"muted" }|null,
            channel: "discord"|"gmail"|"whatsapp"|"instagram"|"tiktok"|null, typing: "typing"|"recording"|null }
```
Sidebar order: Stores (each store: owner first, then members by last message), then lists in order.
Within a section, people are sorted by `rows[section].lastAt` desc; settled ones go to a "Settled" fold.
`siteRequests` is the SpokPay section's "Site requests" list (Headquarters' Home list), drawn at the top of that section:
SpokPay's active requests read every minute with the saved admin key, newest activity first. `waits`: one waits on
SpokPay (the heading's amber dot). A row opens the request's pane (`site-request/{ref}` below); `url` is its SpokPay
admin page (Copy link).

## POST /v1/persons/site-requests/seen  { ref, at } → `{ ok }`   (a row opened at its `at`: "Store replied" goes, for every device)
## POST /v1/persons/site-requests/reload → `{ ok }`   (read SpokPay's list now)

## GET /v1/persons/folds → `{ closed, stores, settledOpen }` · POST /v1/persons/folds (the same) → `{ ok, … }`
The PC's sidebar folds (folds.ts, `<persons>/folds.json`): sections folded shut (`"sr"` = SpokPay › Site requests),
stores unfolded, sections whose Settled fold is open. The phone keeps its own.

## A site request's pane (SpokPay's admin request page; `srpane.ts`)
- `GET /v1/persons/site-request/{ref}` → `{ ok, pane }`: read from SpokPay now (its newest 100 messages), and what the
  store wrote counts as seen. Offline or while SpokPay fails, the last read of a request opened lately (12 kept) with
  `note` saying so; never opened here: the error.
- `POST /v1/persons/site-request/{ref}/reply { text, images?: [{ name, type, data: base64 }] (≤ 5, ≤ 10 MB), key? }` →
  `{ ok, pane }`: sent to the store as SpokPay (site-requests:write); `key` is the Idempotency-Key of a retry.
- `POST /v1/persons/site-request/{ref}/status { to: working|review|completed|closed }` → `{ ok, pane }`
  (site-requests:status; only the moves in `statuses`; completed and closed are final: ask first, with `confirms`).
- `POST /v1/persons/site-request/{ref}/ai { text, paths?, forward? }` → `{ ok, chat }` (`forward`: a message id, Forward
  to AI: quoted as person chats quote theirs, `text` the question, empty = "What should I reply to this?"): the composer's "To: AI" note to the Person
  AI (as `chat/{id}/ai`), with the request as hidden context (ref, subject, status, store, owner, admin page, brief,
  its newest 40 messages and events): the chat of the person linked to its store (`pane.person`, that section's),
  else the store's own "<Store> · SpokPay". Its reply drafts come as ```reply blocks. Answers `{ ok, chat, ai }` (`ai`
  as below, the note now in it).
- `pane.ai` and `GET /v1/persons/site-request/{ref}/ai` → `{ ok, ai, aiChat }` (no SpokPay read; the pane asks every
  1.5–2 s while the AI works): the request's own turns with the Person AI, as a chat's `ai` (role, text, at, streaming,
  parts, forwarded), `queued: true` on a note still waiting behind a running turn. A note is the request's by its hidden
  context's "Site request: SR-…" line; the chats its notes went to and the notes not yet shown are kept in
  `<persons>/sr-ai.json`, so they show again after a restart (and when the store's person changes). The pane draws
  each where it was sent among the request's lines.
- A refusal: `{ error, code }` with SpokPay's status (403 a permission the key lacks, 404 gone, 429 its rate limit…).
  A permission refused is asked again (the key's probe) before the next call that needs it, at most every 15 s, and
  an open pane asks at most every minute: one added on spokpay.com/admin shows without the key typed again.

`pane`: `{ ref, subject, status, statusLabel, tone: neutral|info|warning|success, store, storeSlug, initials, icon (a
picture route), iconPath (PC), url, brief: { title, sub ("Website · Opened by SpokPay · 19 Nov 2026"), summary,
facts: [{ label, text, full }], files }, factRows (facts paired as the card lays them out), items: [{ kind: "event",
id, text } | { kind: "msg", id, mine (SpokPay's), side, author, head ("Truth · 7 h ago"), text, files, joinsPrev,
joinsNext, at }], statuses: [{ status, label, current }] (the current one first), confirms: { completed, closed }:
{ title, text, ok }, finished, finishedNote, owner, placeholder ("Message <owner> on SpokPay"), person (the linked
person: { id, section, name, initials, color, avatar, avatarPath } | null), aiChat (its Person AI chat | null),
hasMore, writeBlocked, statusBlocked, lastActivityAt, note }`. `files`: `[{ url (SpokPay's), name, image, src (a picture route) }]`. `summary` is "" until
SpokPay's admin API sends it (`siteRequest.summary` of `GET …/admin/site-requests/{ref}/messages`; the admin page
has it, the API's header leaves it out), except for requests Hub opened (the proposal's details).

## GET /v1/persons/chat/{personId}?section=S
```
{ person: { id, name, avatar, presence, status }, account: { id, kind, section, label }|null,
  accounts: [{ id, kind, label }],   // other channels of this person in that section (switch)
  peer: "123…", typing: "typing"|"recording"|null, more: true,
  unreadFrom: "<message id>"|null,
  messages: [{ id, fromMe, text, at, edited, subject|null, status|null, voice,
               reply: { text, fromMe }|null,
               files: [{ name, url: "/v1/persons/file?...", type, size, width, height, image: bool, video: bool, poster?: "/v1/persons/poster?...", duration,
                         embed?: true, gif?: true }],   // `embed`: a link's picture, GIF or video (url: embed-file), hidden when it can't be had
               marks: [{ from, to, kind: "user"|"channel"|"role"|"all"|"time", me? }],   // mentions and times in `text` (UTF-16); `me`: the account
               cards: [{ url|null, site, author, authorUrl|null, title, text, color: "#hex"|null, fields: [{ name, value, inline }], footer,
                         thumb: { src, w, h }|null, media: { src, w, h, play }|null }],   // model/embeds.ts; `play`: a video that opens at `url`
               hideText: bool,   // `text` is only the link of the one picture or GIF in `files`
               preview: bool,    // its link has no preview yet: POST …/previews once it's on screen
               del: "everyone"|"me"|null,   // Delete message (model/deleteMsg.ts): Discord your own; WhatsApp your own
                                            // for everyone (~60 h), else and theirs for me; null: none
               ai: false }] ,
  ai: [{ id, role: "user"|"assistant", text, at, streaming?,
         parts?, forwarded? }],   // the Person AI chat for this person+section; an answer's `parts` (aiparts.ts):
                       // [{ type: "text", text, blocks }   markdown, `blocks` the phone's block model (android/PROTOCOL.md)
                       //  | { type: "draft", text }]       a message it drafted for the person (```reply)
                       // a note with a forwarded message: `text` is the question, `forwarded: { from, text }` the quote
  aiOn: bool, aiChat: "<hub chat id>"|null,   // the composer's AI switch, "Open in Projects"
  siteRequests: bool,  // the message menu's Open Site Request (SpokPay people / store owners, SpokPay connected)
  proposals: [{ id, at, messageId, store: { slug, name }|null, category, subject, details, brief, why, from, chat,
                images: <picked count>, state: { kind: waiting|opening|opened|failed, ref?, reason? } }],
  proposing: [{ personId, messageId, at, chat, error }] }   // site requests SpokPay's agent is still drafting
```
`text` has names where Discord's tokens (`<@id>`, `<#id>`, `<@&id>`, `<t:…>`) and WhatsApp's @number were (model/richtext.ts;
the names are kept with the message, so they read the same after a restart); custom emoji stay as `<:name:id>`.
`mentionables: [{ id, name, username }]` (Discord): who the composer's @ offers; `send` turns "@Name" or "@username" of
one of them into the mention.
`?account=ID` picks another of `accounts`. `?before=MSGID` returns an older page (same shape, `messages` only older).

## POST /v1/persons/chat/{personId}/send  { section, account?, text, replyTo?, subject?, files?: [{ name, type, data: base64 } | { name, type, upload: id }] }
A file too large for a JSON body (a video from the phone) goes ahead with `POST /v1/upload?name=` (raw body, up to
200 MB) and is named here by the `id` that answered (only files of the uploads folder are taken).
→ `{ ok, message?, error?, unsure? }`. `unsure`: nobody knows whether it went (no answer in time, the MacBook went
away). It's never sent again by itself, the apps ask before a retry, and the failed item (also `unsure`) goes away when
its message shows up. `account` names the chat it goes on: one that isn't used there any more is a 404, never another one.
Discord chats carry `from` ("Discord · Ana · @ana", whose account it goes from), `account.error` (why it can't) and
`relation`: "none" while they haven't written there (Add friend shows), else null.
## POST /v1/persons/chat/{personId}/friend { section, account? } → `{ ok: false, open: "/users/<id>", error }`
Their Discord profile, for Discord's app or website, where the user adds them. Hub never sends a friend request. (The apps
open it themselves; this answers older phone apps.)
## POST /v1/persons/chat/{personId}/previews  { section, account?, ids: [message id] } → `{ ok }`
These messages are on screen: the links of those with `preview: true` are fetched (linkpreview.ts: Discord and WhatsApp
only, never mail or links that look single-use; safeget.ts: public addresses only, checked at each redirect, limited,
no cookies) and the chat changes when a preview comes. What was found, or that there's nothing, is kept.
## GET /v1/persons/img/embed?u=URL · GET /v1/persons/img/msg?account=&peer=&id= (the picture inside a WhatsApp preview) · GET /v1/persons/embed-file?u=URL&video=1&gif=1
A card's picture; a link's direct picture or video, answering as `file` does (both under safeget.ts's rules).
## POST /v1/persons/chat/{personId}/delete  { section, account?, messageId } → `{ ok, error? }`
Deletes the message on its platform the way its `del` says (Discord: `discord_delete` on Discord Host, paced, in the DM
with them only; WhatsApp: a revoke, or Delete for me), then it's gone from the chat. Ask the user first.
## POST /v1/persons/chat/{personId}/read  { section, account? }  → `{ ok }`
## POST /v1/persons/chat/{personId}/via  { section, account } → `{ ok, account }`
The user chose the chat to send on (the header's SEND ON; `account` = an `accounts[].id`). Kept on the person
(`via` in data.json): `GET chat` without `account` opens on it from then on (any client), while it is one of their chats.
Without a choice it opens where they talked last (their latest message), else the store's default, else the section's own.
## POST /v1/persons/chat/{personId}/typing { section, account?, on } → `{ ok }`
## POST /v1/persons/chat/{personId}/ai  { section, account?, text, forward?: <message id>, paths?: [file on this PC] } → `{ ok, chat: <hub chat id> }`
Asks the Person AI; the answer shows in `ai`. `forward` (Forward to AI) quotes that message in the note (its images and
PDFs fetched to this PC for the agent), the question defaulting to "What should I reply to this?".
## POST /v1/persons/chat/{personId}/site-request  { section, account?, messageId } → `{ ok }`
Open Site Request: SpokPay's agent (a chat in the SpokPay project) drafts a proposal from the message and the
conversation (`proposing`, then `proposals`); without a SpokPay project the message itself is the proposal.
## POST /v1/persons/proposal/{id}/open  { fields? } → the proposal (opened, or failed with its reason)
## PATCH /v1/persons/proposal/{id}  { fields?: { category, subject, details, brief }, store?: { slug, name }|null }
## DELETE /v1/persons/proposal/{id}  (discard)
## POST /v1/persons/proposing/{messageId}/local  { personId, section, account? }  (skip the agent: the message itself)
## DELETE /v1/persons/proposing/{messageId}  (dismiss)

## GET /v1/persons/person/{id}
The panel: `{ person: {...all fields of data.json's person}, avatarBig, stores: [{id,name}], lists: [...],
identities: [{ kind, value, section, label }], socials: [{ url, platform, handle, uploads: [{ title, url, thumb, at, views }] }],
spokpay: {...}|null, storeCards: [{ slug, name, url, sub, state: ""|"frozen"|"closed", initials, iconUrl, icon }] }`
`storeCards`: the SpokPay stores of someone in SpokPay (else empty), as known on the PC, without a call (`storecards.ts`:
remembered links, the imported "C-7 · slug, slug · active" note, SpokPay's CRM by Discord handle). `url` redirects to
the store's site; `icon` is an `img/url` path.
Last, never counted as stores: `kind: "blox"` (Blox Survivors) and `kind: "discord"` (the store's Discord server: its
name and icon, `url` the invite; `discordServer`, else the first store's, from the CRM or its site).
## GET /v1/persons/person/{id}/stores → `{ storeCards }`
The same once SpokPay is read (CRM answers are kept 10 min, names and logos 6 h; a failed read keeps what is known). The Discord server too, kept 6 h: the first store's site, then
Discord's public answer for the invite (no account); neither needs a SpokPay key.
## PATCH /v1/persons/person/{id}  { name?, notes?, settle?: { section, on }, spokpayGroup?: "clients"|"leads", storeIds?, listIds?, email?, whatsapp?, discordId?, discordUsername?, socials?, spokpayStores?: string[]|null, bloxSurvivors?: string, discordServer?: string, partnership?: Partnership|null } → `{ ok, person }`
`spokpayStores` (Edit person's SpokPay store: slugs or spokpay.com/slug, or a store's own site, kept as its https URL) makes the panel's SpokPay cards these only (`[]` = none, `null` = found
on their own again). `bloxSurvivors` (a link, "" = none) adds a "Blox Survivors" card to `storeCards` (`kind: "blox"`).
`discordServer` (a Discord invite link, kept as `https://discord.gg/CODE`, "" = none) is their store's server, instead of
the one found on its own.
`partnership` is the panel's PARTNERSHIP, their deal kept as a reminder (`partnership.ts`): `{ kind: "commission", percent }`
(0 < percent ≤ 100), `{ kind: "fixed", amount, every: "week"|"month" }` or `{ kind: "video", amount }` (amounts in R$, over
0, to the cent); `null` removes it, anything else is a 400 and changes nothing. Nothing is computed from it.
Another `discordUsername` without a `discordId` drops the old id; the new one is matched as POST people does.
`spokpayGroup` is SpokPay's Move to Clients / Move to Leads (400 when they aren't in SpokPay). Everyone who joins SpokPay
(Add contact, Move to, a send from Collector or Persons) is a Lead; data.json version 8 made the people already there
Clients (`model/spokpay-group.ts`; the version 7 file is kept as `data.before-v8.json`). The state's people and the
panel carry `spokpayGroup` (null outside SpokPay).
## POST /v1/persons/people  { name, discordId?, discordUsername?, email?, whatsapp?, storeIds?, listIds?, socials? } → `{ ok, person }`
Someone already here: `{ ok: false, existing, error }`. A username (`@x` or `x`, any case) without its id is looked up
for up to 4 s, then the person is saved either way; an id found later is added to them. It is looked for only on the
Discords of their sections (Stores: account #1, SpokPay: account #2): among whom Hub has seen, then Discord Host's
`discord_find_user` (friends, DM contacts, members and authors of its servers; local, nothing is sent to Discord). The
exact username wins, else the one account with that display name. Each Discord is asked once per username (a miss again
after 10 min; paced or offline: not kept). Until found the chat has `noDiscord: { username, owner: <who already is that
account>|null, accounts?: ["Ana · @ana"] }` when their section has a Discord (else null), and opening it looks again.
## DELETE /v1/persons/person/{id} → `{ ok }`
## GET /v1/persons/lookup?section=S&kind=K&q=TEXT → `{ matches: [{ id, username, name, avatar }] }`

## Pictures and files (JSON: Hub's routes answer JSON only)
- `GET /v1/persons/img/person/{id}?size=64|256` → `{ type: "image/png", data: "<base64>" }`, 404 when none (draw initials).
- `GET /v1/persons/img/store/{id}` → same shape.
- `GET /v1/persons/file?account=ID&url=ENC&name=ENC` → `{ type, name, size, data: "<base64>" }` (at most 20 MB);
  `&path=1` → `{ path, name, size }`, the file downloaded on the PC (any size).
- `GET /v1/persons/poster?account=ID&url=ENC&name=ENC` (a file with `video: true`; its `poster`) → `{ type:
  "image/jpeg", data }`, the video's first frame (ffmpeg; the video is downloaded on the PC for it); 404 when none.
  `&path=1` → `{ path, video }`. The phone plays a video from `/v1/media?path=<file path=1's path>` (Range), its
  viewer's poster `/v1/image?path=…&max=2048`.
On the PC (in-process) rows also carry `avatarPath` / `imagePath`: a local file for Slint.

## Accounts
Hub's accounts and which sections use them (packages/connections/README.md). Choosing one never signs in or out.
- `GET /v1/persons/accounts?section=stores&kind=discord` → `{ accounts: [{ id, kind, label, username, owner, ready, note,
  used, default, sections, runtimes, canSignIn }] }`. `note` says why one isn't `ready`.
- `POST /v1/persons/accounts/use { section, account, instead?, runtime? }`: the section uses it (`instead`: in that
  account's place; `runtime`: which sign-in, when it has several). `accounts/unuse { section, account }` takes it off that
  section only: it stays signed in, with its chats. `accounts/default { section, account }`. → `{ ok, error? }`
- `GET /v1/persons/accounts/{id}/status` → `{ state, note }` (Discord: `ready`, `login`, `captcha`, `wrong`, `loading`,
  `down`, `offline` or `setup`). Only its status is asked.
- `POST /v1/persons/accounts/{id}/picture` → `{ ok, data, mime }`: Discord's sign-in QR code, for the user's own account
  only and only while it's at that page (checked before and after): Discord's page cropped to the code, big on a white
  border (the whole page when no code is found). Discord's code expires: an open dialog may ask again every 30 s while
  the status says `login`, for 10 minutes at most, and never once it's closed; keep it in memory and drop it with the
  dialog. The phone doesn't ask: it can't scan its own screen. A Discord Hub just made (nobody pinned yet) is pinned by
  `status` once someone signs in there, or answers `wrong` with why when that account is in Hub already.
- `POST /v1/persons/accounts/{id}/show` and `/hide` → `{ ok }`: the user's own Discord's window on the MacBook (`POST
  /show`, `/hide` of that account's instance only, never anyone else's): show only on the user's tap, for a `captcha`;
  hide once it's signed in.

## Connections
A section's sign-ins (`connections` in the state: `account` is the account's id, `host` how its Discord is).
- `POST /v1/persons/connections { section, kind }` adds a new sign-in (Gmail, WhatsApp, Instagram, TikTok; Discord is a 400).
- `POST /v1/persons/connections/{id}/connect` starts its sign-in (WhatsApp: a QR code in the state's `qr` / `qrRows`);
  Discord: looks at the MacBook again.
- `POST /v1/persons/connections/{id}/cancel` stops a sign-in under way. `DELETE /v1/persons/connections/{id}` is the
  provider's sign-out: it forgets the session and its cache everywhere. Discord refuses it: that's done in Discord itself.
- `POST /v1/persons/connections/{id}/session { cookie }` (Instagram, TikTok): `cookie` is the browser to import the
  sign-in from (`""`: the first one signed in, Helium first) → `{ ok, status }` or `{ ok: false, error }`, with who's
  signed in checked against the account (another Instagram or TikTok account is refused). Instagram also still takes a
  session pasted from a browser (`sessionid=…; ds_user_id=…`), checked with Instagram before it's kept.
  `POST /v1/persons/connections/{id}/disconnect` signs out and forgets the session; the connection stays, signed out
  (Instagram, TikTok: Hub forgets it only; the browser stays signed in).

## TikTok
DMs of the TikTok account the user's browser is signed in to, through Hub's TikTok engine (`persons/tiktok/engine.mjs`:
Playwright driving tiktok.com/messages headless on the user's own Helium, in a child process run by Hub's Bun; the
browser closes after a minute idle). A person's TikTok is their `tiktok` (`PATCH person { tiktok: "@name" }`), else the
TikTok profile link among their socials. Only chats that exist are answered: none with that @username among the 50
most recent says so (TikTok's own DMs start them). The inbox list is read every 90 s or so while a section uses TikTok
and follows someone on it; a chat is opened (which marks it read on TikTok) only when its line in the list changed, at
most three per look, or when the person is opened (not again within 2 minutes). New messages from them are unread in
Hub. Sends keep the pace shared with the agents' tool (`~/.local/share/tiktok-mcp/state.json`: 10 s apart, 20 an hour,
100 a day) and check the chat's @username before typing; a send that can't be confirmed is "may have gone", never
resent. The profile is one browser's at a time: while the agents' tool has it, Hub's look waits for the next one.

## SpokPay chat (store chats; `conn/spokpay-chat.ts`)
Each store's chat with SpokPay, as SpokPay's admin Store chats page has it (spokpay.com/admin/store-chats), read and
answered as SpokPay with the SpokPay API key (SpokPay › + › SpokPay API; `store-chats:read` to read,
`store-chats:write` to answer). Not a sign-in: it's the account `spokpay-chat` ("SpokPay chat" in `accounts`/SEND ON)
of channel `spokpay`, on the SpokPay section only, and `POST /v1/persons/accounts` refuses it. A person's chat there is
their store's: their first SpokPay store (`spokpayStores`), else an identity `{ kind: "spokpay", value: <slug>,
section: "spokpay" }` kept when SpokPay's list has a chat of a store of theirs that only their links, notes or CRM name
(one such person, never two). SpokPay's list is read every 30 s or so (`GET /admin/store-chats`; a SpokPay without it:
`/store-chats/waiting`, and each followed store's chat by slug every 10 minutes); a chat whose last message moved is
read (at most five per look) and what the store wrote is unread in Hub, notified (kind `storechat`) and marked read on
SpokPay when read here. Sends are text only and need the chat to exist (SpokPay's API can't start one).
`HUB_SPOKPAY_MOCK=1` runs a mock of SpokPay's store chats instead (`spokpay-chat-mock.ts`, in memory; a store writes
about every `HUB_SPOKPAY_MOCK_EVERY_MS`, 60 s by default): nothing reaches SpokPay.

## SpokEnvios alerts (`spokenvios.ts`, `spokenvios-core.ts`)

Late deliveries and customers' messages of SpokEnvios (the delivery company's API, `…/delivery/v1`, key
`dk_live_<64 hex>`) as Hub notifications of kind `envios` (Settings › Notifications; phones too): read every minute,
`GET /orders` (every page) and `GET /events?after=<cursor>`. A paid order of a picked store still awaiting delivery
past `late.minutes` is announced once (`envios:late:<order id>`), and once more past `late.remindMinutes` (0: never);
more than three at once are one note (`envios:late`). A `message.created` whose `authorType` is `customer`, not
`isSystem`, not `fromYou`, of a picked store and under 10 minutes old is announced (`envios:chat:<order id>`). Each
note's `url` is the order on SpokPay (`https://www.spokpay.com/store/<store id>/orders/<number>`). The key is kept in
`spokenvios.json` (0600, never in an answer or a log: `keyHint` "dk_live_…abcd"), the settings in
`spokenvios-settings.json`, the cursor, what was announced and the stores known in `spokenvios-state.json`. Settings ›
SpokEnvios on the PC and the phone (`ui/src/logic/settings-spokenvios.ts`) use the same object.

The partner stores: the API has no list of them, so at start, when a key is saved and every 6 hours (not every
minute) Hub reads the ledger, `GET /deliveries?since=&limit=200&include=orders` (every page; the last 90 days the first
time and for a new key, then from its newest row, `ledgerSince`), whose rows give store ids and whose orders name the
stores that partner now; matches Persons' SpokPay stores (`PersonStores.knownStores()`: the admin rows' slug, name and
icon, no call; the admin API never gives a store id) to those ids by icon, else by a name only one store has (`own`:
slug → id); and asks `GET /credits?store=<id>` for each store not seen in an order in the last 6 hours (200: partner,
422 `PARTNERSHIP_NOT_ACTIVE`: not, and left out of the list unless picked). A store with no order or delivery at all
can't be found: SpokPay gives no way from a slug to the id. A failed look is logged (never in `status.error`) and
tried again 15 minutes later.

- `GET /v1/persons/spokenvios` → `{ status: { connected, keyHint, savedAt, checkedAt, error, waiting, late, base },
  settings: { late: { on, minutes, remindMinutes, stores }, messages: { on, stores } }, stores: [{ id, name, waiting }] }`
  (`stores: null` = every partner store; the stores are the partners known as above, by name, with nothing awaiting too).
- `POST /v1/persons/spokenvios/key { key }` → the view (one `GET /orders` checks it first: 400 not a key, 401 refused).
  `DELETE /v1/persons/spokenvios/key` → the view.
- `PATCH /v1/persons/spokenvios/settings { late?: {…}, messages?: {…} }` → the view (only what's sent changes).
- `POST /v1/persons/spokenvios/check` → the view, after a look now.

## Instagram
DMs of the Instagram account the user's browser is signed in to, through Instagram's app API (`conn/instagram.ts`, the
same `i.instagram.com/api/v1` Collector reads with) on the session imported from Helium (else Chrome, Chromium or
Brave): `@harbor/os` `browserCookies` copies the browser's cookie database to a private temporary folder, decrypts the
Instagram cookies with the browser's key from the desktop keyring (Linux only for now) and Hub keeps them in
`instagram-<id>.json` (0600). No browser is driven and no password is typed. A person's Instagram is their
`instagramUsername` (`PATCH person { instagram: "@name" }`), else the Instagram profile link among their socials (or an
Instagram id). Calls go one at a time, ~2.5 s apart; the inbox list (only the list) is read every 90 s or so while a
section uses Instagram and follows someone on it, and a thread is opened only when the person is opened. New messages
from them are unread in Hub. **Only conversations the account already took part in are answered**: a send goes only
into the existing thread with that person, and only when the account itself has written in it before (read in the
thread's latest pages); otherwise it's refused ("You haven't messaged @x on Instagram yet") and no thread is ever made
(`broadcast/text` with `thread_ids` only, never `recipient_users`). Sends are paced per account in
`instagram-pace.json` (10 s apart, 20 an hour, 100 a day), the place kept before the call; one that can't be confirmed
is "may have gone", never resent. A 429 pauses every call (2 minutes, doubling up to 30); a checkpoint/challenge stops
the connection with "open Instagram in Helium and do it there, then Import again", never retried; a `feedback_required`
pauses an hour.
- `GET /v1/persons/agent/discord` says AI's Discord tools are off; `POST` answers any tool call with why.

## Personal
The user's own contacts. Personal talks through the accounts chosen for it (Stores' Discord and WhatsApp when it was set up) and its own Instagram
connection (Instagram's app API on the sign-in imported from the browser: see Instagram above).
- `POST /v1/persons/contacts { kind: "discord"|"whatsapp"|"instagram", handle, name? }`: `handle` is a WhatsApp number,
  a Discord username (or id) or an Instagram username / profile link, found on that platform first, on the section's own
  account (Discord: among whom that account already knows; an id: one profile). → `{ ok: true, person, existed }` (someone already in Persons
  with that id joins Personal: `existed`), or `{ ok: false, error }` with the reason, and nothing saved. Their chat is
  `GET chat/{id}?section=personal` as any other.

## Neobux
The user's own Robux store (it sells on SpokPay): creators reached for it (list `neobux`, added once to data.json
before Personal; Collector's Send message can put a lead there, and a run never collects anyone in it). It wrote
through Creators' logins (`also`) until that section went: they are Neobux's own now (an older connections.json's
Creators connections load as Neobux's, `store.ts`; the registry's Creators uses go at start, `retireCreatorUses`). A
login of its own of a kind takes that kind over: another one of that kind shared with Neobux stops serving it
(`model/neobux.ts`).

## Creators (gone since data version 9)
Creators was a list and a section (versions 4 to 8). `normalizeData` takes it away once (`retireCreators`,
`data.before-v9.json` kept): someone in it who is also elsewhere (a store, SpokPay, Neobux, Personal) only leaves it;
someone in it alone joins SpokPay as a Lead. Their Creators identities are copied to their sections, Settled goes with
them to SpokPay, and `creators` leaves `carried`; linked people the same. `Move to…` and `POST person/{id}/move` no
longer take "creators". At start the connections registry drops its `persons:creators` uses: a login that served only
Creators serves Neobux (`connmigrate.ts` `retireCreatorUses`).

## Linked people (Link with… / Unlink)
A person may hold others linked into them (`links` in data.json: each one kept whole, with what the link added), so one
human on several channels is one person. data.json is copied to `data.before-link.json` before the first link.
- `POST /v1/persons/person/{id}/link { ids: [...] }` → `{ ok, linked, person }`: they leave the list and join `id`.
- `POST /v1/persons/person/{id}/unlink { id }` → `{ ok, person }`: that one is their own person again (same id).
- State: each person has `linked: [{ id, name }]`; the panel (`GET person/{id}`) has `linked: [{ id, name, at, ids, aiChats }]`.
- Chat: `accounts` are the person's chats (a connection and who they are on it): `id` = "<connection>:<identifier>" (what
  `account` takes; a bare connection id still works), `conn`, `kind`, `label`, `to`. `messages` (and `outgoing`) are
  every chat's, by time, each with `channel: { key, kind, label }`. `account` (the composer's) defaults to the chat of
  their latest message. `read` marks every chat of the page; `before` pages through all of them.

## Audio (voice messages and audio files)
An audio attachment in `files` has `kind: "audio"`, `audio` (its key "<connection>:<message id>:<index>"), `bars`
(0..1, the platform's waveform or measured once played), `played`, `transcript` (null until made).
- `POST /v1/persons/audio/play { key, account, url: <files[].raw>, name, at?, speed?, duration? }` plays it on the PC
  (ffmpeg into PipeWire / PulseAudio / ALSA, else mpv / ffplay); one at a time. `pause`, `stop`, `seek { key, pos }`,
  `speed { speed, url? }` (1, 1.5, 2) → the player's state `{ key, playing, pos, speed, duration, at, error }`
  (also `audio` in `GET state`). `GET /v1/persons/audio` → the same.
- `POST /v1/persons/audio/played { key }`: the phone played it itself (MediaPlayer, file through `/v1/persons/file`).
- `POST /v1/persons/audio/transcribe { key, account, url, name }` → `{ ok, text }` (the PC's local speech to text; kept).
