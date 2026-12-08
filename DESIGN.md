# Hub's design system

One look for Hub's tabs (Projects, Persons, Routine, Collector) on the PC (Slint) and on Android (Java views). Each tab
stays its own "app" with its own data and screens. They share the frame, the tokens and the components, so a
sidebar, a row, a header, a card, a button or a dialog reads the same in every tab.

**Reference look: Projects.** Projects' sidebar and chat were the most finished UI. Persons and Routine take its
metrics, and the shared parts were extended only where they needed more (avatars, presence, unread pills, chips).

| Where | Desktop (Slint) | Android |
| --- | --- | --- |
| Colours | `ts/packages/ui/slint/theme.slint` (generated from `src/theme.ts`) | `Ui.java` palette (`theme()`) |
| Sizes, type, states | `slint/ds-tokens.slint` (`Ds`) | `Ds.java` (constants) |
| Base widgets | `slint/widgets.slint` (Btn, Input, SearchField, PopoverFrame, MenuItem, Badge, Card, Empty, Toggle…) | `Ui.java` (text, icon, button, input, card, cardRow, listRow…) |
| List parts | `slint/ds-list.slint` | `Ds.java` |
| Brand logos | `slint/brands.slint` (BrandMark, ChannelMark) | `BrandMark.java` (paths in `BrandPaths.java`) |
| Surfaces, controls | `slint/ds-surface.slint` | `Ds.java` |
| One import | `slint/ds.slint` re-exports all of the above | `Ds` + `Ui` |

A tab's own file builds its pages from these and doesn't draw its own row, section head, dialog, menu, chip or toast.
A new shared need goes into `ds-*.slint` / `Ds.java` first and is then used by the tab.

## Audit: what each tab used before

| Block | Projects (reference) | Persons (before) | Routine (before) | Unified |
| --- | --- | --- | --- | --- |
| Tab switcher | in the sidebar's header (icons); since fork's 81cf8de5 a labelled tab row across the window | TabFrame's top row (labelled) | TabFrame's top row | **The window's tab row** (`tabs.slint` AppTabs, 46px), the same in every tab |
| Sidebar frame | bg200, 1px border, 11/13px padding, 256px | bg200, right hairline, 264px | none: sections as pills over the page | **SideSurface** + **SideHead**, 256px (`Ds.side-w`), in all three tabs |
| Sidebar header row | hide, tabs, refresh, search (28px ghost icon buttons) | none | none | **SideHead**: hide on the left (every tab; Ctrl+B), the tab's ghost icon buttons on the right |
| Section head | "PROJECTS": 11px/500, 0.6 spacing, gray-800, 18px | "STORES": 11px/600, 0.4 spacing, subtle, chevron, dot, blue pill, + | none | **SectionHead**: Projects' caps; optional fold chevron, status dot, blue count pill, + (a 22px ghost Btn); a folding head is one click / hover target across the row (pointer, accent fill) except its + |
| List row | ProjectRow / ThreadRow: 32 (34 head, 46 two-line), radius 6, accent on hover and selected, chevron 0..22, 16px lead at 22 (8 unfolded), title 14px at 46 (32), meta 12.5px gray-800 | PersonRow 30/38/52, gray-100 hover, 13px titles, 10.5px meta, avatars 22–36 | section pills 40px, radius 8 | **ListRow** on Projects' metrics: avatars 22 (one line) / 28 (two lines), second line 11.5px, unread CountPill and meta on the right, marks (channel, crown…) after the title |
| Lead mark | 16px letter square (radius 4, gray-300/400) or the project's picture | store picture 20px (radius 5) or a 9px colour dot | glyphs 16px | **LeadLetter** (picture, else letter on gray, or on a store's colour), **Avatar** (photo / initials, presence), a glyph, or a dot |
| Fold | chevron 12px gray-800 at x 5, hover fg | chevron 11–12px in-line | n/a | the same chevron in ListRow and SectionHead |
| Settled fold | "Settled (N)", hairline to the edge, chevron up/down | "› Settled (N)" 11.5px | n/a | **FoldBar** (Projects') |
| Counts / badges | gray mono numbers, StatusView words | Pill 16px (ink or blue) | n/a | **CountPill** (ink: unread on a row; blue: a section's total), meta numbers 12.5px gray-800 |
| Status dots | 6px amber / blue (LeadMark) | 7px Discord colours | n/a | **StatusDot**, tones via `Ds.tone()` / `Ds.tone-dot()` (green, amber, red, blue, muted) |
| Page header bar | chat TopBar 46px, hairline | chat header 56px (36px avatar) | none | **PageBar** 46px + 1px line, the one header of every page (Projects' TopBar is built on it): padding 18/10, 8 top and bottom, ShowSideBtn first while the sidebar is hidden, breadcrumb `icon section / title sub` at 14px; a person's chat: 28px avatar, 14px name |
| Page title | Settings 24px | "All people" 18px/600 | Title 24px/700 | **PageHead** 20px/600, −0.4 spacing, sub 13px subtle, actions on the right |
| Detail panel | team panel (now a floating card) | Panel 340px, top bar 44px, sections 11px caps | n/a | **PanelSurface** 340px, 46px top bar (in line with PageBar), **PanelSection** (caps title + small ghost action) |
| Cards | `Card` (bg100, border, radius 8) | upload cards radius 6 | `Card` | `Card`; thumbnails radius 6 |
| Buttons | `Btn` (primary, outline, ghost, ghost-muted, destructive; normal/sm/xs/icon sizes) | `Btn` + a custom + square | `Btn` + IconBtn (round 32) | **Btn** everywhere; icon buttons are `Btn` icon-xs/icon-sm ghost-muted (radius 6) |
| Chips | n/a | f-chips 26px blue when on; account chip 26px gray-100 | Chip 32px (gray-1000 when on), segment pills 30px | **Chip** 32px (sm 26px), gray-200 → primary fill when on, red when danger |
| Inputs | `Input` 36px, `SearchField` | `Input`, `SearchField` in a framed box, custom notes box | `Input` | `Input` (an optional quiet `prefix` / `suffix` unit inside: "R$", "%"), `SearchField`, **TextBox** (multi-line, same frame), **Field** (label + input, the same `prefix` / `suffix`), **FieldLabel**; **Segmented** (a few choices as one 36px box, the picked one raised: Week \| Month); **ChoiceCard** (a type to pick, side by side: glyph, label, one line; the picked one has the strong border and raised fill) |
| Composer | Composer (radius 12) | own composer (radius 10) | Coach input row | Persons keeps its own (AI toggle, subject) on the radius-xl frame, with the shared attachments (below) |
| Menus | PopoverFrame + MenuItem / MenuLabel / MenuSeparator | own Menu (gray-100 in dark, 30/40px rows) | n/a | **MenuPanel** + MenuItem (now with `danger`) / MenuLabel / MenuSeparator; channel marks in the icon's place |
| Dialogs | app.slint: scrim, radius 12, 25px padding, 20px title, × in the corner, Cancel + primary | own Dialog (16px title, 20px padding) | Sheet (radius 14, 17px title, round close) | **DialogFrame** (app.slint's) + **DialogActions** |
| Toast | PopoverFrame over the bottom edge, 14px, xs Btn | an inverted dark pill | n/a | **Toast** (Projects') |
| Empty states | `Empty` (40px tile, 16px title, desc, primary action) | a centred line | Muted text in a card | `Empty` for empty lists; **Hint** / **Muted** for one-line notes; **Dashed** (a dashed 1px frame) around a section's "nothing yet" note |
| Spinner | `Spinner` | `Spinner` | "Loading…" text | `Spinner` |

## Tokens (`Ds`, `ds-tokens.slint`)

- **Spacing**: 2, 4, 6, 8, 10, 12, 16, 20, 24 (`sp1`…`sp9`).
- **Radii**: 4 tags and small marks, 6 rows and buttons (`radius-md`), 8 cards and popovers (`radius-lg`), 12 dialogs
  and the composer (`radius-xl`); pills are height / 2.
- **Type**: 11 caps heads (500, 0.6px spacing, gray-800) · 11.5 a row's second line · 12.5 a row's meta · 13 notes
  and descriptions · 14 body (row titles, buttons, inputs) · 15 card titles · 20 page and dialog titles (600, −0.4) ·
  24 big numbers. Fonts: Geist, Geist Mono for numbers that line up, Lucide for icons.
- **Icons**: 12 (row marks), 14 (row and menu glyphs), 16 (buttons), 24 (empty states).
- **Brand marks**: TikTok, Instagram, WhatsApp, YouTube, Discord, Gmail, Twitch and X are always their real logo, never
  a letter, a character or a lookalike, drawn only by **BrandMark** (simple-icons' paths, centred in a square, the
  shape kept, no tile behind it unless the place has its tint). In its own colours: YouTube red with a white play,
  Instagram's gradient, TikTok's note (white on dark, black on light) over its cyan and red copies. `mono` + `ink` (the
  phone: an ink) is the one-colour version for off, disabled or not connected. "email" is the mail glyph, anything
  else a globe. **ChannelMark** is BrandMark for a conversation's channel (nothing for an unknown one).
- **Rows**: 32 one line, 34 head row, 46 two lines. Lead column: chevron 0..22, lead mark at 22 (8 without a fold),
  title at 46 (32). Indent 16px per level.
- **Frames**: sidebar 256px (Persons and Routine take Projects' resizable width, so the header's buttons line up),
  padding 11 (13 at the top), header row 28, first row 7px under it (`side-list-top`); page bar 46; detail panel 340; a page's column
  at most 680px with 24px sides.
- **States**: hover = selected = `Theme.accent` on rows; pressed toggles use `Btn.pressed`; disabled is 50% opacity.
- **Tones**: `Ds.tone(t)` (text) and `Ds.tone-dot(t)` (dots) for green / amber (yellow) / red / blue / muted, from
  Theme's scales. Presence keeps Discord's own colours (online, idle, dnd, offline).

## Layout rules (every tab)

1. The window's tab row on top (Projects | Persons | Routine), from `tabs.slint`.
2. Under it a **sidebar** (SideSurface, 256px) on the left: the SideHead row (28px: hide-sidebar on the left, the
   tab's ghost icon buttons on the right), then the tab's list: SectionHeads, ListRows, FoldBars. Every tab's sidebar
   hides with that button or Ctrl+B (the `toggle_sidebar` binding) and comes back from **ShowSideBtn** at the page's
   top-left (in the PageBar, or before the PageHead). Each tab keeps its own state: Projects' `sidebar-open`,
   `PersonsBus.side-hidden`, `RoutineBus.side-hidden` (shell.ts `tabSidebarKey` routes Ctrl+B to the tab on screen).
3. The **page** on the right, always under a **PageBar** (46px + line; same height, baseline and show-sidebar spot in
   every tab): a chat or a person ("hub / chat", the person), All people ("Persons / All people  68 people"), Routine's
   screens ("Routine / Today"). A screen's column may still open with a PageHead.
4. An optional **detail panel** (PanelSurface, 340px) on the far right, its top bar in line with the PageBar.
5. Overlays: MenuPanel at the pointer, DialogFrame over a scrim, Toast over the bottom edge.

Per tab:

- **Projects**: sidebar = projects (head rows with chevron and letter square) and their chats (two-line rows on a
  guide line), Threads, Settled; page = the chat; team = the corner badge's floating card.
  Key requests are cards over the composer (asks.slint: lock glyph, 13px title and reason, xs Btns, a new key's masked Input
  with its error in red under it and, with a .env file, the three places as xs Btns; amber while the
  agent waits, bg200 with a hairline once its chat moved on); on the phone, 16dp-radius cards after the "Waiting"
  line with Deny / Dismiss.
- **Persons**: sidebar = All people, then STORES / CREATORS / SPOKPAY / NEOBUX / PERSONAL sections (stores as head rows with their
  picture or colour square, people as avatar rows with channel mark, status line, time and unread; SpokPay's people
  under Clients (green "C") and Leads (blue "L"), head rows drawn as stores, open until folded), Settled folds;
  page = All people (PageHead, search, rows) or a person's chat (PageBar); panel = the person's details: STORES, then
  PARTNERSHIP (their deal, a reminder: a StoreCard-framed card with a 32px tile tinted by type, commission % on green,
  fixed calendar on blue, per video on amber, low tint fill and strong glyph, the deal at 15px/600 and its type at 11.5px;
  or a Dashed box "No deal yet…"; Edit / Set and the card open the Partnership DialogFrame: three ChoiceCards, the one
  Field, Segmented Week | Month for a fixed amount, Remove deal as a ghost-destructive Btn on the left), SOCIALS, NOTES.
  On the phone (PersonsPanel) the Details drawer's "Partnership" sits between Stores and Socials: a radius-12 card with a
  40dp tile (`Ds.tile`, radius 9), the deal at 17sp semi-bold tabular over its type at 13sp G700 and a chevron, "Edit"
  on the head; or a dashed card (`Ds.dashed`) "Set a deal" · "Commission, fixed or per video". Either opens the editor,
  a `Sheet.form` bottom sheet: three `Ds.choiceCard`s (76dp), the number in a `Ds.affixField` ("%" or "R$"),
  `Ds.segmented` Week | Month, a 50dp Save (radius 12, off while invalid), red "Remove deal" centred under it.
- **Routine**: sidebar = Today (with its %), History, Sleep, Goals, Coach as glyph rows, then PLAN (the current plan,
  Import); page = the screen's column (PageHead, Cards, Chips); the goal form, plans, wake times and import are
  DialogFrames.
- **Collector**: sidebar = the six views as glyph rows (Collector with "running" while a run goes, Available,
  Approved, Sent (send glyph; its cards show the channel's 12px BrandMark and "Email · 27 Nov 2026" / "TikTok · …" in the
  followers' place, Sort reads "Newest sent")
  and Restricted with their counts, History; the lists' bar: the filter SearchField full width, then 34px framed Sort
  and platform menu buttons, MenuItems and PlatRows with the tick on the left, brand mark, count); page = PageBar ("Collector / Collect leads", "Collector / Available  6 leads" with
  Update (Stop while it goes; also on Approved, Sent and Restricted) and Copy JSONL on the right; an update's 32px line
  is under the filter: Spinner, 13px progress, 12.5px platforms (amber once ended), xs Retry failed / Continue, ×, a 2px
  blue-900 bar on gray-400; each card's 12px mark sits over its top-right corner: clock, Spinner, green check, amber
  alert; on the phone an 18dp mark on the picture's corner), then a column: on Collector the form Card (platform Chips, Instagram's "· needs sign-in"
  and, when picked, the session Well, "Instagram: @x" with a muted "Settings › Connections" in Remove's place when the
  session is Hub's Instagram; search Input, Leads with −/+, Collect/Stop, Last upload Chips), one line under
  it while a run goes (Spinner + "3 of 20 · Checking @x…", or how it ended), then the run's leads; on Available and
  Restricted one framed SearchField, then the leads; on History ("Collector / History  10 searches") Headquarters'
  Timeline in a 680px column: 13px day heads, rows of a 52px mono time, a 10px tone dot on a 1px gray-400 line, the
  term (14px) with the platform's 14px brand mark, a 13px subtle line and the early stop's reason in amber or red,
  20px under each row, the row accent on hover; a run opened: ghost "‹ History", the term at 20px/600, its line,
  then its leads. A lead is a bordered card (radius 8): 44px Avatar, name, platform
  Tag, handle, the short profile link, their way of contact (the best one's 12px brand mark in its colours and
  its value, the others' 11px marks on 18px hover squares, "+N", a "+" square; or "Add contact" in gray-700; either turns
  into the four channel squares (28px, Reach's style), an Input with Save / Cancel), the 3 newest videos as 64×48 thumbnails (a click opens one, the title is its tip), Restrict / Unrestrict and
  Send (ghost-muted sm Btns); a lead with a partnership has a 16px mark after the handle (radius 4, 10.5px: found in blue-900 on its 12% tint, possible gray-900 in a hairline; nothing otherwise; the phone: under the contact line); a lead with a Reach shows its icon after the handle (24px, the brand's mark on its tint).
  A click elsewhere on a card opens the lead's detail: the SpokPay CRM's creator profile dialog on Hub's tokens (720
  wide, radius 12, a scrolling body, a fixed footer with Open channel / Edit; tiles and rows on `fg` at 3.5%, caps heads
  at 35%), Edit a DialogFrame (512); on the phone a profile in the tab's page, over the tab bar with the drawer's swipes, as Persons' chats (CollectorCreator.Detail): the top bar (back,
  the name, "3 of 121", previous / next), the 88dp picture, name, platform · handle, tags, Open channel and Edit
  (outlined pills, half each), the stat tiles, then cards: Most recent, Bio, Reach (the four kinds, the field, Save /
  Clear, Send message); the review bar under it while the lead is under review (none for an Approved one, as on the PC). Under the footer's row (Quick note Input, the
  "Approve to: …" trigger and its menu above it, Open channel / Edit) the review bar: three equal 56px cells with
  hairlines, Reject (red-900) / Skip (fg 60%) / Approve (green-900), icon + 15px/500 label + 16px outlined key caps,
  the cell tinted 8% on hover; keys R S A N and ↓ (Skip) only while no field has the focus; ← → (16px outlined caps
  either side of the header's "3 of 12", clickable) go to the previous / next lead in every list, also outside review. Beside Send message an outline sm "Mark as sent" (Unmark sent, ghost-muted, with a 11.5px subtle line under, on a lead marked
  by hand) opens a DialogFrame (448): Channel as five 34px options on the Reach squares' style (BrandMark 14 + 13px name, the
  brand's 13% tint and a hairline when picked), a 12.5px "To …" line, the composer's "Add to Persons ›" pill and menu, Cancel /
  Mark as sent; the phone: a card over the screen (CARD, radius 18) with the composer's list rows and the same pill row. Send message (the Reach section's one button) is a DialogFrame (760): templates on the left; on the right
  Persons' composer frame (radius 12, hairline): a 48px To row (the destination pill, brand mark + name + chevron, whose
  PopoverFrame lists Email / WhatsApp / Discord / Instagram as 46px rows: tinted brand mark, who they are there, the
  account or why not in amber, a tick on the one picked; then the address Input), a hairline, Subject (email), a
  TextBox, and "From …" with a primary sm Send…; under the card "Add to Persons ›" and a 30px pill (users glyph,
  the place, chevron) whose PopoverFrame opens upward with MenuItems (Persons' places, tag glyph for a store, the tick); Send… turns it into a 448 confirm ("Send it?") with Back / Send now. Phone: the title,
  three Chips (Collector, Available n, Restricted n), the same cards in one scrolling column (an email dialog), Send
  message as a screen over the tab (CollectorCreator.Compose): the top bar (back, "Send message", the lead's name);
  a composer card (CARD, LINE, radius 16): "To" and the destination pill (brand mark, name, chevron; 40dp, G100,
  radius 20), the address, a hairline, Subject (email), the message (9 lines, 15sp), each field on BG with a LINE
  border, radius 12; under it "Add to Persons ›" and the place pill, "Template" and its pill, Save as template / Edit
  template; the pills open a list over the screen (CARD, radius 18, 56dp rows: tinted mark, title, who / why, tick);
  a sticky foot over the keyboard: "From … · Creators Gmail" (or why not, amber) and the black Send pill.

## Attachments (every tab)

Adding pictures and files is one component per platform, taken from Projects. A tab passes options; it never opens a
picker, saves a pasted picture or draws a strip of its own.

- **Desktop**: `slint/attach.slint` (in `ds.slint`): **AttachButton** (the clip button) and **AttachStrip** (the
  pictures as 70px tiles, × on the corner, a click opens the lightbox; the other files as 26px chips under them).
  `src/attachthumbs.ts` (`Attached`) fills it and does what its clicks do: a picture, a video's still (▶) or a PDF's
  first page is a tile, the rest a chip (an audio file's with play / pause), the tip has the type, length or pages,
  and size. `src/attach.ts` picks (`pickFiles`: one or several, pictures only), keeps a pasted picture
  (`pastedImage`) and adds files within a message's limits (`addFiles`: what doesn't fit is said). Used by Projects'
  composers and Persons' (person, AI note, site request); `pickFiles` also by a project's icon, sending to a device
  and a device's files.
- **Android**: `Attach.java`: `Attach.button` (the round +), its sheet (Camera / Photos / Files), the strip (64dp
  tiles, the other files as chips, a veil while a file uploads or when it failed) and `Attach.Field` (the text box
  whose pasted pictures are attached). `Attach.Opts` is what differs: how a file gets ready, the most files,
  pictures only, videos, why nothing can be attached. `Attach.one` is the same sheet for a single picture (a
  project's icon, your photo). Its answers come back through `Base`. Used by Chat, NewChat, PersonsChat, PersonsSr,
  ProjectMenu and Settings.
- Both composers on the phone show a picture, a video's first frame and a PDF's first page as tiles too.
- `[Image #N]` numbers are for agents' prompts only (Projects), never in a message to a person.
- Routine and Collector have nowhere to add files; one added there uses these.

## Files in messages (every tab)

A message's files and pictures are one component per platform. A tab says only where a file is and how it comes
(`FileFrom`, `Item`), and whether its card has Download (files an agent attached); it never draws a file, picture or
video of its own, nor decides a type, an icon or a size text.

- **Desktop**: `slint/filecard.slint` (in `ds.slint`): **FileCard** (a 52px row: 36px tile in the type's colour with its
  icon and extension, name, "PDF · 2 pages · 65 KB", Download when it has it; over it 140px of a PDF's first page or
  160px of a picture's or video's still), **PicGrid** (one picture at its shape within 280×320, more two by two) of
  **PicTile**s (also a reply's large media and thumbnails) and **PlayDisc**. `src/filecards.ts` (`FileCards`): the
  cards, downloads (spinner, why it failed, a click tries again; previews by themselves up to 25 MB, only for drawn
  rows, once), opening (pictures and videos in Hub's viewer, the rest in the system's app), `pictureGrid`.
  `src/filepreviews.ts` learns sizes, lengths, pages and stills (media's `preview.ts`: ffmpeg, poppler),
  `src/pictures.ts` holds the decoded pictures (96 MB).
- **Types**: `net/src/filekind.ts` (kind, icon, colour, size and length texts), the phone's `FileKind.java` (same lists).
- **Android**: `FilePreview.java`: `card`, `cards`, `pictures` (the grid), `large` (a reply's media), `thumb` (strips),
  `disc`. PDF pages are drawn by Android's PdfRenderer, one at a time off the main thread, once the card is near the
  screen. Every picture from the PC loads through `Images.image`, every viewer is `Images.view`.
- **The room for a preview depends on the file alone** (its type and size): nothing moves when it comes, and a file
  with none (damaged, a password, no tool) has its type's icon there.
- Used by Projects (sent messages, replies' files and media, tools' pictures), Persons (chats, site requests, link
  cards' ▶). Voice messages keep Persons' player.

## Scrolling (every tab)

One scrollbar everywhere: a thin thumb over the content's right edge (4px, 6px under the pointer, radius = half its
width, `Theme.fg` at 22–42%), no track and no arrows. It shows while the content scrolls and about a second after, or
while the pointer is on the right edge, where it can be dragged (a click beside it jumps there). Shared in
`widgets.slint` (re-exported by `ds.slint`):

- **Scroll**: a scrolling page or list, in place of std-widgets' `ScrollView` (same `content-*`, `visible-*`,
  `scrolled`; its own bars off, the thumb over it). Persons (sidebar, All people, chat, panel), Settings, PRs, the PR
  page, the palette, Add project.
- **ScrollThumb**: the thumb alone, laid over a `Flickable` or a `ListView` (bars off) that a page drives itself:
  Projects' chat and sidebar, Routine's screens and Coach, a PR's code (a ListView: only the rows on screen exist).

No tab imports `ScrollView` or shows a stock scrollbar. Small strips (chips, the composer's field, popover lists) keep
a bare `Flickable` with no thumb.

## Text input (every tab)

Tabs never handle printable keys themselves. Every text field is a shared one: `Input` and `SearchField` (one line,
Enter is their `accepted`), `TextBox` (notes: Enter is a new line), `ComposeField` (a composer's field, Persons' and
Routine's Coach: **Enter sends, Shift+Enter is a new line**, Esc asks the composer; Projects' composer keeps its own
field on the same rule through shell.ts `composerKey`). What a key does before the text input sees it is decided once,
in `logic/keys.ts` `textKey` (unit tested), reached from Slint through the `TextKeys` global (widgets.slint) that
shell.ts binds:

- **AltGr as Ctrl+Alt** (Brazilian ABNT2: Ctrl+Alt+Q = `/`, Ctrl+Alt+W = `?`): the window's capture (app.slint) has
  it typed again without Ctrl into whatever field has the focus, in every tab; Ctrl+Alt+letter or digit stays a shortcut.
- **Space** and every other printable key always go to the focused field: no tab, row or page binds them.
- A tab's FocusScope may take Escape (close a menu or dialog) and shortcuts with Ctrl or Alt, never a printable key.

## Android (`Ds.java`)

The phone keeps its own scale (dp, larger touch targets). Every tab has the same frame (Headquarters' phone shell is
the model: a slim top bar with the sidebar button, a sheet from the left, the tab bar always under the page):

- **Top bar** (`Ds.TopBar`, `Base.frame`): 52dp + hairline on every page of every tab, chats too. Far left the
  side-panel button (`Ds.sideButton`, Lucide panel-left, 40dp round press; a sub-page such as Settings, Search or a
  person's Details has `Ds.backButton` there instead), then the page's name (16sp semi-bold, an optional 12sp line
  under it; a person's chat puts their 32dp avatar before it), the page's actions on the right (`Ds.barButton`,
  20dp glyphs). No big serif tab titles: the tab bar says which tab, the top bar which page. Projects' first page
  is "Projects" (a tap on the title picks the workspaces shown; Add project, Search); a Projects chat's
  title opens its menu (Rename, Settle, Copy link, Delete…); its team is a swipe to the left (no team or menu
  buttons on the phone).
- **Drawer** (`Base.installTab`, `Ds.drawer`, `Ds.drawerHead`, `Ds.drawerWidth`): the tab's side list sliding in
  from the left over the page and the tab bar (84% of the width, at most 340dp), as Headquarters' sheet: on the page's
  own black (BG, not a lighter slab), a hairline down its right edge and no shadow, the page beside it faded under an
  80% black scrim. Its head (`Ds.drawerHead`) is the same in every tab: the tab's name in the top bar's title style
  (16sp semi-bold) at the rows' glyph column (20dp), 52dp tall with the top bar's hairline under it, the tab's
  buttons on the right. Opened by the top bar's button or a swipe right anywhere (not on something that scrolls
  sideways), closed by a swipe left, the scrim or Back; picking a row closes it. Page rows are `Ds.navRow` in every
  tab (18dp glyph, 15sp label, quiet count; G200 on the page shown). Projects: "Projects" (workspaces, Add project,
  Search), then Projects, Settings, Workspaces & PCs and the chat list (Sidebar), New session at the bottom (no
  avatar, no theme button: the phone is always black). Persons: "Persons" (its magnifier opens All people), then
  Stores, Creators, SpokPay, Neobux, Personal (PersonsHome; no All people row, no connection chips: only a sign-in waiting
  for its QR code shows). Routine: Today, History, Sleep, Goals, Coach. Collector: Collector, Available, Approved,
  Restricted with their counts, History.
- **Tab bar** (`Tabs.around`): Projects, Persons, Routine, Collector, on every page including chats; it steps aside
  only while the keyboard is up. Every tab carries a count on its icon's corner (`Ds.pill`), as WhatsApp's and the PC's tab
  row (same routes): Projects the chats that need you, Persons everyone's unread messages, Routine today's goals still
  to do (`v1/routine/pending`), Collector its finished runs not looked at; read on each screen, on the PC's state
  changes and every 5 s while Hub is in front. Tapping a tab brings back the page it showed (Projects: the chat, else the
  workspace; never Hub's start screen, which is the drawer's Workspaces & PCs).

Components:

- `Ds.pageTitle` — kept for older callers; no tab draws a big title any more.
- `Ds.sectionHead` — "PROJECTS", "CREATORS": 11.5sp semi-bold G600, 0.06em spacing, with an optional fold chevron,
  unread pill and +.
- `Ds.row` / `Ds.inset` — a side-panel row: min 44dp, 12dp radius press fill, G100 when selected, 8dp in from the edges.
- `Ds.letter` — the project / store letter square (20dp, radius 5).
- `Ds.chevron` — the fold chevron (14dp, G600).
- `Ds.foldBar` — "Settled (N)", the hairline and the chevron.
- `Ds.pill` — unread / count pill (ink or blue).
- `Ds.chip` — a pill choice or quick action (INK when on).
- `Ds.card` — a content card (CARD fill, LINE border, 16dp radius, 14/12dp padding).
- `Ds.tile` — a glyph on a square tinted by its colour (low-alpha fill, strong glyph): Partnership's deal type.
- `Ds.dashed` — a dashed outline for something not set yet ("Set a deal").
- `Ds.choiceCard` — one of a row of equal choices: glyph over label, 76dp, radius 12; picked = FG outline, G200 fill.
- `Ds.segmented` — Week | Month: equal segments in a 48dp LINE frame, the picked one on G300.
- `Ds.affixField` — an EditText with a quiet prefix / suffix ("R$", "%"), 52dp, radius 12, 20sp.
- `Sheet.form` — a form's bottom sheet: grab handle, 20sp title and a line under it on the left, rounded 22dp on CARD,
  rising with the keyboard (`Sheet`'s other sheets keep the X and centred title).

- `Thumbs` — pictures in long lists (Collector's leads): only for rows on screen (a recycled row drops the request
  it no longer shows), the newest request first, decoded and centre-cropped to the size drawn, cached in memory and
  in the app's cache folder. Lists of many cards are `ListView`s with a holder per row, PAGE (40) at a time with
  "Show more"; no video plays in a list (thumbnails only).

Used by Projects (Chats, Chat, Sidebar.java), Persons (PersonsHome, PersonsList, PersonsChat, PersonsSr, PersonsPanel),
Routine (Routine.java) and Collector (Collector.java).
