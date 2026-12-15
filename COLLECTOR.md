# Collector tab (Lead Collector, moved into Hub)

Source: the Tampermonkey userscript `lead-collector.user.js` (github RDevNeo/spok-lead-collector). Target: Hub's
**Collector** tab: Slint on the PC, Java on the phone, one engine for both (`ts/tabs/collector`, routes `v1/collector/…`).
No browser and no WebView: everything runs in the engine against the platforms' own data, gently: one request at a time on each platform (a run per platform can go at once), a few leads at once only for Update
(0.25–2.5 s apart; a platform that refuses 5 reads in a row is left alone until later).

## What the user sees

Eight views, picked in the sidebar (the phone: the drawer's rows), in this order:

- **Collector**: the form (platform, search term, how many leads, Last upload window, Collect / Stop; Instagram's
  session when Instagram is picked), one line per run going ("YouTube · “term” · 3 of 20 · Checking @x…"; none going:
  how the last one ended), and the leads those runs found. Runs on different platforms go at once (see **Runs at once**
  below): Collect starts one on the platform picked when that platform has none going; Stop stops the picked platform's.
- **Available**: every lead not Approved, Big Dogs, Sent, No Contact or Restricted, newest first, with one filter box (name, handle, email,
  platform, link).
- **Approved**: leads approved in the review bar (below), the same filter box and its own Copy JSONL. Each card says
  the day they were approved ("Approved · 7 Dec 2026"; "Neobux · 27 Nov 2026" for one Approve put in Persons › Neobux;
  the phone: "Approved · Neobux · …"), in the followers' place. They aren't in Persons until the first message (Send
  message, or Mark as sent with a place): that puts them in the place it pitches for. Their detail has no review bar (they're reviewed).
- **Big Dogs** (icon: Lucide's star; added 2026-12-09, the user's ask): the big Brazilian creators, more than **900,000**
  followers (subscribers on YouTube; exactly 900,000 or a hidden count isn't). `lib/bigdogs.ts`: a lead is routed there
  **once** (`bigdogs_routed`, ISO): on capture (a run, Add by link, the CRM import) instead of Available, and on the
  engine's start any lead not routed yet that is past the line (the leads kept before the list existed, from Available,
  Approved, No Contact and Restricted; one whose count grew past it since: Update itself never moves a lead). A **Sent
  lead is never moved** (nor marked: if it's ever unmarked, the next start routes it). The start's moves are one
  activity-log line ("BIG DOGS: 12 leads … (5 from available, 4 from approved…)"). Like No Contact: kept with all their
  data, never in Available, never collected again, one list at a time (Approve, Reject, No Contact take it out; `POST
  bigdogs {id, bigdogs}` puts one there by hand or back to Available). Moved out by hand it stays out: the rule never
  routes it again. In the lists' Sort, platforms and filter, as every list; its own Update; no Copy JSONL.
  Their detail is a triage card (the review bar Reject / Skip / Approve, no header buttons), as No Contact's. The
  background partnership check reads them last (after Approved).
  **Brazilians only** (since 2026-12-14, the user's ask: no foreign creators there): the rule routes a big lead to Big
  Dogs only when it's a pt-BR creator (`lib/brazil.ts`, `nationality`: no request, from what the lead keeps). "br": the
  channel's country is Brazil / BR; else a `.br` address in its links, email, contacts or bio; else its bio and 3 newest
  titles read Portuguese (Portuguese words and spellings, ã/õ, ç, nh/lh, -ei/-ou, kkk, scored against English and
  Spanish words, over bio + titles and over the titles alone: a Brazilian's bio is often English), unless the country is
  Portugal. "foreign": another country with nothing Portuguese (Portugal included), or no country and the text reads
  English, Spanish, Vietnamese or another script. Anything else is "unknown". A big **foreign** lead goes to
  **Restricted** instead (the user's earlier "reject everyone who isn't pt-BR"; routed once the same way, so
  Unrestrict sticks); an **unknown** one isn't routed (it stays where it is, unmarked: a later start looks again, e.g.
  once Update has read its country). The start logs each ("BIG DOGS: 3 Brazilian leads … moved there", "BIG DOGS: 2
  foreign leads … moved to Restricted"). The leads the rule had already put in Big Dogs that are foreign leave for
  Restricted on start, one line naming them ("BIG DOGS: 19 foreign leads moved from Big Dogs to Restricted (not
  pt-BR): …"); one the user put there by hand is never moved (`bigdogs_hand`, set by `POST bigdogs {bigdogs: true}`;
  before that flag, a lead whose `bigdogs` is later than its `bigdogs_routed`, or under the line, counts as by hand).
  Checked against the live data's leads with a known country (text alone, country hidden): ~93% of Brazil's read "br",
  3 of ~945 others did (Brazilians with a US channel country, e.g. Nanndo).
- **Small leads → Restricted** (added 2026-12-13, the user's ask): a lead with fewer than **250** followers (subscribers
  on YouTube; any platform; exactly 250 or an unknown count isn't) goes to Restricted instead of Available.
  `lib/small.ts`, modeled on Big Dogs: routed **once** (`small_routed`, ISO; sets `restricted`, the same field `POST
  restrict` sets) on capture (a run, Add by link, the CRM import), and on the engine's start any lead **still in
  Available** not routed yet that is under the line (never an Approved, Sent, Big Dogs or No Contact one). The start's
  moves are one activity-log line ("SMALL: 12 leads under 250 followers moved from Available to Restricted."). Moved
  back by hand (Unrestrict, which marks `small_routed` too) it stays in Available.
- **Sent**: leads written to, by email, WhatsApp, Discord, Instagram or TikTok: from Collector's Send message (not
  TikTok: its DMs only answer chats that exist) (also when it
  failed, below), or typed in Persons to the person a lead is (matched by the address it went to, else their
  profiles, a TikTok lead by its handle; Persons tells Collector only of sends that went, `PersonsService.onSent`); or marked by hand (**Mark as
  sent**, below: written to outside Hub, TikTok's own DMs too). In the lists' Sort, platforms and filter (Newest first: the newest sent first), each card
  with the channel's mark, the channel and the day ("Email · 27 Nov 2026", "TikTok · 3 Dec 2026"; the phone: "Sent ·
  TikTok · …" after the mark). A sent lead leaves Available and Approved (Restricted stays Restricted), has no review bar, and like
  every lead is never collected again; the people in Persons places Collector sent to are skipped by runs too.
  `listOf` in `lib/types.ts`: Restricted, else Sent (`contacted`), else No Contact, else Big Dogs, else Approved, else Available.
- **No Contact** (icon: Lucide's phone-off): leads the user decided have no way to be contacted (the detail header's
  **No Contact**, `POST nocontact {id, nocontact}`; `nocontact` in the record is when). Like Restricted: kept with all
  their data, never in Available, never collected again. Moving a lead there takes it out of Approved and Restricted,
  and Approve or Restrict takes it out of No Contact (one list at a time); a Sent lead stays Sent (it has no No Contact
  button). In the lists' Sort, platforms and filter, as every list; Update; no Copy JSONL. Their
  detail is a triage card (the review bar, no header buttons: no To Available there since 2026-12-05, the user's
  choice); Approve or Reject in the bar moves them out.
- **Restricted**: leads the user keeps out of Available (Reject in the review bar). They stay remembered, so no run
  collects them again. In their detail the review bar's Reject is **To Available**.
- **History**: every search run, newest first, grouped by day ("Today", "Yesterday", "Wed, Nov 25", the PC's time
  zone), drawn as Headquarters' Timeline (`app/src/spaces/blox-survivors/TimelineView.tsx`): the start time (13px
  mono, right-aligned in a 52px column; a run going shows how long, "5m", in blue), a dot on the day's vertical line
  (blue going, green done, amber stopped or interrupted, red an error, a smaller grey one when nobody new, that row
  at 60%), then the term with the platform's mark, "YouTube · 20 new leads · 7 already collected", and only when it
  ended early why ("Stopped before the target (20).", "Stopped on an error: …", "Interrupted: Hub restarted."). A
  click (a tap) shows that run: ‹ History, the term, "YouTube · Today 08:26 · 20 new leads", and the leads it found
  in the order found, whichever list they're in now, as the usual cards; a card opens the usual detail, whose review
  bar goes through that run's leads. Back (the phone's) returns to the timeline. No filters, no deleting.

Each view keeps its scroll while Hub runs (the detail, a review, a refresh or another tab doesn't move it); a new
filter, sort or platform choice starts the list at the top.

Every list (Available, Approved, Big Dogs, Sent, No Contact, Restricted) shares one bar over them (it stays put while they scroll): the filter box, then **Sort** and **Show
only — platforms**, the SpokPay CRM's creator column menus (`creator-status-column.tsx`, `sortCreatorsForStatus`).
Sort, the same on every list: Followers (high → low), the default, or Followers (low → high) (YouTube subscribers
count as followers; the numeric count), unknown counts last either way; or Newest / Oldest first, by when each came
into its list (the row's `listAt`: sent, moved to No Contact or Big Dogs, approved; collected for Available and
Restricted), unknown dates last. The newest collected first among equals. Platforms: All platforms, or any of YouTube / TikTok / Instagram (brand mark in its colour, the
list's count on the right; several at once, the menu stays open). Both are remembered (`settings.sort`,
`settings.platforms`, the phone's too) and give the review bar's next-lead order. Phone: two compact buttons beside
the filter, each a simple menu.

A lead is one card: picture, name, platform, handle and profile link, their **way of contact** (or "Add contact"), and
its followers on the right ("9.2M followers"; YouTube subscribers count as followers; none when unknown). Review, Send message and the
videos are in its detail. Copy JSONL (Available's and Approved's page bar) gives that view's leads for SpokPayCRM → Creators → Import.

The way of contact is whichever channel they have (`lib/contacts.ts`, `contactsOf`): an email (any, gmail or not), a
WhatsApp number (wa.me / api.whatsapp.com links, a Brazilian number a bio labels WhatsApp / Zap / Wpp), a Discord
(discord.gg / discord.com/invite links, discord.com/users IDs, a username a bio labels "Discord:"), an Instagram
(instagram.com/<handle> links, an @handle a bio labels Instagram / IG / insta; an Instagram lead's own profile last).
Each keeps where it was found ("YouTube About", "linktr.ee/x"), as emails do; found in the bio, the platform's links
and the links of link-in-bio pages while a run enriches a lead (and again on a fill or an Edit of the bio or links).
Older leads got theirs once from what they already kept (`migrate`, nothing fetched). The card shows the best one
(the detail's Reach, then typed ones, then email, WhatsApp, Instagram, Discord) with its brand mark, the next three as
marks, "+N" past that, and a "+" to type another; a click opens WhatsApp, the Discord invite or user, the Instagram
profile, or copies an email or Discord username. "Add contact" (none known) and "+" pick a channel (Email, WhatsApp,
Discord, Instagram) and take a value (`POST v1/collector/contact`): a typed one is never replaced by a read; a typed
email or number is also what Send message writes to. Send message opens on the lead's best channel Persons can send on
when the last one picked can't reach them. The CRM's Import has no contact columns beyond the Reach the JSONL already
carries, so the contacts stay out of it.

A click anywhere else on a card (in any list) opens the lead's **detail**, the SpokPay CRM's
creator profile dialog (`src/components/creators/creator-profile-dialog.tsx`, `creator-recent-videos.tsx`,
`creator-reach.tsx`), trimmed to one screen that never scrolls (the podium gets smaller in a short window); on the phone
the same content as a full-screen sheet:

- Header: the picture (rounded square), the name and PLATFORM under it (no @handle, no list or contact pills, no pager:
  the user's choice, 2026-12-05); on the right Open channel (Open profile), **Reject** (an icon
  button, ⊘, its tip says Reject: to Restricted in one click, `POST restrict {id, restricted: true}`; only where there's no
  review bar, whose Reject does it: an Approved lead, or one opened from Approved; none on a Restricted or Sent lead),
  **No Contact**
  (To Available on a No Contact lead; none on a Sent one: it moves the lead and goes on to the next one, as the review
  bar does), Edit (name, handle, bio, links typed by hand; a later read never
  replaces them) and × (the phone: the same icon buttons under the picture, name and platform; its bar has back and the
  name only). **← and →** (keys only, nothing on screen) go to the previous and next lead of the list the detail was
  opened from, in every list (Collector's run, Available, Approved, Big Dogs, Sent, No Contact, Restricted, a History run), under review or
  not, through the list as it was when opened (a lead that left it since can be opened again); never while a text
  field has the focus or Edit / Send message is open. The phone: a hardware keyboard's ← → do the same. After an Approve
  or Reject the review bar goes on to the next lead still in the list; after a Skip, the one after. The review bar acts on the lead shown,
  once: R / S / A never act on the keyboard's auto-repeat, and a move within 0.4 s of a new lead showing is ignored (a
  double click, or a key press delivered late while the window was busy, would review a lead nobody saw; that's what
  made the detail "flick" one lead further, approving it too). The phone the same (taps).
- Stat tiles, only those with data: YouTube Subscribers / Videos / Views, TikTok Followers / Videos / Likes, Instagram
  Followers / Posts (570K, 1K, 69M).
- MOST RECENT: the 3 newest videos as the CRM's podium (#2, #1 wider and raised, #3): thumbnail, two lines of title,
  "yesterday · 22K views"; a click opens the video.
- Bio (three lines at most, clipped, its line breaks folded into " · " so a bio that's a list can't grow; a cut one
  ends in "… more", and a click shows it all, as written, in a popover over the dialog; the phone four lines, a tap
  shows it all); Reach. The search term and the links stay in the record
  (and the export), not on screen.
- **Partnership** (one line under the bio; the phone: a card, not expandable), only when one was found or may be: just
  the partner's link as found (`bloxcreator.com/x`; with no URL, its domain or name), a click opens it in the browser.
  The pencil (the phone: the card's Edit) opens the edit control: Automatic, Has a partner (with a name, optional) or
  No partner. While it's open the review keys and ← → do nothing; Esc closes it. See "Partnerships".
- **Mark as sent** (Reach's outline button beside Send message; the phone: under it): the user wrote to them by hand
  outside Hub (TikTok's own DMs, Discord, an email…), so nothing is sent: a dialog (448; the phone: a card over the
  screen) picks the channel, TikTok, Discord, Email, WhatsApp or Instagram (the Reach's, or the Reach icon clicked, else
  TikTok; under them "To …", who it went to: that channel's Reach or best contact, a TikTok lead's handle, or "none
  known: marked all the same") and **Add to Persons ›** (Neobux first; any place, or Don't add), then Mark as sent.
  `POST sent {id, via: tiktok|discord|gmail (or "email")|whatsapp|instagram, to?, place?}` (`lib/marksent.ts`,
  `markSent` in engine.ts) sets `contacted = {at, via, to, person, place, placeLabel, manual: true}`: the lead is Sent
  (out of Approved and Available, Restricted too), nothing goes out. With a place it makes or joins the person there as
  Approve does (`PersonsBridge.add(rec, place, via)`: first by who they were written to, a Discord ID or username, an
  Instagram id or handle, an email or number, then by their profiles; email and number put in when known, notes
  untouched; nothing looked up on the network). Not offered (409) for a lead a message already went to; over a failed
  try it replaces it, the try kept in `contacted.before` (with Restricted). The detail then moves on as after a send.
  A marked lead's detail says "Marked as sent: TikTok on 3 Dec 2026 to @x, written to outside Hub (Persons › Neobux)"
  with **Unmark sent** (`POST sent {id, undo: true}`): back to the list it was in (Approved, Available, Restricted, or
  the failed try), Persons keeps the person. A message that later goes from Persons or Send message replaces the mark.
- **Reach**: one way to contact them (Email, Discord user ID, WhatsApp, Instagram handle; the CRM's checks), Save /
  Clear. Only ever typed: an email or WhatsApp Reach is also the address Send message uses, typed (never replaced by one
  found later). No help line under it: a value that doesn't fit says why (red) only once typed. Under it one **Send
  message** button, the same whichever icon is picked: it opens the composer with that icon's channel picked in To and
  To filled with the field's value (when it's valid). No per-channel "Send email" / "Open in Discord" buttons and no
  "Approved on" line. Exported as the CRM's `reach_kind` / `reach_value`.
- The **review bar** at the bottom, only for leads still under review (a run's, Available's, No Contact's, Restricted's:
  not an Approved lead's, wherever it's opened, nor one opened from Approved or Sent; `underReview` in the PC's ui.ts), always under the content (the podium gives way in a short window; nothing reaches
  the bar) (a review queue's: three equal cells, the keys' caps after each label; no Neobux and no No Contact there,
  the user's choice: No Contact is the header's):
  **Reject** (R) moves the lead to Restricted; **Skip** (S or ↓) leaves it as it is; **Approve** (A) marks
  it approved (out of Available, into Approved), and nothing else (`POST approve {to: "list"}`): Persons gets them with
  the first message, in the place that message pitches for (Send message's **Add to Persons ›**, which a template
  picks: SpokPay's templates SpokPay, "Robux Paradise" that store, "Neobux" Neobux; or Mark as sent's place). Until
  2026-12-07 Approve also put them in Persons › Creators, a list that's gone (data version 9): `to: "persons"` (an
  older phone) is now the Approved list alone, and records that said it read as `"list"`. The route still takes
  `"neobux"` (Approved and Persons › Neobux at once, the way Send message makes the person, with no message sent;
  Approved cards say so); Unapprove leaves anyone already in Persons there. Each then shows the next lead
  of the list the detail was opened from (its filter and order at that moment; a lead that left that list meanwhile
  is passed over); after the last one the detail closes (no toast after Reject, Skip, Approve, No Contact, Restrict or Unapprove: the move is the feedback; a failed one still toasts why). The keys act only while no text field
  has the focus. Approved, rejected and No Contact leads stay in the ledger: never collected again. Phone: the same bar
  at the bottom of the sheet (no caps, three cells), hidden for an Approved or Sent lead; Reject (only on an Approved
  lead, which has no review bar) and No Contact / To Available are the buttons beside Open channel and Edit. The
  header's actions (Open channel / Open profile, Reject, No Contact / To Available, Edit) are icons only, same-size square
  outlined buttons, each naming itself in its tip (phone: content description and long-press tip), so the name takes the
  rest of the row. The PC header always fits, × included: the name column gives way (a very long name elides).
- The **triage card** (the review bar shows and the lead isn't Restricted: a run's, Available's and No Contact's leads;
  `triageCard` in the PC's ui.ts, `d-triage`) has **no header buttons**, the user's choice (2026-12-05): no Open channel,
  Edit or No Contact / To Available (Reject is the bar's); only × on the PC, ← back on the phone (no empty row under the
  name there). The keys (R / S / A, ↓, ← →, Esc) work as before. Approved, Sent and Restricted leads keep the buttons as
  above. On a triage card the partnership's ✎ stays (PC and phone), and the phone's Links card keeps its Edit.

On the phone the detail is the PC dialog's structure in one scrolling column: the picture, name, platform · handle and
tags, Open channel, Edit, Reject (Approved only) and No Contact as a row of icon buttons, the stat tiles, Most recent, Bio and Reach (with its Send message). No Copy link,
Unapprove, Approve to Persons / Restrict chips, contact email row, Links or Note (Reach is where contact goes; the
review bar approves and rejects).

Opening a lead reads nothing from its platform (the user's choice, 2026-12-14): the detail shows what's kept, and only
its picture and thumbnails not on disk yet are fetched. Leads are read again only by Update (below): a page's, when the
user asks, and **the daily update**, every page's once a day.

**Update** (Available, Approved, Big Dogs, Sent, No Contact, Restricted: the page bar, left of Copy JSONL; the phone: the top bar) reads every
lead of that page again, whatever the filter shows: see "Update".

When a run ends (done, stopped, an error, or no new leads) Hub notifies, as for its other events: "Collector: done — 7
new leads for “dress to impress”" (this PC's popup while the window isn't in front, and the phones; Settings ›
Notifications › "Collector: a run finished" turns it off). The Collector tab's button then carries a count, as Persons'
carries its unread messages (the window's tab row: TabsBus.collector-unread; the phone's tab bar: Ds.pill), until the
tab is opened on the PC or the phone (`GET v1/collector/unread`, `POST v1/collector/seen`).

## How each platform searches

Every run searches the term for **videos**, as the platform's own search shows them, then goes from each video to its
creator (in the platform's order), keeps the active ones (a post inside Last upload) and reads their profile.

Searches run as **Brazil, in Brazilian Portuguese (pt-BR)** on all three platforms: steering only on YouTube and
Instagram (no creator is dropped for their country). TikTok's hashtag feed is nearly the same list from anywhere, so
TikTok runs also **keep only Brazilian creators** (below). YouTube: the search page and its continuations with `gl=BR&hl=pt` (`Accept-Language: pt-BR`); a
channel's About page stays `hl=en` (with `gl=BR`) so its country reads "Brazil" as before. TikTok: the web params
`region=BR`, `language`/`app_language`/`browser_language`/`webcast_language` `pt-BR` (inside the X-Bogus-signed query),
`Accept-Language: pt-BR`. Instagram: the app's `X-IG-App-Locale` / `X-IG-Device-Locale` / `X-IG-Mapped-Locale` `pt_BR`,
`pt_BR` in the app UA, `Accept-Language: pt-BR,pt;q=0.9`. Parsing reads JSON, ids and timestamps, not UI words, so it
doesn't depend on the language.

| Platform | Videos for the term | Then | Needs |
| --- | --- | --- | --- |
| YouTube | `lib/youtube.ts` / `lib/sweep.ts`: the search page exactly as youtube.com/results shows it (no filter: videos and Shorts, YouTube's ranking), paged with innertube continuations; then the Videos filter, this month's videos, the newest videos, while the target isn't met. Channel results are ignored: only videos lead to a creator | The channel's Atom feed (freshness gate and the 3 newest videos), its About data (links, stats) | Nothing |
| TikTok | `lib/tiktok.ts`: the videos under the term's hashtag, what tiktok.com/tag/<tag> shows ("dress to impress" → `#dresstoimpress`): `/api/challenge/detail/` (unsigned) for its id, `/api/challenge/item_list/` 30 a page, signed with **X-Bogus** (the web app's public request checksum, computed here); then the hashtags of the search box's suggestions that contain the term's first word. A term with no hashtag finds nothing ("TikTok has no #x"). TikTok's real keyword search (`/api/search/item/full/`) isn't used: signed out it answers every request with a captcha (`bdturing-verify`, empty body), whatever the signatures (X-Gnarly included), and runs don't use the user's TikTok login. **Brazil filter**: a video is Portuguese when TikTok tags its caption `pt` (`textLanguage`) or its speech (`video.claInfo.originalLanguageInfo`, the original-audio caption, the ASR subtitles) ("clear"), or when its caption's own words read Portuguese (`ptCaption`: ã/õ, "kkk", você/não/gente…; TikTok often tags a short Portuguese caption "en" or "un"); a creator's most Portuguese video on the page leads to them. Nothing Portuguese: skipped unread (counted as dropped, one log line a page). The rest: their video's page (`webapp.video-detail` → `locationCreated`, where it was made) must say `BR` (the lead's country then reads "Brazil"); a video that doesn't say passes only on a clear tag. A Portuguese video from Portugal is dropped | The profile page (`webapp.user-detail`: bio, bio link, counts), the embed page (3 newest videos). TikTok's "please wait" proof of work is answered. TikTok sometimes sends the profile page without `webapp.user-detail` for a while after many reads (a missing account still gets one, statusCode 10221): the profile is then read from the embed page (bio, rounded counts, newest videos; no bio link or video count) | Nothing |
| Instagram | `lib/instagram.ts`, on the app API (`i.instagram.com`, the Android app's UA and app id, the session as an `Authorization: Bearer IGT:2:` token): the search page's `TopSerpQuery` (GraphQL) for the term exactly as typed (a `#tag` only when the user typed `#`), paged by `end_cursor`; the authors of its reels (a page's posts only when it has no reel). Account search is gone. One throttle: ≥2.5 s between any two calls; a 429 waits 60 s once, then the search stops | `users/<name>/usernameinfo` (bio, bio links, public email), `feed/user/<id>` (3 newest reels) | The user's Instagram session: one pasted in Collector › Instagram (`sessionid=…; ds_user_id=…`, and `mid`), kept in `<data>/collector/sessions.json` (0600), never shown or logged; else Hub's Instagram (Settings › Connections › Instagram: the sign-in imported from the browser), which the Well then shows as "Instagram: @x" with "Settings › Connections" instead of Remove |

Example, "dress to impress", Last upload 30 days (Nov 2026): YouTube @callmehhaley, @karenevans_; TikTok @chicobentodti,
@diasprodti; Instagram @sornbae_dti, @elliadti.

## What every lead gets

- **Never twice** (also: everyone in Persons › SpokPay and Persons › Neobux and in every other Persons place Collector has sent a lead to,
  `contacted.place`): each lead's keys (`<platform>:<id>`, `<platform>:@handle`, the profiles their links point at on the
  other platforms, their email) go into a ledger (`seen` in state.json) that Restrict and Remove keep. A run skips anyone
  in it, and anyone already in Persons › SpokPay or Neobux or in a place Collector sent to (their emails and profile links). A creator found on a second
  platform whose links point at one already collected is linked to them instead of kept twice.
- **Links** (`lib/links.ts`, `lib/enrich.ts`): every URL of the bio and the platform's own link list, then every
  link-in-bio page they use (Linktree's JSON; any other page's outbound links). Kept in the record (and the export),
  not shown on the card.
- **Email** with its source: the bio, a link-in-bio page, Instagram's public business email, or their own website. A
  business-looking one wins. Typed by hand ("typed") it is never replaced. YouTube's own business email sits behind a
  sign-in and a captcha: not read.
- **The 3 newest videos**: URL, title, thumbnail; pictures and thumbnails are cached in `avatars/` when the lead is
  kept (TikTok's and Instagram's image links expire), one at a time behind the others (a CRM import queues hundreds).
  An opening detail's picture and thumbnails go first: `POST fill` (named from when it also read the profile: it reads
  nothing now) fetches the missing ones itself (8 s at most) before it answers, and the PC's open detail is read again when more pictures come in.
- **Send message** (the detail's Reach, the card's Reach icon): Persons' composer as a dialog (the phone: a screen).
  The templates on the left: SpokPay's (the SpokPay CRM's outreach emails, named "SpokPay · Sem loja", "SpokPay ·
  Loja parceira", "SpokPay · Site para a loja"), the user's own from `templates.json` in its order, then Blank
  (`{name}` / `{handle}` filled). There is no default template: it opens on the one picked last, else on none (an empty
  message) until one is picked. On the right a composer
  card: **To** on top, a destination picker (a menu: every connection of the Persons place picked, Email (Gmail), WhatsApp,
  Discord, Instagram, each with who they are there — their email, number, the Reach's Discord ID or Instagram handle —
  and the account it goes from, or why it can't: not signed in, or "Persons › SpokPay has no Discord: add one there")
  and the address beside it (editable), then the Subject (email only), the message, and "From igor@… · SpokPay Gmail"
  with Send… at the bottom; under the card **Add to Persons ›** and a menu of Persons' places, read from Persons' data
  as its sidebar has them (each store, e.g. Robux Paradise, then SpokPay, Neobux, Personal; the phone: chips under
  the message). The place decides the To channels: Persons ties connections to sections (Stores Gmail, SpokPay
  Gmail…; Personal also talks through the Stores Discord and WhatsApp), so To lists that place's section's connections
  and "From …" names it ("From lojas@… · Stores Gmail"); another place keeps the kind of channel, To and the text. A
  second step asks "Send it?" (Back / Send now). Another destination keeps what was
  written; another template fills it again. It **remembers** the template and the channel (the connection, so its
  account too) picked last, in state.json's settings (`lastTemplate`, `lastChannel`: the PC and the phone share them;
  `compose?…&remember=1` when the user picked, and every send): it opens on that template (while it exists) and that
  channel when the lead has a valid address there (another place's connection: the same kind there), and the Persons
  place picked last (`lastPlace`; SpokPay when it's gone or never picked, and for an older phone's "creators"). A **default** account of a kind wins over the
  channel picked last and over the first signed in: Collector's own (Settings › Connections), else the picked place's
  (Persons › Neobux's default Gmail; a store's own, else the Stores section's: the registry's `resolve`, marked
  `placeDefault` by `persons-bridge.ts` `channels(section, place)`), signed in or not (it says why). A channel picked in
  the composer wins over both. A Reach icon clicked in the detail (or the card's Reach icon) wins:
  its channel (that kind's default), To filled with its value. Otherwise the saved Reach's channel, else the first that can send to someone. Sends go through Persons (`persons-bridge.ts`): the lead becomes
  (or joins) a person in the place picked (a store's people, or the SpokPay / Neobux / Personal list, made when
  missing) with that identifier (email, WhatsApp number, Discord ID, Instagram @handle: no
  lookup; an Instagram lead's own id is kept with it). Instagram sends go through Hub's Instagram (Settings ›
  Connections) and only into a conversation the account already wrote in: anyone else is refused ("You haven't messaged
  @x on Instagram yet"), never a new thread and the message is in that chat; a
  Discord ID or Instagram handle sent to becomes their Reach when they have none. A send from a lead's detail moves the
  detail on to the lead that was after it in its list (the one right after, though the lead sent to has just left
  Available or Approved for Sent: `leadAfterSend`), or closes it after the last one; a detail not opened from a list
  stays on the lead (the phone: the same, back to the list at its end).
- **A send that fails** (paced, refused, signed out, not found, 30 emails a day reached, an account Collector wasn't
  given) sends nothing past any of those rules, and still moves the lead to Sent ("Discord · not sent · 1 Dec 2026";
  "may not have been sent" when nobody knows; the detail says why, over Send message) and makes or joins the person in
  the place picked. The message waits in their chat as a failed one (Retry, Dismiss; `PersonsService.holdFailed` when
  it couldn't even be tried; kept through a restart in Persons' `outgoing.json`, except ones with files); someone whose
  username wasn't found is there by it, with no id. It's also kept on the lead (`contacted.unsent`): Send message opens
  on it again, except one that may have gone and is in their chat (the composer then says so). Trying the same message
  again replaces the failed one in the chat. A later send that goes, from either place, clears it all; a failure never
  replaces a message that went. Only a mistake in the form (nothing in To, a bad address, an empty message, a place or
  channel that's gone, a message sent moments ago) keeps the composer open and changes nothing. `POST send` answers
  200 `{ok: false, recorded: true, error, notice}` to a client that sends `recorded: true`, a 409 to an older one.
- **To opens on the lead's own contact** (`composeChannel` in engine.ts): the channel picked last when the lead has
  someone valid there; else their best way of contact that can send, in the card's order (Reach first), with its value
  in To (a Discord contact found as a username counts: Send passes it to Persons, which finds its user ID among
  whom that Discord account already knows, "No Discord user @x found" when it can't; an invite is nobody to write to); a lead with no contact at all
  opens on the channel picked last; one whose contacts can't send yet still opens on the best one, with its value and
  why. Picking another channel fills To with their contact there, when they have one.
- **A template sends to a Persons place** (`Template.place` in templates.json; `templatePlace`): SpokPay's go to
  SpokPay, Blank to none; a template saved before places were linked takes the place named like it once ("Robux
  Paradise" → Stores › Robux Paradise, "Neobux" → Neobux), kept in templates.json from then on; the user's own
  otherwise none. Picking one (`compose?…&bytemplate=1`) moves Add to Persons › to its place (one without a place
  leaves it); the user can still pick another place after. The composer opening on the template picked last opens on
  its place. Save as template stores the place picked with the template (an edit without a place keeps its own). The CRM's guard: no second send to the same
  person within 2 minutes (no daily cap: sends go out however many went in the last 24 h).
  `HUB_COLLECTOR_SEND=fake` records instead of sending (its fake Persons has Gmail, WhatsApp, Discord and a signed-out
  Instagram).

**Add by link** (`POST v1/collector/add {url, email?}`, `addByUrl` in engine.ts; no button, for agents and `hub api`): a
YouTube channel by its link (`/@handle`, `/channel/UC…`, `/c/x`, `/user/x`, any of its tabs; `ytChannelPath`, then the
page read once for its id, `YouTube.channelId`) is read as a run reads one (About, the 3 newest videos, the links' pages
for contacts, the partnership check; no last-upload window) and goes into Available, `discovered_via` "Added by hand",
`email` kept as typed. Answers the lead's detail with `existed` (a channel already a lead isn't read again; a typed email
is set on it). 400 for a link that isn't a channel's, a bad email or a failed read; 409 when the never-twice ledger or
Persons already has them, as a run would skip them. TikTok and Instagram links aren't taken.

**SpokPay CRM import** (`POST v1/collector/import-crm {status?}`, default "Has Contact"; `lib/crm.ts`): the CRM's
creators in that status, read-only through its board's public Convex queries (`creators:listCreatorStatuses`,
`creators:listCreators` on combative-wildcat-45), become Available leads with the detail's fields (bio, counts, links, the
search term, the Reach; an email Reach is their email, kept as typed). Idempotent: a lead already here by its id is only
completed (nothing typed replaced, Restricted stays Restricted); one whose id or handle another lead has is left out.
Every key goes into the never-twice ledger. Their newest videos (the CRM keeps those behind a sign-in) and anything else
missing are then read one lead at a time through the usual fill (1.2 s apart; Instagram 2.5 s).

## Update

`POST update {list}` (`lib/update.ts` the jobs and pools, `lib/refresh.ts` what's kept, `updateLead` in engine.ts the
read). Each of the six pages has its own job; Stop (the same button, `update-stop`) ends only that one, and drops its
reads going on. The leads are the list's when it started: one that moves list meanwhile is still updated, a removed one
is left out.

- **Read**: the profile (name, handle, profile link, bio, links, counts, YouTube's country), the newest 3 videos, the
  link-in-bio pages (their own site too only when no email is known), the picture (downloaded each time) and the new
  thumbnails. The same readers as runs and fills. YouTube and Instagram with `strict`: a refusal of any request throws,
  so it isn't hidden by a fallback (Instagram's crawler page). TikTok exactly as a run reads a new creator (not strict:
  the profile page, its embed page for the videos, or for everything when the page comes without the account; a
  refused embed leaves the profile without its videos).
- **At once**: the platforms side by side; YouTube 5 leads, TikTok 2, Instagram 1 (`READ_POOL`), shared by the five
  pages (they take turns) and a CRM import's fills (`ReadGate`, first come first served). Profile reads: YouTube 5 at once,
  starting at least 350 ms apart; TikTok one at a time with a run's 1.2 s pause after each (`READ_AT_ONCE`,
  `READ_REST_MS`; its two leads take turns, one's link pages and pictures while the other reads: two TikTok reads at
  once had its WAF answer the second 403 while the first solved its challenge); Instagram keeps 2.5 s between any two
  calls. Link pages and sites: one at a time
  per host, 0.7 s apart. A lead in two updates is read once. A search goes first: that platform's leads wait for it, and
  it waits for the reads going on there.
- **Kept**: into the lead as it is by then, so an approval, a send, an edit or a removal made during the read holds; an
  update never changes a lead's list. Edit's fields (`edited`: recorded since Edit exists, so older leads need nothing),
  typed contacts, emails and numbers, the Reach, the note and the partnership stay. A field that comes empty stays as it
  was; links, contacts and (with fewer than 3 read) videos are added to, never emptied. A found email or number no longer
  shown makes way for one that is and stays a contact, unless a message went to it. The old handle and email stay in the
  never-twice ledger. Edit's Save sends only the fields changed in it, so one an update renewed meanwhile isn't
  taken for a typed one.
- **Pictures**: one that can't be had (or isn't a picture) never replaces the old one. Another picture at the same
  address gets a new id for the phone (`avatar_rev`, after the key in `avatarId`; never exported). Files no lead uses
  any more are deleted once state.json is saved.
- **Partnerships** are checked from the same read (bio, link pages, newest videos; nothing more is asked), as in
  "Partnerships"; one set by hand stays.
- **Failed** (the lead stays as it was, the reason on its card): Not found (gone, or a TikTok or Instagram account
  renamed: those are only read by handle), Private, "Their handle is another account now" (another id), a read error. When
  only the videos, or all but them, could be read, that part is kept and the card says so.
- **A platform stops alone**, its other leads "not reached" (a read waiting for its turn there doesn't begin), when:
  YouTube refuses a read (it then rests a day, as after a check's refusal, and Update respects any rest already on:
  "resting until 14:20"); Instagram refuses (a 429 is waited out 60 s, once); 5 reads in a row fail (no rest: TikTok's
  refusals count here, as in a run, and a TikTok rest a check left doesn't stop Update); or there's no Instagram
  sign-in (Settings › Connections › Instagram, or a session in Collector › Instagram).
- **Shown**: under the filter, "Updating 42 of 166 · 3 failed", each platform's count (and what it waits for) and a thin
  bar; then "Updated 160 of 166 · 6 failed · 14:32" and the platforms that stopped, until dismissed
  (`update-dismiss`) or the next update. **Retry failed** (**Continue** when some weren't reached) is `{again: true}`:
  the same update, only the leads not updated. A mark on each card (the PC: its corner; the phone: the picture's):
  queued, updating, updated, failed (its tip, or a tap, says why). While one goes the PC and the phone read only
  `GET updates?since=<seq>` (the progress and the cards updated since) and keep the list, its order (the new counts
  sort it once no list is updating), filter and place; an open detail is read again in place.
- **Restarts**: the jobs are in state.json (`updates`) with the leads, saved together every 5 s at most. 5 s after Hub
  starts they go on with the leads left; after 3 restarts in a row with no lead done one ends as "Stopped at 42 of 166:
  Hub restarted" (Continue goes on).
- **The daily update** (`dailyUpdate` in engine.ts): every page's Update at once (Available, Approved, Big Dogs, Sent,
  No Contact, Restricted), exactly what each page's Update button does, once a day; a log line "Daily update: updating
  …". When it last began is kept in state.json (`dailyUpdateAt`): 2 minutes after Hub starts (after the cut updates
  went on) it begins if a day has gone by since, else a timer waits for the rest of the day. A page updating already
  then is left as it is. Not when Collector is offline (the rig, a PC that isn't the one with the leads). The page
  buttons stay. It replaced the one-time background partnership check of older YouTube leads and the read on opening a
  detail (2026-12-14).

## Partnerships

Whether a creator promotes a store or a brand now, and which (`lib/partnerships.ts`: explicit rules, no AI, nothing
fetched there). Kept in the lead's own `partnership` field (never in `note`, never exported): `auto` (the last check
worth keeping: partners, coupon / ref, evidence, when, what was read and what couldn't be), `manual` (what the user
set: `POST v1/collector/partnership {id, value: yes|none|auto, name?}`; it wins, no check touches it, "set by you") and
`tried_at` / `tried_rules` / `tried_error`. A card has a mark only for Found (tinted, "Partner: Rox Store") and Possible
(outlined, "Possible partner: …"); the filter box matches partners' names.

- **Partner** (found): a coupon code (a bare "código" only with the creator's name in it beside a link out); a referral
  link to a store's or app's site (`ref=`, `invitation_code=`…, after a `#` too, a `/promotion` page, or any parameter whose value has the creator's
  name in it, searches and profile pages aside); cheap Robux (or a Robux store's name) with a
  store's name, site or labelled Discord; "patrocinado por X"; "parceria com X" when X is a store or comes with a code
  or a store's link. The name is one written there, else the domain, else "Unknown store": never made up.
- **Possible partner**: may be their own shop (its name or address has theirs), a store's link with no sign of a deal,
  "parceria com X" that may be another creator, cheap Robux at a Discord that isn't named, their own page on a creators' site (bloxcreator.com, rocute.com.br: a
  company they send people to, but no sign of a deal), an official influencer's or ambassador's role, a video chapter named "Publi", #publi / #ad that names nobody, cheap Robux that names nobody.
- **None found**: the bio, the links, every link-in-bio page and the videos were all read, with no sign. Never "no
  partnership" (private deals can't be seen; only the user can set "No partner"). **Not fully checked**: nothing found
  but something couldn't be read. **Not checked**: no read worked. A partial check never replaces one that knew more, and a "none" over
  14 days old (or from older rules) reads "Not checked · not since …" until it's checked again.
- **Never evidence**: "contato para parcerias" and agencies' emails, denials ("NÃO divulgo…": that line is left out),
  star / creator codes, game codes, Roblox's own links, marketplaces' and course sites' links and coupons, donations,
  link tools.
- **Current**: in the live bio or links when checked, or in a video of the last **60 days** (`PARTNERSHIP_DAYS`). Video
  evidence stops counting when it gets older than that, also in a check already kept.
- **What's read**: the live profile, not the stored one (typed bios and links aren't used; a check changes nothing but
  the partnership). YouTube: the channel's feed (its 15 newest videos with whole descriptions) and About. TikTok: the
  profile and embed pages (about 10 captions); from the embed page alone the bio link isn't read. Instagram: only what
  a run or a fill reads anyway (3 captions). Then up to 3 link-in-bio pages. Never a store's site, a short link or a
  Discord invite; enrich's search for an email skips referral links too.
- **Paid-promotion flags aren't used**: YouTube's `paidContentOverlay` was on none of the 7 watch pages read (3 whose
  description has a partner, 3 from a channel known for disclosing ads), TikTok's `isAd` was only ever false (2 videos),
  and both would cost a page per video.
- **When**: a run's new leads (nothing more is read); every lead an Update reads (a page's, or the daily update: from
  that same read, so every page's leads are checked at least once a day); and a CRM import's fill, when unchecked, not
  fully checked or older than 14 days. Opening a detail checks nothing. A 429, 403 or captcha rests YouTube for 24 h,
  kept through restarts (`partnershipSweep.rest` in state.json; Update stops there meanwhile, "resting until …"; the
  user's runs go on). A refusal met outside Hub is told with
  `POST v1/collector/partnership-rest {platform, until, why}` (24 h ahead at most). A link-page
  host that refuses isn't asked again by the checks until Hub restarts. `PARTNERSHIP_RULES` goes up when the rules
  change: those leads are then checked again.

## Discord usernames

A Discord user ID can't be added as a friend, a username can. A lead keeps its IDs as they are (what a send, the
sent-message matching and the export's `reach_value` use) and, beside them, `discord_names` (ID → username,
`lib/discord-names.ts`; never exported). Where an ID has a username, the engine gives the PC and the phone that username
instead: the card's contact (a click copies it, as any username; an ID alone still opens its page), the Reach field,
Send message's To, "Sent a Discord message … to". Saving or sending to the shown username keeps and uses its ID
(`typedDiscord`: only for an ID the lead has now); any other text is as typed. An ID with no username shows as the ID.
Never guessed from a handle, a bio or a display name. A legacy name keeps its discriminator ("Ana#0420"); a
"deleted_user…" is unresolved. The filter box finds the username, not the ID behind it.

`POST v1/collector/discord-names` fills in the ones **Persons already has**, and answers as the import below does.
Nothing is asked of Discord, and no account is used. Hub no longer looks usernames up there: `GET` (state.json's
`discordNames`) is the record of the last run that did.

`POST v1/collector/discord-names/import` with `{"names": {"<user ID>": "<username>"}}` keeps usernames found elsewhere.
No network, and only `discord_names` changes, for IDs a lead has in its Reach or contacts. A username is a current one
("ana.b") or a legacy one with its discriminator ("Ana B#0420"), never "deleted_user…". It's saved before it answers
`{saved, unchanged, skipped, conflicts}`: `unchanged` already had that username; `skipped` says why (a bad ID or
username, no lead has the ID); a different username already saved is never overwritten (`conflicts`, with the saved
one). 400 for a bad body, 500 when it can't be saved (nothing is kept then). `GET
discord-names` stays the last lookup run's record: imported names aren't in it.

Records are the userscript's field for field (`lib/types.ts` `CreatorRecord`) plus Hub's own (`email_source`,
`email_manual`, `found_video`, `restricted`, `nocontact` (ISO: when moved to No Contact), `bigdogs` (ISO: when moved to
Big Dogs), `bigdogs_routed` (ISO: when the 900k rule routed it, once), `small_routed` (ISO: when the under-250 rule restricted it,
or it was unrestricted by hand), `contacted` (the last message, or
a mark by hand: `manual`, `before`), `approved` {at, to: "list" | "neobux" ("persons", Persons › Creators until that list went, reads as "list"), person}, `note`, `contacted`, `reach`,
`whatsapp_manual`, `edited`, `filled_at`, `imported_from`, `partnership`, `discord_names`, `avatar_rev`); `settings.approveTo` and `note` are kept from the
removed Approve to and Quick note (harmless; the routes still take them). Older state.json files load as they are; the old daily
update's state and each record's history are dropped.

**Runs at once** (engine.ts `start`): at most **one run per platform** at a time, so a YouTube, a TikTok and an
Instagram run can go together but never two on one platform: each site is read at the pace one run reads it, as
before. Each run keeps its own term, target, Last upload, counts (`found` = its own new leads, the target counts only
those), `ids`, `line` and stop flag; each one that ends counts one on the tab and notifies. No lead is kept twice:
`add` checks the never-twice ledger and pushes the lead in one synchronous step, so a person both runs find at once is
kept by the first and linked by the second. Big Dogs and the under-250 rule apply on every capture, whichever run.
state.json: `active` `{youtube?, tiktok?, instagram?}` the runs going (absent: none); `run` the last one started (once it
ends while others go on: the newest of those), kept for older clients. A restart cuts each one (`Interrupted: Hub
restarted.`, recorded in `runs`); a file from before has only `run` and loads as it did. API:

- `POST v1/collector/start {platform, query, target?, gapDays?}`: a run with these, the settings untouched (a script
  starts one per platform without racing on the shared settings); target 0 = all, gapDays one of 7, 14, 30, 90, 0. No
  `platform` (the window's Collect, `{query?, target?}` or `{}`): the fields given are saved to the settings and the run
  is the settings'. 409 with why when that platform has a run going ("A YouTube run is already going."), or as before
  (no term, Instagram without a session, offline); 400 for an unknown platform or gapDays. Answers the view.
- `POST v1/collector/stop {platform}` stops that platform's run (the others go on); no body (or `{}`): every run. It
  answers once they've ended, with the view.
- `GET v1/collector` (and `?lean=1`): `active: [{id: "run-<startedAt>", running, label, platform, query, found, target,
  known, line, status, ids, elapsed}]`, the runs going, oldest first (`[]` none); `run` the same shape (the last one);
  `history` shows each one going on top. A run that ended: in `runs`/`history` (`outcome`), and in `run` until another
  starts.

**Runs** (`lib/history.ts`): each run is recorded in state.json's `runs` (oldest first, the newest 1000) when it ends:
`{id: "run-<startedAt>", platform, query, gapDays, target, startedAt, endedAt, found, known, ids, outcome, error?}`,
outcome one of done (the target in), exhausted (no more for the term), none (nobody new), stopped, failed (with the
error), interrupted (cut by Hub closing or a restart; recorded at the next start). The view (`GET v1/collector`)
carries `history`: days `{key, label, runs: [{id, time, query, platform, platformKey, line, note, tone, running, ids,
found}]}`, the run going now on top. A state.json from before History gets its runs rebuilt once (when it has no
`runs`): the saved last run as it was, and every other lead a run found (not one imported from the CRM) grouped by
platform and search term (`discovered_via`), a new run wherever two were captured more than an hour apart
(`backfilled: true`: no settings, counts of passed-over creators or stop reason).

## Its own thread (2026-12-14)

Hub is one process: the window, Projects' engine, Persons' connections and every tab share one event loop. Collector's
engine runs in a Worker of its own (`host.ts` starts `worker.ts`; `thread.ts` is what goes between them): its searches,
its state.json (6 MB with 2,241 leads: parsed at start, written at most every 5 s unless flushed), the views it builds
and the pictures it fetches never hold up the window, Projects or Persons, and their work doesn't hold it up. Every
`v1/collector` call goes to it unchanged; Persons stays on the main thread and answers Collector's synchronous calls
over a MessagePort (the worker waits on a SharedArrayBuffer flag, ~0.1 ms); `GET avatar` (files and sharp) is answered
on the main thread. A worker that can't start or keeps ending runs the engine on the main thread as before (logged);
`HUB_COLLECTOR_THREAD=0` forces that. Bundles carry `worker.ts` bundled on its own as text (`scripts/build.ts`,
`workersrc.ts`). Measured before (2026-12-14): Hub's journal had 978 main-thread stalls in 6 h, up to 11 s; a view of
the 2,241 leads took 105-220 ms of the main thread when nothing had changed, 0.5-2.9 s every minute; with 2,000 leads,
the same calls delay the main thread's timers by ≤55 ms on the thread against ~2 s on the main thread
(`test/thread.test.ts`).

## The phone on 3G/4G

Measured on 2026-12-05 (1006 leads): the phone's list (`GET v1/collector`) was 2.3 MB (355 KB gzipped), read whole
each time the tab opened (nothing kept on the phone) and again as the answer to every change (Approve, Reject…), and
building it took ~240 ms of Hub's main thread each time. Pictures came whole in base64 (median 25 KB, a tenth over
190 KB, some 4 MB), and the detail asked for them again at its own sizes. Now:

- **Rows built once** (`phoneview.ts` RowMemo): a lead's row is built again only when the lead, its pictures on disk or
  the hour changed (what a row says of time is in days), and the whole list is kept while nothing changed: a view
  takes 2-10 ms.
- **Only what changed** (`phoneview.ts` PhoneViews, the phone's `CollectorSync.java`): the phone asks
  `GET v1/collector?lean=1&have=<tag>` and sends its changes as `POST v1/collector/<route>?lean=1&have=<tag>`. `lean`
  drops the PC's file paths; with the tag of the view it has, the answer is `{same, tag}` when nothing changed, else
  `{…the view without creators, tag, base, rows: the changed rows, order?: every id when the order moved, history?: when
  it changed}` (one Approve ~3 KB gzipped). A tag the PC doesn't remember (the last 24 it gave, lost at a restart) gets
  `{…, tag, creators}`, the whole list. Without `lean=1` (an older phone, `hub api`) the answers are as before. The
  PC's window asks the same way with `delta=1` (its rows whole, with the picture paths on the PC).
- **Shown at once**: the phone keeps its last view in memory (the tab opens on it) and on disk (NetCache
  `/v1/collector`, after the app was closed too), and refreshes it in the background. A lead's detail
  (`GET v1/collector/creator`) is kept on disk too (the newest 400), shown at once, then read again; the details of the
  leads on screen are fetched once the list stops scrolling, and the next lead's in a review as soon as one shows.
- **Pictures at their size** (`sized.ts`): `GET v1/collector/avatar?id=…&max=N` gives the picture at most N px (JPEG,
  WebP with transparency; one already that small as it is), resized once and kept in `avatars-sized/` (200 MB, oldest
  first; made again when the picture is newer). The phone asks for two sizes only, 256 for a lead's picture and 512 for
  a video's thumbnail (`CollectorRows.bucket`), so the card and the detail share one download (average 94 KB → 13 / 24
  KB), and keeps what came on its disk (`Thumbs`, `collector-pics/`, 256 MB, least recently used first). Only the
  pictures on screen load (four at once), and the next 6 cards' pictures are fetched ahead while the list scrolls.

Data: `<hub data>/collector/state.json` (settings, leads, the ledger, the last run with its leads' ids, every run
(History), a log),
`templates.json`, `sessions.json`, `avatars/`, `avatars-sized/` (the phone's sizes, made again when missing). A run doesn't survive a restart (it's marked "Interrupted").
`HUB_COLLECTOR_DIR` points at another folder, `HUB_COLLECTOR_OFFLINE=1` fetches nothing (the screenshot rigs;
`ts/rig/collector-fixture.ts` writes made-up data).

Checks: `bun test tabs/collector packages/ui/test/collectorview.test.ts`; `bun ts/rig/collector-fixture.ts <dir>` then
`scripts/shot --empty --view tab:collector --env HUB_COLLECTOR_DIR=<dir> --env HUB_COLLECTOR_OFFLINE=1`
(`collector-fixture.ts <dir> updating|updated`: with Available's update going or ended;
`HUB_COLLECTOR_SHOT_PAGE=available|bigdogs|nocontact|restricted|history` opens that view, `HUB_COLLECTOR_SHOT_RUN=1` History's newest
run that found someone, `HUB_COLLECTOR_SHOT_SEND=1` the Send dialog,
`HUB_COLLECTOR_SHOT_DETAIL=N` the Nth lead's detail of that view, with `HUB_COLLECTOR_SHOT_MARK=1` its Mark as sent
dialog); `scripts/boat/phoneshot --screen collector` (also `collector-available`, `collector-sent`, `collector-restricted`,
`collector-history`, `collector-history-run`, `collector-send`, `collector-detail`, `collector-detail:<id>[@Their_name]`).
