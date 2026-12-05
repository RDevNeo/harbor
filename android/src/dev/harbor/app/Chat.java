package dev.harbor.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** One chat: the transcript (refetched from the last revision whenever the hub says the chat
 *  changed, so streaming text grows in place), and the composer with attachments, Send, Stop.
 *  The chat list slides in from the left, its team (Team) from the right. */
public class Chat extends Base implements Images.Gallery {
    private String chatId;
    private PatchLinks links;
    private WorkBar work;
    private ScrollView scroll;
    /** Over the transcript's lower right corner while it's a screen or more up from the latest message, or replies
     *  came in unseen (ChatFlow.Jump: their count). */
    private ChatFlow.Jump jump;
    /** Replies that came in while scrolled up, the first one's seq (-1: none). */
    private int unseen, firstUnseen = -1;
    /** New items are drawn after this seq (a reply coming in): they enter with ChatFlow.enter. -1: none (a load
     *  that draws the chat from scratch, a page of earlier ones). */
    private int enterAfter = -1;
    /** "N new messages" above what came while this chat was away (this run of the app), until it's left again. */
    private View newLine;
    private LinearLayout content, status;
    private Composer comp;
    /** A test build's stand-in for a keyboard's clipboard (Rig.keyboard); null in every other build. */
    private android.content.BroadcastReceiver rigKeyboard;
    private EditText composer;
    private Attach attach;
    private Run run;
    private long typedAt;           // last typing ping
    private String sentDraft;       // the draft that ping carried (JSON)
    private final Runnable draftPing = this::pingDraft;
    private long editedAt;          // the composer's last edit here
    private long appliedRev;        // the newest shared draft applied (or written) here
    private boolean ownDraft = true; // the composer holds what was written here (kept on the phone), not a shared draft that came in
    private boolean applying;       // a shared draft going in: not an edit
    private JSONObject pendingDraft; // one that waits for the composer's edit to settle
    private final Runnable retryDraft = () -> applyDraft(pendingDraft);
    private JSONArray mentions = new JSONArray(); // messages the draft mentions
    private JSONObject bars;        // the items reply's "status": queue, working, waiting, limit
    private TextView workingText;   // "Working… · 12s", ticking
    private Boolean stripOpen;      // the agent strip unfolded (null: the hub's default)
    private final Map<String, View[]> stripRows = new java.util.HashMap<>(); // agent id → its row's idle and asking parts
    private String stripAsk = "";   // the agent whose row asks "Stop api?" ("": none)
    private boolean running;
    /** The queued message being edited in this composer (0: none), its text then, and the
     *  draft set aside meanwhile (PROTOCOL.md "Steer and the queue"). */
    private long editId;
    private String editOriginal = "", editAside = "";
    private boolean queueUnfolded;
    private Render render;
    private Team team;
    private LinearLayout teamBadge;
    private TextView teamCount;
    private Slash slash;
    private JSONObject shown;                         // the chat the header shows
    private Tags tags;

    /** Items drawn at first; "Show earlier" adds this many more (a long chat would otherwise
     *  keep thousands of views alive and slow down every update). */
    static final int WINDOW = 120;

    private final TreeMap<Integer, JSONObject> items = new TreeMap<>();
    private final TreeMap<Integer, View> views = new TreeMap<>(); // seq >= from only
    private final Set<Integer> expanded = new HashSet<>();
    /** Runs of tool calls opened from their chevron row, by the run's id (its `group`). */
    private final Set<Integer> openGroups = new HashSet<>();
    private View hintView;   // the empty / error line
    private TextView earlier; // "Show earlier" on top
    private int from = -1;          // first seq drawn (-1: not known yet)
    private long rev;
    private boolean loading, again, loaded, gone; // gone: deleted, keep no draft
    private long loadingAt; // when the load in flight started
    private TextView offNote;
    /** Its PC is off: where the next message goes (another PC takes the chat over) or that it waits; over the composer. */
    private TextView foNote, foIcon;
    private LinearLayout foBox;
    /** Its account pin is broken (the pinned account is missing, signed out or turned off on its PC):
     *  the hub's line with Pick another account and Unpin, over the composer. */
    private TextView pinNote, pinIcon;
    private LinearLayout pinBox;
    /** The notice's Unpin: only for the chat's own pin (a project's is unpinned in its project sheet). */
    private TextView pinUnpin;
    /** In front (resumed). */
    private boolean front;
    /** A live restart's place (Swap): the lowest item on screen and how far its bottom was above the transcript's
     *  bottom edge (-1: none, the end as usual; older code wrote `off`, the top item's offset from the top, instead),
     *  and the composer's files and mentions still to come from the hub's copy of the draft. */
    private int liveSeq = -1, liveOff, liveBelow = Integer.MIN_VALUE;
    /** A remembered place being held (toBottomOf): the item stays `holdBelow` px above the transcript's bottom edge
     *  while cards above it lay out and the keyboard and composer come back, until the finger moves the chat. */
    private View holdV;
    private int holdBelow;
    private long holdStart, holdUntil;
    private boolean liveDraft;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (noHub()) return;
        chatId = getIntent().getStringExtra("chat");
        render = new Render(this, null);
        LinearLayout root = frame("Chat", menuButton(), false);
        // Hub: the team's badge (agents, and how many work now); a tap opens the team, another closes it.
        teamBadge = Ui.row(this);
        teamBadge.setGravity(Gravity.CENTER_VERTICAL);
        teamBadge.setPadding(Ui.dp(10), 0, Ui.dp(12), 0);
        teamBadge.setBackground(Ui.press(0, Ui.LINE, 16));
        teamBadge.addView(Ui.icon(this, Ui.I_USERS, 17, Ui.FG));
        teamCount = Ui.text(this, "", 14, Ui.FG);
        teamCount.setPadding(Ui.dp(6), 0, 0, 0);
        teamCount.setVisibility(View.GONE);
        teamBadge.addView(teamCount);
        teamBadge.setContentDescription("Team: agents, processes, wake-ups, webhooks");
        teamBadge.setOnClickListener(v -> { if (rightOpen()) closeDrawer(); else openRight(); });
        // On the phone the team is a swipe to the left (installRight) and the chat's menu (Rename, Settle, Copy link,
        // Delete…) a tap on its title: no team or menu buttons in the top bar.
        barTitle.setOnClickListener(v -> {
            JSONObject c = Hub.chat(Hub.states.get(hub.id), chatId);
            if (c != null) Chats.menu(this, hub, c, this::refreshState, this::deleted);
        });
        barTitle.setContentDescription("Chat menu: rename, settle, copy link, delete");

        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content = Ui.col(this);
        content.setPadding(0, Ui.dp(4), 0, Ui.dp(12));
        scroll.addView(content);
        // The bars under it grow (the agent strip unfolds): the transcript keeps
        // its end in view when it was there, instead of new cards sliding under the bars.
        scroll.addOnLayoutChangeListener((v, l, top, r, bottom, ol, oldTop, or, oldBottom) -> {
            int was = oldBottom - oldTop, now = bottom - top;
            if (holding()) { if (now != was) hold(); return; }
            if (now < was && scroll.getScrollY() + was >= content.getHeight() - Ui.dp(120)) ChatFlow.beforeDraw(scroll, () -> scroll.scrollTo(0, content.getHeight()));
        });
        // The transcript and the bars under it; the slash menu floats over their bottom.
        FrameLayout stage = new FrameLayout(this);
        LinearLayout above = Ui.col(this);
        FrameLayout reading = new FrameLayout(this);
        reading.addView(scroll, frameFill());
        // "Scroll to bottom": glides to the end; arriving there makes new output follow again
        // (apply's atBottom). A touch on the transcript stops the glide, so it never fights a drag.
        // WhatsApp's: over the lower right corner, with the count of replies that came in while scrolled up; a tap
        // glides to the first of them (or the end).
        jump = new ChatFlow.Jump(this, v -> jumpDown());
        reading.addView(jump.view, jump.params());
        scroll.setOnScrollChangeListener((sv, sx, sy, osx, osy) -> showJump());
        content.addOnLayoutChangeListener((cv, cl, ct, cr, cb, col, cot, cor, cob) -> {
            if (holding() && cb - ct != cob - cot) hold();
            showJump();
        });
        scroll.setOnTouchListener((v, e) -> {
            int act = e.getActionMasked();
            if (act == android.view.MotionEvent.ACTION_DOWN || act == android.view.MotionEvent.ACTION_MOVE) holdV = null;
            return false;
        });
        above.addView(reading, new LinearLayout.LayoutParams(-1, 0, 1));

        // The desktop's bars under the transcript: queued messages, working, waiting for
        // sub-agents, usage limit; and who else is typing.
        status = Ui.col(this);
        status.setPadding(Ui.dp(20), 0, Ui.dp(20), Ui.dp(2));
        above.addView(status, Ui.fill());
        stage.addView(above, frameFill());
        root.addView(stage, new LinearLayout.LayoutParams(-1, 0, 1));

        attach = new Attach(this, hub, chatId);
        comp = new Composer(this, attach, "Chat with Claude…");
        composer = comp.edit;
        if (Rig.on()) rigKeyboard = Rig.keyboard(this, comp.edit);
        slash = new Slash(this, hub, chatId, comp.edit, this::harbor);
        stage.addView(slash.view, Ui.margins(new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM), 12, 12, 12, 6));
        // `@` files and `#` issues and PRs share the composer's cursor and Back with the slash menu.
        tags = new Tags(this, hub, chatId, comp.edit);
        // `$`: a chat picked becomes a mention (src/chatmention.rs; its context goes on send).
        tags.onChat = this::mentionChat;
        tags.titles = this::chatTitles;
        stage.addView(tags.view, Ui.margins(new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM), 12, 12, 12, 6));
        comp.edit.onSelection = () -> { slash.update(); tags.update(); };
        comp.edit.backOpen = () -> slash.open() || tags.open();
        comp.edit.onBack = () -> { if (!slash.back()) tags.back(); };
        // What this phone wrote last time; the chat's shared draft takes over when the hub has a newer one (applyDraft).
        composer.setText(drafts(this).getString(draftKey(hub, chatId), ""));
        String liveText = Swap.state(this, b, "text");
        if (liveText != null) {
            // As a live restart left it: the text, its cursor, and whether it was this phone's.
            composer.setText(liveText);
            int len = liveText.length();
            int st = Math.max(0, Math.min(len, parseInt(Swap.state(this, b, "selStart"), len)));
            int en = Math.max(0, Math.min(len, parseInt(Swap.state(this, b, "selEnd"), len)));
            composer.setSelection(Math.min(st, en), Math.max(st, en));
            ownDraft = !"0".equals(Swap.state(this, b, "own"));
            liveDraft = true;
        }
        String liveFrom = Swap.state(this, b, "from");
        if (liveFrom != null) {
            from = parseInt(liveFrom, -1);
            liveSeq = parseInt(Swap.state(this, b, "seq"), -1);
            liveOff = parseInt(Swap.state(this, b, "off"), 0);
            liveBelow = parseInt(Swap.state(this, b, "below"), Integer.MIN_VALUE);
            if (liveSeq >= 0 && from > liveSeq) from = liveSeq;
        }
        echoKey = draftKey(hub, chatId);
        echo = echoOf(hub, chatId, echoKey);
        showing.put(echoKey, this);
        comp.onSend = this::send;
        comp.onStop = this::stop;
        comp.onResume = this::resume;
        comp.hasMentions = () -> mentions.length() > 0;
        comp.onSendMenu = this::sendMenu;
        comp.onType = this::typed;
        attach.onChange = this::typed;
        comp.onModel = () -> { if (run != null) run.pickModel(this, this::change); };
        comp.onEffort = () -> { if (run != null) run.pickEffort(this, this::change); };
        comp.onPlus = () -> Composer.addSheet(this, attach, run, this::change);
        // The model's badges, the composer, and under it where the agent works and its branch (WorkBar).
        work = new WorkBar(this, hub);
        work.chat = chatId;
        LinearLayout below = Ui.col(this);
        // The chat's patch buttons that open a page (PatchLinks), over the rest.
        links = new PatchLinks(this, hub, chatId);
        below.addView(links.view, Ui.margins(Ui.fill(), 8, 4, 8, 2));
        // Clear of the agents strip above and the composer below; its pills start under the strip's edge.
        below.addView(comp.badges, Ui.margins(Ui.wrap(), 8, 4, 8, 4));
        // As the desktop's composer notice (composer.slint): the PC glyph, or amber with the alert glyph when no PC can run it.
        foBox = new LinearLayout(this);
        foBox.setOrientation(LinearLayout.HORIZONTAL);
        foBox.setPadding(Ui.dp(14), Ui.dp(10), Ui.dp(14), Ui.dp(10));
        foIcon = Ui.icon(this, "\ue11d", 15, Ui.G700);
        foBox.addView(foIcon, Ui.margins(Ui.wrap(), 0, 1, 10, 0));
        foNote = Ui.text(this, "", 13, Ui.G700);
        foBox.addView(foNote, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        foBox.setVisibility(View.GONE);
        below.addView(foBox, Ui.margins(Ui.fill(), 0, 0, 0, 6));
        // A broken account pin: the same amber notice, with the lock and its two ways out under the line.
        pinBox = Ui.col(this);
        pinBox.setPadding(Ui.dp(14), Ui.dp(10), Ui.dp(14), Ui.dp(10));
        LinearLayout pinLine = new LinearLayout(this);
        pinLine.setOrientation(LinearLayout.HORIZONTAL);
        pinIcon = Ui.icon(this, Ui.I_LOCK, 15, Ui.G700);
        pinLine.addView(pinIcon, Ui.margins(Ui.wrap(), 0, 1, 10, 0));
        pinNote = Ui.text(this, "", 13, Ui.G700);
        pinLine.addView(pinNote, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        pinBox.addView(pinLine, Ui.fill());
        LinearLayout pinActs = Ui.row(this);
        pinActs.addView(small("Pick another account", this::pickAccount));
        pinUnpin = small("Unpin", () -> pin(null));
        pinActs.addView(pinUnpin, Ui.margins(Ui.wrap(), 6, 0, 0, 0));
        pinBox.addView(pinActs, Ui.margins(Ui.fill(), 25, 8, 0, 0));
        pinBox.setVisibility(View.GONE);
        below.addView(pinBox, Ui.margins(Ui.fill(), 0, 0, 0, 6));
        below.addView(comp.view, Ui.fill());
        // The tray: narrower than the card, its sides under the card's rounded corners.
        below.addView(work.view, Ui.margins(Ui.fill(), 22, 0, 22, 0));
        root.addView(below, Ui.margins(Ui.fill(), 12, 0, 12, 12));
        comp.voice(hub);
        work.load();
        // Another PC's chat while that PC is off: read-only, this note instead of the composer.
        offNote = Ui.text(this, "", 15, Ui.G700);
        offNote.setBackground(Ui.round(Ui.CARD, Ui.LINE, 20));
        offNote.setPadding(Ui.dp(18), Ui.dp(14), Ui.dp(18), Ui.dp(14));
        offNote.setVisibility(View.GONE);
        root.addView(offNote, Ui.margins(Ui.fill(), 12, 0, 12, 12));
        installDrawer(chatId);
        team = new Team(this, chatId);
        team.onCount = (n, working) -> {
            teamCount.setText(working > 0 ? working + "/" + n : String.valueOf(n));
            teamCount.setTextColor(working > 0 ? Ui.BLUE : Ui.FG);
            teamCount.setVisibility(n > 0 ? View.VISIBLE : View.GONE);
        };
        installRight(team.view);
        team.load();
        livePanel(b);
        if ("1".equals(Swap.state(this, b, "focus"))) {
            // The keyboard was up on the composer: up again (the place is held by its bottom, so it lands as it was).
            composer.requestFocus();
            getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                    | android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }

        showChat(Hub.chat(Hub.states.get(hub.id), chatId));
    }

    /** Not while a queued message is being edited: that text has no way back (Swap waits). */
    @Override
    View liveField() { return editId == 0 ? composer : null; }

    /** The chat as a live restart keeps it (Swap): the composer (text, cursor, focus, whose), and
     *  the transcript's place: the end, or the item at the top of the screen and its offset. */
    @Override
    Live.Screen liveScreen() {
        Live.Screen s = super.liveScreen();
        if (s == null || composer == null || gone) return s;
        String t = composer.getText().toString();
        if (!t.isEmpty() && editId == 0) {
            s.state.put("text", t);
            s.state.put("selStart", Integer.toString(composer.getSelectionStart()));
            s.state.put("selEnd", Integer.toString(composer.getSelectionEnd()));
            s.state.put("own", ownDraft ? "1" : "0");
        }
        boolean ime = composer.hasFocus();
        if (ime && android.os.Build.VERSION.SDK_INT >= 30 && composer.getRootWindowInsets() != null)
            ime = composer.getRootWindowInsets().isVisible(android.view.WindowInsets.Type.ime());
        if (ime) s.state.put("focus", "1");
        // Exactly at the end only (a spot a little short of it comes back to the pixel, not at the end).
        boolean atEnd = scroll.getScrollY() + scroll.getHeight() >= content.getHeight() - Ui.dp(2);
        if (loaded && !atEnd && from >= 0) {
            int[] low = lowest();
            if (low != null) {
                s.state.put("from", Integer.toString(from));
                s.state.put("seq", Integer.toString(low[0]));
                s.state.put("below", Integer.toString(low[1]));
            }
        }
        return s;
    }

    private static int parseInt(String v, int def) {
        try { return Integer.parseInt(v); } catch (Exception e) { return def; }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (hub == null) return;
        front = true;
        // On screen: its notifications go (the PC hears it opened and tells its other phones and its desktop).
        Notes.clearChat(this, hub.id, chatId);
        Update.shown(this, hub.id, chatId);
        load(!loaded);
        refreshState();
        links.load();
        if (echo != null) resend(hub, chatId, echoKey);
    }

    @Override
    protected void onPause() {
        super.onPause();
        front = false;
        savePlace();
        if (comp.voice != null) comp.voice.cancel();
        if (composer == null || gone) return;
        typing(false, false);
        String d = composer.getText().toString();
        // A draft that came from another device isn't kept here: the hub holds it, and a message sent from there
        // must not come back from this phone's copy (the hub's newer, empty draft is what opens next time).
        if (d.trim().isEmpty() || !ownDraft) drafts(this).edit().remove(draftKey(hub, chatId)).apply();
        else drafts(this).edit().putString(draftKey(hub, chatId), d).apply();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (rigKeyboard != null) unregisterReceiver(rigKeyboard);
        if (echoKey != null && showing.get(echoKey) == this) showing.remove(echoKey);
    }

    @Override
    void onEvents(Set<String> changed, boolean stateChanged, boolean reconnect) {
        if (reconnect || changed.contains(chatId)) load(reconnect);
        // Back in touch with the PC (its Hub restarted, the way came back): what failed on the way goes again.
        if (reconnect && echo != null) resend(hub, chatId, echoKey);
        if (reconnect || stateChanged) work.load();
        if (stateChanged) refreshState();
        // The hub counts a change in a team as a change of its lead.
        // Closed, the badge's count still follows the team's own changes.
        if (reconnect || changed.contains(chatId) || changed.contains(team.lead) || (rightOpen() && stateChanged)) team.load();
    }

    @Override
    void onRightOpened() { team.load(); }

    @Override
    void onOffline(boolean off, String why) {
        // The header says it, and the drawer has the same card as the chat list (Try again).
        if (side != null) {
            if (off) side.offline(hub.downTitle(offlineError), why, this::retryNow);
            else { side.away(null, false); side.offline(null, null, null); }
            // The drawer's card offers the account's other workspaces' PCs too (no moving by
            // itself here: the chat stays open; the chat list moves).
            if (off && Hub.down(offlineError) != null && Away.others(this, hub)) {
                final String was = hub.id;
                side.away(null, true);
                Away.find(this, hub, pcs -> { if (!isFinishing() && side != null && hub != null && hub.id.equals(was) && side.isOffline()) side.away(pcs, false); });
            }
        }
        if (off) sub(why, Ui.RED); else { showChat(Hub.chat(Hub.states.get(hub.id), chatId)); load(true); }
    }

    @Override
    void refresh() { refreshState(); }

    private void deleted() {
        gone = true;
        forget(this, hub.id, chatId);
        finish();
    }

    // ---- header ----

    private void refreshState() {
        Ui.pool.execute(() -> {
            try {
                JSONObject st = hub.state();
                Ui.main.post(() -> {
                    if (isFinishing()) return;
                    JSONObject c = Hub.chat(st, chatId);
                    // Not in the list (an id the list names otherwise, or a chat made since it was read)
                    // isn't gone: only the hub's 404 for its transcript says so (load).
                    if (c == null) { load(false); return; }
                    showChat(c);
                    if (side != null && drawerOpen()) side.render(st);
                });
            } catch (Exception ignored) { }
        });
    }

    /** Title, and the chat's fixed settings as one grey line. */
    private void showChat(JSONObject c) {
        if (c == null) return;
        shown = c;
        String t = c.optString("title");
        barTitle.setText(t.isEmpty() ? "New chat" : t);
        JSONObject st = Hub.states.get(hub.id);
        run = new Run(st, c);
        run.badges(comp);
        String k = run.kind();
        composer.setHint("Chat with " + (k.isEmpty() ? "Claude" : Character.toUpperCase(k.charAt(0)) + k.substring(1)) + "…");
        String acc = run.accountLabel();
        // The header names no PC: a chat is its workspace's, whichever PC runs it (Runs on says where).
        String home = c.optString("home_name", "");
        String line = acc;
        sub(line, Ui.G700);
        // Pinned to one account (PROTOCOL.md "Account pins"): a lock after its name here and on the
        // model badge (its line on a long press); amber, with the notice over the composer, when broken.
        JSONObject pin = Run.pinOf(c);
        boolean pinBroken = Run.pinBroken(pin);
        if (pin != null && !line.isEmpty()) {
            android.text.SpannableStringBuilder sb = new android.text.SpannableStringBuilder(line + "  ");
            int at = sb.length();
            glyph(sb, Ui.I_LOCK, 12);
            if (pinBroken) sb.setSpan(new android.text.style.ForegroundColorSpan(Ui.AMBER), at, sb.length(), 0);
            barSub.setText(sb);
        }
        comp.pin(pin == null ? "" : pin.optString("tip"), pinBroken);
        pinNote.setText(pinBroken ? pin.optString("tip") : "");
        pinNote.setTextColor(Ui.dark ? 0xfffef3dd : 0xff541c00);
        pinIcon.setTextColor(Ui.dark ? 0xfff2a20d : 0xffa64f00);
        pinBox.setBackground(Ui.round(Ui.dark ? 0xff291800 : 0xfffff6e1, Ui.dark ? 0xff6b4105 : 0xffffc85e, 12));
        boolean ro = c.has("writable") && !c.optBoolean("writable", true);
        offNote.setText(c.optBoolean("retired") ? "This agent was retired, so it takes no more messages. Its chat stays here to read."
                : home + " is off. This chat runs there, so it's read-only until " + home + " is back; then it catches up.");
        offNote.setVisibility(ro ? View.VISIBLE : View.GONE);
        String fo = c.isNull("failover") ? "" : c.optString("failover", "");
        boolean warn = c.optBoolean("failover_warn");
        // Syncing (hubs from 0.187): its newest version is on its way, or it's being handed on. Nothing goes out meanwhile.
        String sync = Sidebar.syncing(c);
        comp.syncing(!sync.isEmpty());
        if (!sync.isEmpty()) {
            fo = "Syncing: " + sync + ". Sending and changes wait until it's done.";
            warn = false;
        }
        foNote.setText(fo);
        foNote.setTextColor(warn ? (Ui.dark ? 0xfffef3dd : 0xff541c00) : Ui.G700);
        foIcon.setText(!sync.isEmpty() ? Ui.I_LOADER : warn ? "\ue077" : "\ue11d");
        foIcon.setTextColor(warn ? (Ui.dark ? 0xfff2a20d : 0xffa64f00) : Ui.G700);
        foBox.setBackground(warn ? Ui.round(Ui.dark ? 0xff291800 : 0xfffff6e1, Ui.dark ? 0xff6b4105 : 0xffffc85e, 12) : Ui.round(Ui.CARD, Ui.LINE, 12));
        foBox.setVisibility(!ro && !fo.isEmpty() ? View.VISIBLE : View.GONE);
        pinBox.setVisibility(!ro && pinBroken ? View.VISIBLE : View.GONE);
        pinUnpin.setVisibility(pin != null && "chat".equals(pin.optString("scope")) ? View.VISIBLE : View.GONE);
        comp.view.setVisibility(ro ? View.GONE : View.VISIBLE);
        slash.settings(run.account + "/" + run.device + "/" + run.access + "/" + run.project, c.optString("home", ""), home);
        comp.who(Sidebar.typingWho(c, st == null ? "" : st.optString("you", "")));
        work.marker(c.optJSONObject("worktree"), c.optJSONObject("pr"), c.optString("home_name", ""));
        applyDraft(c.optJSONObject("draft"));
        drawBars();
    }

    static String info(JSONObject st, JSONObject c) {
        List<String> parts = new ArrayList<>();
        String kind = "";
        if (st != null) {
            String dev = Hub.labelOf(st.optJSONArray("devices"), c.optString("device"));
            if (!dev.isEmpty()) parts.add(dev);
            JSONArray acc = st.optJSONArray("accounts");
            String aid = c.optString("account");
            if (acc != null) for (int i = 0; i < acc.length(); i++) {
                JSONObject a = acc.optJSONObject(i);
                if (a != null && aid.equals(a.optString("id"))) kind = a.optString("kind");
            }
            if (!aid.isEmpty()) parts.add(Hub.labelOf(acc, aid));
        }
        String m = c.optString("model");
        if (!m.isEmpty()) parts.add(st == null ? m : Hub.labelOf(byKind(st, "models", kind), m));
        String e = c.optString("effort");
        if (!e.isEmpty()) parts.add(st == null ? e : Hub.labelOf(byKind(st, "efforts", kind), e));
        String x = c.optString("access");
        if (!x.isEmpty()) parts.add(st == null ? x : Hub.labelOf(byKind(st, "access", kind), x));
        if (c.optBoolean("fast")) parts.add("fast");
        return TextUtils.join(" · ", parts);
    }

    /** state[key][kind] (models, efforts, access are keyed by provider kind). */
    static JSONArray byKind(JSONObject st, String key, String kind) {
        Object o = st.opt(key);
        if (o instanceof JSONArray) return (JSONArray) o;
        if (o instanceof JSONObject) {
            JSONArray a = ((JSONObject) o).optJSONArray(kind);
            return a != null ? a : new JSONArray();
        }
        return new JSONArray();
    }

    // ---- transcript ----

    private void load(boolean full) {
        // One at a time, unless the one in flight stalled (a connection dropped on the way
        // holds it until its timeout): then this one goes beside it, so a reply or a message
        // just sent doesn't wait for it.
        if (loading && System.currentTimeMillis() - loadingAt < 4_000) { again = true; return; }
        loading = true;
        loadingAt = System.currentTimeMillis();
        final long since = full ? 0 : rev;
        Ui.pool.execute(() -> {
            JSONObject r = null;
            String err = null;
            int code = 0;
            try {
                // What changed since the last read is small: 10 s without a byte means the
                // connection died (and call() asks again).
                r = hub.call("GET", "/v1/chats/" + chatId + "/items?since=" + since, null, since > 0 ? 10_000 : Hub.TIMEOUT);
            } catch (Exception e) {
                err = Hub.why(e);
                if (e instanceof Hub.ApiError) code = ((Hub.ApiError) e).code;
            }
            final JSONObject fr = r; final String ferr = err; final int fcode = code;
            Ui.main.post(() -> {
                loading = false;
                if (isFinishing()) return;
                if (fr != null) apply(fr, full);
                else if (fcode == 404) { Ui.toast(this, "This chat was deleted"); deleted(); return; }
                else if (!loaded) { clear(); hintView = hint(ferr); content.addView(hintView); }
                if (again) { again = false; load(false); }
            });
        });
    }

    private void apply(JSONObject r, boolean full) {
        boolean atBottom = !loaded || !holding() && scroll.getScrollY() + scroll.getHeight() >= content.getHeight() - Ui.dp(120);
        boolean firstLoad = !loaded;
        enterAfter = !loaded || full || items.isEmpty() ? -1 : items.lastKey();
        if (!loaded || full) clear();
        loaded = true;
        rev = Math.max(full ? 0 : rev, r.optLong("rev"));
        Set<Integer> touched = new java.util.TreeSet<>(); // in order, so each lands after its predecessors
        if (full) items.clear();
        JSONArray a = r.optJSONArray("items");
        if (a != null) for (int i = 0; i < a.length(); i++) {
            JSONObject it = a.optJSONObject(i);
            if (it == null) continue;
            int seq = it.optInt("seq");
            JSONObject old = items.get(seq);
            if (old != null && old.optLong("rev") > it.optLong("rev")) continue;
            items.put(seq, it);
            touched.add(seq);
        }
        // Undo / truncate on the PC: drop what's past the end.
        if (r.has("count")) {
            int count = r.optInt("count");
            for (Integer s : new ArrayList<>(items.tailMap(count).keySet())) {
                items.remove(s);
                View v = views.remove(s);
                if (v != null) content.removeView(v);
            }
        }
        // Drop the "No messages" / error hint before placing items by position.
        if (hintView != null) { content.removeView(hintView); hintView = null; }
        if (!items.isEmpty() && (from < 0 || from > items.lastKey())) from = Math.max(0, items.lastKey() + 1 - WINDOW);
        // A run's chevron row (on its first card) counts its tool calls and turns while one runs:
        // it's drawn again when a card of the run changes, or the chat stops or starts running.
        boolean wasRunning = running;
        if (r.has("running")) running = r.optBoolean("running");
        for (int seq : new ArrayList<>(touched)) {
            int g = items.get(seq) == null ? -1 : items.get(seq).optInt("group", -1);
            if (g >= 0 && items.containsKey(g)) touched.add(g);
        }
        if (running != wasRunning) for (Map.Entry<Integer, JSONObject> e : items.entrySet())
            if (e.getValue().optInt("group", -1) == e.getKey()) touched.add(e.getKey());
        // A captcha's outcome came: its pending card above gives way to it.
        for (int seq : new ArrayList<>(touched)) {
            JSONObject d = items.get(seq) == null ? null : captchaOf(items.get(seq));
            if (d == null || "pending".equals(d.optString("state"))) continue;
            String cid = d.optString("captcha");
            for (Map.Entry<Integer, JSONObject> e : items.headMap(seq).entrySet()) {
                JSONObject o = captchaOf(e.getValue());
                if (o != null && cid.equals(o.optString("captcha"))) touched.add(e.getKey());
            }
        }
        for (int seq : touched) if (seq >= from && items.containsKey(seq)) place(seq);
        // Replies new at the end while scrolled up: the "↓" counts them.
        if (enterAfter >= 0 && !atBottom) for (int seq : touched) {
            JSONObject it = items.get(seq);
            if (seq > enterAfter && it != null && "text".equals(it.optString("kind"))) {
                if (unseen == 0) firstUnseen = seq;
                unseen++;
            }
        }
        jump.count(unseen);
        enterAfter = -1;
        if (firstLoad) newMessagesLine();
        earlierButton();
        if (items.isEmpty()) { hintView = emptyView(); content.addView(hintView); }
        if (r.has("typing")) comp.who(Sidebar.typingWho(r, you()));
        applyDraft(r.optJSONObject("draft"));
        bars = r.optJSONObject("status");
        if (echo != null && !echo.isEmpty() && echo.settle(seen(), System.currentTimeMillis())) saveEcho(echoKey, echo);
        drawBars();
        View live = liveSeq >= 0 ? views.get(liveSeq) : null;
        if (liveSeq >= 0 && !items.isEmpty()) liveSeq = -1; // once, at the first load
        ChatFlow.Pos was = firstLoad && live == null ? ChatFlow.place(posKey()) : null;
        View back = was != null && !was.end ? views.get(Integer.parseInt(was.anchor)) : null;
        if (live != null) { if (liveBelow != Integer.MIN_VALUE) toBottomOf(live, liveBelow); else toView(live, liveOff); }
        else if (firstLoad && newLine != null) toView(newLine, Ui.dp(24));
        else if (back != null) toBottomOf(back, was.off);
        else if (atBottom) toEnd(!firstLoad);
    }

    /** Scrolls the transcript to v's top once it's laid out. */
    private void toView(View v) { toView(v, Ui.dp(8)); }

    /** ... with v's top `off` pixels below the top of the screen (negative: above it). */
    private void toView(View v, int off) {
        content.getViewTreeObserver().addOnGlobalLayoutListener(new android.view.ViewTreeObserver.OnGlobalLayoutListener() {
            @Override public void onGlobalLayout() {
                content.getViewTreeObserver().removeOnGlobalLayoutListener(this);
                int y = 0;
                for (View x = v; x != null && x != content; x = x.getParent() instanceof View ? (View) x.getParent() : null) y += x.getTop();
                scroll.scrollTo(0, Math.max(0, y - off));
            }
        });
        content.requestLayout();
    }

    /** An empty chat: a lead says what the desktop says ("What should we work on?" and who
     *  does the work), in the phone's serif; other chats the plain hint. */
    private View emptyView() {
        if (shown == null || !"lead".equals(shown.optString("role"))) return hint("No messages yet.");
        LinearLayout v = Ui.col(this);
        v.setGravity(Gravity.CENTER_HORIZONTAL);
        v.setPadding(Ui.dp(24), Ui.dp(96), Ui.dp(24), Ui.dp(24));
        TextView ask = Ui.title(this, "What should we work on?", 30);
        ask.setGravity(Gravity.CENTER);
        v.addView(ask, Ui.fill());
        String p = run == null ? "" : run.projectLabel();
        TextView sub = Ui.text(this, "The lead plans and delegates to subagents" + (run == null || p.equals("No project") ? "." : " in " + p + "."), 15, Ui.G700);
        sub.setGravity(Gravity.CENTER);
        v.addView(sub, Ui.margins(Ui.fill(), 0, 10, 0, 0));
        return v;
    }

    private void clear() {
        content.removeAllViews();
        newLine = null;
        views.clear();
        hintView = earlier = null;
    }

    /** (Re)draws item seq in its place among the drawn ones. */
    private void place(int seq) {
        View nv = itemView(items.get(seq));
        View ov = views.put(seq, nv);
        int idx;
        if (ov != null) {
            idx = content.indexOfChild(ov);
            content.removeView(ov);
        } else {
            Integer next = views.higherKey(seq);
            idx = next == null ? content.getChildCount() : content.indexOfChild(views.get(next));
        }
        JSONObject it = items.get(seq);
        boolean joined = it != null && joinedAbove(it);
        // A joined bubble is pulled up to 3 dp under the one above (whose padding is 10 dp).
        content.addView(nv, Math.max(0, Math.min(idx, content.getChildCount())), joined ? Ui.margins(Ui.fill(), 0, -7, 0, 0) : Ui.fill());
        // A card new at the end (a reply, my message's card) comes in with WhatsApp's short entry; my own message
        // takes its echo's place without one.
        if (ov == null && enterAfter >= 0 && seq > enterAfter && it != null && !"user".equals(it.optString("kind"))) ChatFlow.enter(nv);
        // The bubble above loses its rounded bottom-right corner when this one joins it.
        Integer above = drawnAbove(seq);
        if (above != null) reshape(above);
    }

    private static final String BUBBLE = "bubble";

    /** Whether user card `it` joins the one drawn above it; never the first card drawn. */
    private boolean joinedAbove(JSONObject it) {
        return it.optBoolean("joined") && it.optInt("seq") > from && drawnAbove(it.optInt("seq")) != null;
    }

    /** The seq of the card drawn above `seq` when it is a user card (hidden cards skipped). */
    private Integer drawnAbove(int seq) {
        for (Integer k = items.lowerKey(seq); k != null && k >= from; k = items.lowerKey(k)) {
            String kind = items.get(k).optString("kind");
            if ("hidden".equals(kind)) continue;
            return "user".equals(kind) ? k : null;
        }
        return null;
    }

    /** Whether the card drawn below user card `seq` joins it. */
    private boolean joinedBelow(int seq) {
        for (Integer k = items.higherKey(seq); k != null; k = items.higherKey(k)) {
            JSONObject n = items.get(k);
            String kind = n.optString("kind");
            if ("hidden".equals(kind)) continue;
            return "user".equals(kind) && n.optBoolean("joined");
        }
        return false;
    }

    /** Redraws the corners of user card `seq`'s bubble. */
    private void reshape(int seq) {
        View v = views.get(seq);
        View b = v == null ? null : v.findViewWithTag(BUBBLE);
        if (b != null) b.setBackground(bubbleShape(joinedAbove(items.get(seq)), joinedBelow(seq)));
    }

    /** A user bubble: 20 dp corners, 6 dp on the right where it joins the bubble above or below. */
    private static android.graphics.drawable.GradientDrawable bubbleShape(boolean top, boolean bottom) {
        android.graphics.drawable.GradientDrawable g = Ui.round(Ui.G100, 0, 20);
        float r = Ui.dp(20), t = Ui.dp(6);
        float tr = top ? t : r, br = bottom ? t : r;
        g.setCornerRadii(new float[] { r, r, tr, tr, br, br, r, r });
        return g;
    }

    private void earlierButton() {
        boolean want = from > 0 && !items.isEmpty();
        if (want && earlier == null) {
            earlier = Ui.button(this, "", false, v -> showEarlier());
            content.addView(earlier, 0, Ui.margins(Ui.fill(), 16, 4, 16, 8));
        } else if (!want && earlier != null) {
            content.removeView(earlier);
            earlier = null;
        }
        if (earlier != null) earlier.setText("Show " + Math.min(from, WINDOW) + " earlier");
    }

    private void showEarlier() {
        int old = from;
        from = Math.max(0, from - WINDOW);
        int before = content.getHeight(), y = scroll.getScrollY();
        for (int seq = from; seq < old; seq++) if (items.containsKey(seq)) place(seq);
        // A run of tool calls that started above: its row moves up to its first card.
        Integer next = items.ceilingKey(old);
        while (next != null && "hidden".equals(items.get(next).optString("kind"))) next = items.higherKey(next);
        if (next != null && items.get(next).has("group")) place(next);
        earlierButton();
        // Keep what was on screen where it was.
        content.getViewTreeObserver().addOnGlobalLayoutListener(new android.view.ViewTreeObserver.OnGlobalLayoutListener() {
            @Override public void onGlobalLayout() {
                content.getViewTreeObserver().removeOnGlobalLayoutListener(this);
                scroll.scrollTo(0, y + content.getHeight() - before);
            }
        });
    }

    /** The "↓" shows while the transcript is a screen or more up from its end, or replies came in unseen; back at
     *  the end, they're seen. */
    private void showJump() {
        if (!loaded) { jump.show(false); return; }
        int up = ChatFlow.fromEnd(scroll, content);
        if (up < Ui.dp(120) && unseen > 0) { unseen = 0; firstUnseen = -1; jump.count(0); }
        jump.show(up > scroll.getHeight() || (unseen > 0 && up >= Ui.dp(120)));
    }

    /** The "↓": glides to the first reply that came in unseen when it's more than a screen up, else to the end. */
    private void jumpDown() {
        View first = firstUnseen >= 0 ? views.get(firstUnseen) : null;
        int end = Math.max(0, content.getHeight() - scroll.getHeight());
        int y = end;
        if (first != null && first.getParent() == content) y = Math.min(end, Math.max(0, first.getTop() - Ui.dp(24)));
        holdV = null;
        scroll.smoothScrollTo(0, y);
        unseen = 0;
        firstUnseen = -1;
        jump.count(0);
    }

    /** Scrolls to the end once the new items are laid out: at once (opening the chat), else gliding (a reply coming
     *  in, a message sent), as WhatsApp. */
    private void toEnd() { toEnd(true); }

    private void toEnd(boolean glide) {
        holdV = null;
        android.view.ViewTreeObserver o = content.getViewTreeObserver();
        o.addOnGlobalLayoutListener(new android.view.ViewTreeObserver.OnGlobalLayoutListener() {
            @Override public void onGlobalLayout() {
                content.getViewTreeObserver().removeOnGlobalLayoutListener(this);
                int end = Math.max(0, content.getHeight() - scroll.getHeight());
                if (glide && end - scroll.getScrollY() < scroll.getHeight() * 2) scroll.smoothScrollTo(0, end);
                else scroll.scrollTo(0, end);
            }
        });
        content.requestLayout();
    }

    private String posKey() { return hub.id + "/" + chatId; }

    /** Where this chat is left (ChatFlow): at its end, or the lowest card on screen and how far its bottom is above
     *  the transcript's bottom edge; and its last card then (for "N new messages" when it's opened again). */
    private void savePlace() {
        if (!loaded || chatId == null || items.isEmpty()) return;
        int last = items.lastKey();
        if (ChatFlow.atEnd(scroll, content, Ui.dp(120))) { ChatFlow.place(posKey(), new ChatFlow.Pos(true, "", 0, last)); return; }
        int[] low = lowest();
        if (low != null) ChatFlow.place(posKey(), new ChatFlow.Pos(false, String.valueOf(low[0]), low[1], last));
    }

    /** The lowest card on screen {seq, px from its bottom up to the transcript's bottom edge (negative: cut off)}, or
     *  null. A place is kept by its bottom, as WhatsApp: what was just above the composer comes back just above it,
     *  whatever the transcript's height while it's placed (the keyboard and composer resize it from the bottom). */
    private int[] lowest() {
        int y = scroll.getScrollY(), b = y + scroll.getHeight();
        int[] best = null;
        int top = Integer.MIN_VALUE;
        for (Map.Entry<Integer, View> e : views.entrySet()) {
            View v = e.getValue();
            if (v.getParent() != content || v.getHeight() == 0 || v.getBottom() <= y || v.getTop() >= b) continue;
            if (v.getTop() > top) { top = v.getTop(); best = new int[] {e.getKey(), b - v.getBottom()}; }
        }
        return best;
    }

    /** Scrolls the transcript, once laid out, so v's bottom is `below` px above its bottom edge, and holds it there
     *  for a moment (hold). */
    private void toBottomOf(View v, int below) {
        content.getViewTreeObserver().addOnGlobalLayoutListener(new android.view.ViewTreeObserver.OnGlobalLayoutListener() {
            @Override public void onGlobalLayout() {
                content.getViewTreeObserver().removeOnGlobalLayoutListener(this);
                holdV = v;
                holdBelow = below;
                holdStart = android.os.SystemClock.uptimeMillis();
                holdUntil = holdStart + 2_500;
                scroll.scrollTo(0, holdY());
                showJump();
            }
        });
        content.requestLayout();
    }

    /** The held place: its card still here, the finger not on the chat, within its moment (a layout change keeps it
     *  a little longer, at most 6 s). */
    private boolean holding() {
        return holdV != null && holdV.isAttachedToWindow() && android.os.SystemClock.uptimeMillis() < holdUntil;
    }

    private int holdY() {
        int y = 0;
        for (View x = holdV; x != null && x != content; x = x.getParent() instanceof View ? (View) x.getParent() : null) y += x.getTop();
        return Math.max(0, y + holdV.getHeight() + holdBelow - scroll.getHeight());
    }

    /** Back to the held place once this layout is done. */
    private void hold() {
        long now = android.os.SystemClock.uptimeMillis();
        holdUntil = Math.min(holdStart + 6_000, Math.max(holdUntil, now + 1_000));
        View hv = holdV;
        ChatFlow.beforeDraw(scroll, () -> { if (holdV == hv && holding()) scroll.scrollTo(0, holdY()); });
    }

    /** Opened again with replies that came while it was away (this run of the app): "N new messages" over the first. */
    private void newMessagesLine() {
        ChatFlow.Pos was = ChatFlow.place(posKey());
        if (was == null || items.isEmpty() || items.lastKey() <= was.last) return;
        int n = 0, first = -1;
        for (Map.Entry<Integer, JSONObject> e : items.tailMap(was.last + 1).entrySet()) {
            if (!"text".equals(e.getValue().optString("kind"))) continue;
            if (first < 0) first = e.getKey();
            n++;
        }
        View at = first < 0 ? null : views.get(first);
        if (at == null || at.getParent() != content) return;
        LinearLayout r = Ui.row(this);
        r.setGravity(Gravity.CENTER);
        r.setPadding(Ui.dp(16), Ui.dp(10), Ui.dp(16), Ui.dp(6));
        View l1 = new View(this), l2 = new View(this);
        l1.setBackgroundColor(Ui.BLUE);
        l2.setBackgroundColor(Ui.BLUE);
        r.addView(l1, new LinearLayout.LayoutParams(0, Ui.dp(1), 1));
        TextView t = Ui.subtitle(Ui.bold(this, n == 1 ? "1 new message" : n + " new messages", 12, Ui.BLUE));
        t.setPadding(Ui.dp(10), 0, Ui.dp(10), 0);
        r.addView(t, new LinearLayout.LayoutParams(-2, -2, 0));
        r.addView(l2, new LinearLayout.LayoutParams(0, Ui.dp(1), 1));
        newLine = r;
        content.addView(r, content.indexOfChild(at), Ui.fill());
    }

    /** The desktop's bars (PROTOCOL.md "status"), then who else is typing. */
    private void drawBars() {
        status.removeAllViews();
        workingText = null;
        // Messages sent from here that the chat doesn't show yet: the user's bubbles, at once.
        Set<String> nowEchoes = new HashSet<>();
        if (echo != null) for (Echo.Msg m : echo.shown()) {
            View ev = echoView(m);
            status.addView(ev, Ui.margins(Ui.fill(), 36, 4, 0, 4));
            nowEchoes.add(m.cid);
            // just sent: it comes in as WhatsApp's does
            if (!drawnEchoes.contains(m.cid) && System.currentTimeMillis() - m.at < 1_000) ChatFlow.enter(ev);
        }
        drawnEchoes = nowEchoes;
        JSONObject b = bars == null ? new JSONObject() : bars;
        // Steers on their way in sit with the turn; "Up next" comes after the bars (drawQueue).
        List<JSONObject> waitingQ = new ArrayList<>();
        JSONArray queue = b.optJSONArray("queue");
        if (queue != null) for (int i = 0; i < queue.length(); i++) {
            JSONObject q = queue.optJSONObject(i);
            if (q == null) continue;
            if (q.optString("intent").isEmpty()) { waitingQ.add(q); continue; }
            LinearLayout w = Ui.col(this);
            w.setGravity(Gravity.END);
            w.addView(caption(Ui.I_REDO, "Steering…"));
            TextView t = Ui.text(this, q.optString("text"), 15, Ui.FG);
            t.setBackground(Ui.round(Ui.G100, 0, 18));
            t.setPadding(Ui.dp(14), Ui.dp(8), Ui.dp(14), Ui.dp(8));
            t.setMaxWidth(maxBubble());
            w.addView(t, Ui.wrap());
            status.addView(w, Ui.margins(Ui.fill(), 36, 4, 0, 4));
        }
        JSONObject waiting = b.optJSONObject("waiting"), working = b.optJSONObject("working"), limit = b.optJSONObject("limit");
        // A hub with the agent strip shows waiting sub-agents there (with Stop all): no waiting bar.
        if (b.optJSONObject("agents") != null) waiting = null;
        if (waiting != null) {
            LinearLayout r = Ui.row(this);
            JSONArray ag = waiting.optJSONArray("agents");
            int n = ag == null ? 0 : ag.length();
            LinearLayout dots = Ui.row(this);
            for (int i = 0; i < Math.min(n, 3); i++) {
                String name = ag.optJSONObject(i) == null ? "?" : ag.optJSONObject(i).optString("name", "?");
                TextView d = Ui.bold(this, name.isEmpty() ? "?" : name.substring(0, 1).toUpperCase(), 11, 0xffffffff);
                d.setGravity(Gravity.CENTER);
                d.setBackground(Ui.round(new int[]{0xff7a6ad8, 0xff3f7fd6, 0xffb07a2a}[i % 3], 0, 11));
                LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22));
                if (i > 0) dp.leftMargin = -Ui.dp(6);
                dots.addView(d, dp);
            }
            r.addView(dots);
            int q = waiting.optInt("queued");
            String text = "Waiting for " + n + (n == 1 ? " sub-agent" : " sub-agents") + " to finish" + (q > 0 ? " · " + q + " queued" : "");
            r.addView(Ui.subtitle(Ui.text(this, text, 14, Ui.G700)), Ui.margins(Ui.weight(), 10, 0, 8, 0));
            r.addView(small("Stop all", () -> post("stop_all")));
            status.addView(r, Ui.margins(Ui.fill(), 0, 4, 0, 4));
        } else if (working != null) {
            LinearLayout r = Ui.row(this);
            r.addView(Ui.icon(this, Ui.I_LOADER, 15, Ui.G700));
            workingText = Ui.subtitle(Ui.text(this, "", 14, Ui.G700));
            workingText.setTag(working);
            r.addView(workingText, Ui.margins(Ui.weight(), 8, 0, 0, 0));
            status.addView(r, Ui.margins(Ui.fill(), 0, 4, 0, 4));
            tick();
        }
        // Its turn is done but something will wake it (hubs from 0.149, PROTOCOL.md "status.wait"):
        // the desktop's amber "Waiting · 2 processes" line.
        JSONObject wait = b.optJSONObject("wait");
        if (wait != null && working == null) {
            LinearLayout r = Ui.row(this);
            r.addView(Ui.dot(this, Ui.AMBER, 8), Ui.margins(new LinearLayout.LayoutParams(Ui.dp(8), Ui.dp(8)), 4, 0, 3, 0));
            r.addView(Ui.subtitle(Ui.text(this, wait.optString("text", "Waiting"), 14, Ui.AMBER)), Ui.margins(Ui.weight(), 8, 0, 0, 0));
            status.addView(r, Ui.margins(Ui.fill(), 0, 4, 0, 4));
        }
        asks(b.optJSONArray("asks"));
        if (limit != null) {
            LinearLayout r = Ui.row(this);
            r.addView(Ui.icon(this, Ui.I_CLOCK, 15, Ui.AMBER));
            r.addView(Ui.text(this, limit.optString("text"), 14, Ui.G900), Ui.margins(Ui.weight(), 8, 0, 8, 0));
            status.addView(r, Ui.margins(Ui.fill(), 0, 4, 0, 4));
            // The chips under the line: a phone is too narrow for three beside the text.
            LinearLayout acts = Ui.row(this);
            acts.addView(small("Continue now", () -> post("continue")));
            if (limit.optBoolean("can_cancel")) acts.addView(small("Cancel", () -> post("cancel_limit")), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
            // Continue on another account of the provider (hubs from 0.48 send `targets`). Pinned to its
            // account instead (hubs from 0.189 send `pinned`): it waits for the reset, and a second row
            // lets it go on on another account this once (the pin stays), or unpins it.
            JSONArray targets = limit.optJSONArray("targets");
            boolean pinned = limit.optJSONObject("pinned") != null;
            if (!pinned && targets != null && targets.length() > 0) acts.addView(small("Continue on…", () -> continueOn(targets)), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
            status.addView(acts, Ui.margins(Ui.fill(), 23, 0, 0, 4));
            if (pinned) {
                LinearLayout pins = Ui.row(this);
                pins.addView(small("Use another account this time", this::useOther));
                // A project's pin is unpinned in its project sheet, not here.
                if ("chat".equals(limit.optJSONObject("pinned").optString("scope"))) pins.addView(small("Unpin", () -> pin(null)), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
                status.addView(pins, Ui.margins(Ui.fill(), 23, 2, 0, 4));
            }
        }
        // The project isn't on the chat's PC (a project another PC shares; hubs from 0.62).
        JSONObject folder = b.optJSONObject("folder");
        if (folder != null) {
            boolean cloning = folder.optBoolean("cloning");
            LinearLayout r = Ui.row(this);
            r.addView(Ui.icon(this, cloning ? Ui.I_LOADER : Ui.I_FOLDER, 15, cloning ? Ui.G700 : Ui.AMBER));
            r.addView(Ui.text(this, folder.optString("text"), 14, Ui.G900), Ui.margins(Ui.weight(), 8, 0, 8, 0));
            status.addView(r, Ui.margins(Ui.fill(), 0, 4, 0, 4));
            if (!cloning) {
                LinearLayout acts = Ui.row(this);
                // Hubs from 0.65 name the action: "Use a folder here" for a project without Git.
                String action = folder.optString("action", "Clone here");
                String note = folder.optString("action_note", "The project is cloned into this folder on the PC, or used from it when it's already there.");
                acts.addView(small(action, () -> cloneHere(folder.optString("suggested", ""), action, note)));
                JSONObject owner = folder.optJSONObject("owner");
                if (owner != null) acts.addView(small("Run on " + owner.optString("name"), this::runOnOwner), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
                status.addView(acts, Ui.margins(Ui.fill(), 23, 0, 0, 4));
            }
        }
        drawQueue(waitingQ, b.optBoolean("held"), b.optBoolean("can_steer"));
        // Held with nothing queued: Resume asks the agent to go on instead (ts resume.ts), as the desktop's.
        comp.follow(b.optBoolean("can_steer"), b.optBoolean("held") && queue != null && queue.length() > 0, FOLLOW_UP);
        comp.history(!items.isEmpty());
        strip(b.optJSONObject("agents"));
        // Its suggestion in the empty composer (Suggest.java).
        Suggest.set(comp, b.optString("suggestion", ""));
        status.setVisibility(status.getChildCount() > 0 ? View.VISIBLE : View.GONE);
        comp.running(running);
    }

    /** The desktop's agent strip over the composer (agentstrip.rs, PROTOCOL.md "status.agents"):
     *  folded into one title row from three agents on, a per-screen choice the hub only defaults. */
    private void strip(JSONObject s) {
        stripRows.clear();
        JSONArray rows = s == null ? null : s.optJSONArray("rows");
        if (rows == null || rows.length() == 0) { stripAsk(""); return; }
        int n = rows.length();
        boolean folded = s.optBoolean("folded") && Labels.stopAll(n);
        boolean open = Labels.rowsOpen(n, folded, stripOpen);
        LinearLayout box = Ui.col(this);
        box.setBackground(Ui.round(Ui.BG2, Ui.LINE, 16));
        box.setPadding(Ui.dp(2), Ui.dp(2), Ui.dp(2), Ui.dp(2));
        if (Labels.header(n, s.optBoolean("header", folded))) {
            LinearLayout h = Ui.row(this);
            h.setPadding(Ui.dp(10), 0, 0, 0);
            h.setMinimumHeight(Ui.dp(44));
            LinearLayout marks = Ui.row(this);
            for (int i = 0; i < Math.min(n, 4); i++) {
                JSONObject r = rows.optJSONObject(i);
                View m = Ui.accountMark(this, r == null ? "" : r.optString("logo"), "", 18);
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(Ui.dp(18), Ui.dp(18));
                if (i > 0) lp.leftMargin = -Ui.dp(4);
                marks.addView(m, lp);
            }
            h.addView(marks);
            StringBuilder names = new StringBuilder();
            for (int i = 0; i < n; i++) {
                JSONObject r = rows.optJSONObject(i);
                if (r != null) names.append(names.length() > 0 ? ", " : "").append(r.optString("name"));
            }
            h.addView(Ui.bold(this, s.optString("title"), 14, Ui.FG), Ui.margins(Ui.wrap(), 8, 0, 0, 0));
            h.addView(Ui.subtitle(Ui.text(this, "  ·  " + names, 14, Ui.G700)), Ui.weight());
            // Folded it unfolds; unfolded (it says what's queued) it opens the Agents panel.
            h.setBackground(Ui.press(0, 0, 14));
            if (folded) {
                h.addView(Ui.icon(this, open ? Ui.I_UP_CHEVRON : Ui.I_DOWN, 13, Ui.G700), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
                h.setOnClickListener(v -> { stripOpen = !open; drawBars(); });
            } else h.setOnClickListener(v -> openRight());
            // `POST stop_all`, which asks first. Its right edge lines up with the rows' stop discs.
            if (Labels.stopAll(n)) h.addView(stripChip("Stop all", true, () -> stopAll(n)), Ui.margins(Ui.wrap(), 8, 0, STOP_INSET, 0));
            box.addView(h, Ui.fill());
        }
        if (open) for (int i = 0; i < n; i++) {
            JSONObject r = rows.optJSONObject(i);
            if (r != null) box.addView(stripRow(r, i), Ui.fill());
        }
        status.addView(box, Ui.margins(Ui.fill(), 0, 4, 0, 4));
        // A "Stop api?" whose agent finished (or folded away) goes with it.
        stripAsk(stripRows.containsKey(stripAsk) ? stripAsk : "");
    }

    /** One agent: mark, name and its working dot, and a red stop that turns the row into
     *  "Stop api? Cancel / Stop" (the desktop's on hover; a phone has none, so it stays). */
    private View stripRow(JSONObject r, int nth) {
        String id = r.optString("id");
        String name = r.optString("name");
        LinearLayout row = Ui.row(this);
        row.setPadding(Ui.dp(10), 0, 0, 0);
        row.setMinimumHeight(Ui.dp(48));
        row.setBackground(Ui.press(0, 0, 14));
        row.addView(Ui.accountMark(this, r.optString("logo"), r.optString("badge"), 22));
        // Name and dot together, the name giving way on a narrow screen (a wrap-content row
        // shrinks its weighted child only when it overflows).
        LinearLayout idle = Ui.row(this);
        LinearLayout named = Ui.row(this);
        named.addView(Ui.subtitle(Ui.bold(this, name, 15, Ui.FG)), new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        named.addView(new Pulse(this, nth * 0.37f), new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22)));
        FrameLayout slot = new FrameLayout(this);
        slot.addView(named, new FrameLayout.LayoutParams(-2, -2, Gravity.START | Gravity.CENTER_VERTICAL));
        idle.addView(slot, Ui.weight());
        idle.addView(stripStop("Stop " + name, () -> stripAsk(id)), new LinearLayout.LayoutParams(Ui.dp(44), Ui.dp(44)));
        row.addView(idle, Ui.margins(Ui.weight(), 8, 0, 2, 0));
        LinearLayout ask = Ui.row(this);
        ask.addView(Ui.subtitle(Ui.text(this, "Stop " + name + "?", 14, Ui.G900)), Ui.weight());
        ask.addView(stripChip("Cancel", false, () -> stripAsk("")), Ui.margins(Ui.wrap(), 8, 0, 0, 0));
        ask.addView(stripChip("Stop", true, () -> {
            stripAsk("");
            Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + id + "/stop", null), x -> load(false));
        }), Ui.margins(Ui.wrap(), 6, 0, STOP_INSET, 0));
        row.addView(ask, Ui.margins(Ui.weight(), 8, 0, 0, 0));
        stripRows.put(id, new View[]{idle, ask});
        // Touching another row answers an open "Stop api?" with Cancel.
        row.setOnTouchListener((v, e) -> {
            if (e.getActionMasked() == android.view.MotionEvent.ACTION_DOWN && !stripAsk.isEmpty() && !stripAsk.equals(id)) stripAsk("");
            return false;
        });
        row.setOnClickListener(v -> open(this, hub, id));
        // The desktop's hover: model, task and how long it has run.
        row.setOnLongClickListener(v -> {
            long secs = Math.max(0, (System.currentTimeMillis() - r.optLong("since_ms")) / 1000);
            String el = secs < 60 ? secs + "s" : secs < 3600 ? secs / 60 + "m" : secs / 3600 + "h " + secs % 3600 / 60 + "m";
            String task = r.optString("task");
            Ui.dialog(this).setTitle(name)
                    .setMessage(r.optString("model") + (task.isEmpty() ? "" : "\n\n" + task) + "\n\nWorking for " + el)
                    .setNegativeButton("Close", null)
                    .setPositiveButton("Open", (d, w) -> open(this, hub, id))
                    .show();
            return true;
        });
        return row;
    }

    /** Where the strip's red stops end, from its inner right edge (dp): a row's 30 dp disc sits
     *  centred in its 44 dp target, which keeps 2 dp from the edge; Stop all and Stop line up. */
    private static final int STOP_INSET = 2 + (44 - 30) / 2;

    /** A row's stop: the composer's red disc, small, in a 44 dp tap target. */
    private View stripStop(String description, Runnable on) {
        FrameLayout f = new FrameLayout(this);
        f.setBackground(Ui.press(0, 0, 22));
        TextView stop = Ui.icon(this, Ui.I_STOP, 14, Ui.ON_STOP);
        stop.setBackground(Ui.round(Ui.STOP, 0, 15));
        f.addView(stop, new FrameLayout.LayoutParams(Ui.dp(30), Ui.dp(30), Gravity.CENTER));
        f.setContentDescription(description);
        f.setOnClickListener(v -> on.run());
        return f;
    }

    /** A strip chip: 28 dp to the eye, 44 dp to the thumb; `stop` makes it the red one. */
    private TextView stripChip(String label, boolean stop, Runnable on) {
        TextView t = Ui.bold(this, label, 13, stop ? Ui.ON_STOP : Ui.FG);
        t.setSingleLine(true);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(Ui.dp(44));
        // Background first: an InsetDrawable brings its own padding, which would replace ours.
        t.setBackground(new android.graphics.drawable.InsetDrawable(stop ? Ui.press(Ui.STOP, 0, 14) : Ui.press(Ui.CARD, Ui.LINE, 14), 0, Ui.dp(8), 0, Ui.dp(8)));
        t.setPadding(Ui.dp(12), 0, Ui.dp(12), 0);
        t.setOnClickListener(v -> on.run());
        return t;
    }

    /** Opens the "Stop api?" of the agent `id` ("": none), one at a time; it cancels itself
     *  after a few seconds untouched. */
    private void stripAsk(String id) {
        // Redrawn with the same one open (a refresh), its countdown goes on.
        if (!id.equals(stripAsk)) {
            Ui.main.removeCallbacks(stripAskEnd);
            if (!id.isEmpty()) Ui.main.postDelayed(stripAskEnd, 5000);
        }
        stripAsk = id;
        for (Map.Entry<String, View[]> e : stripRows.entrySet()) {
            boolean asking = e.getKey().equals(id);
            e.getValue()[0].setVisibility(asking ? View.GONE : View.VISIBLE);
            e.getValue()[1].setVisibility(asking ? View.VISIBLE : View.GONE);
        }
    }

    private final Runnable stripAskEnd = () -> stripAsk("");

    /** Stop all asks first, as the desktop's dialog does (undo.rs `stop_all_dialog`); the lead's
     *  queued messages wait, held, for Resume. */
    private void stopAll(int n) {
        String subs = n == 1 ? "1 running sub-agent" : n + " running sub-agents";
        android.app.AlertDialog d = Ui.dialog(this).setTitle(running ? "Stop the main agent and " + subs + "?" : "Stop " + subs + "?")
                .setMessage("Sub-agent queues are cleared; your queued messages wait until you resume. Finished work and transcripts stay.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Stop all", (x, w) -> Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + chatId + "/stop_all", new JSONObject().put("hold", true)), r -> load(false)))
                .show();
        d.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setTextColor(Ui.RED);
    }

    /** The strip's working dot (agentstrip::working_dot); `offset` keeps a row out of step with
     *  its neighbours. It reposts a frame only while drawn, so it rests off screen or in the background. */
    static final class Pulse extends View {
        private final android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final float offset;

        Pulse(Context c, float offset) {
            super(c);
            this.offset = offset;
        }

        @Override
        protected void onDraw(android.graphics.Canvas c) {
            float phase = (android.os.SystemClock.uptimeMillis() / 1600f + offset) % 1f;
            float ease = 1 - (1 - phase) * (1 - phase) * (1 - phase);
            float cx = getWidth() / 2f, cy = getHeight() / 2f;
            paint.setColor(Ui.BLUE);
            paint.setAlpha(Math.round(255 * 0.5f * (1 - ease)));
            c.drawCircle(cx, cy, Ui.dp(4) * (0.6f + 1.4f * ease) * 1.25f, paint);
            paint.setAlpha(255);
            c.drawCircle(cx, cy, Ui.dp(3.5f), paint);
            if (isShown()) postInvalidateDelayed(50);
        }

        @Override
        public void onVisibilityAggregated(boolean visible) {
            super.onVisibilityAggregated(visible);
            if (visible) invalidate();
        }
    }

    /** The chat's key requests (hubs that send `status.asks`): what is asked, and Dismiss. Keys are allowed on the PC, never here. */
    private void asks(JSONArray list) {
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject k = list.optJSONObject(i);
            if (k == null) continue;
            boolean passed = k.optBoolean("passed");
            String id = k.optString("id");
            LinearLayout card = Ui.col(this);
            card.setBackground(Ui.round(Ui.CARD, passed ? Ui.LINE : Ui.AMBER, 16));
            card.setPadding(Ui.dp(14), Ui.dp(12), Ui.dp(14), Ui.dp(12));
            LinearLayout head = Ui.row(this);
            head.addView(Ui.icon(this, Ui.I_LOCK, 15, passed ? Ui.G700 : Ui.AMBER));
            head.addView(Ui.bold(this, k.optString("text"), 14, Ui.FG), Ui.margins(Ui.weight(), 8, 0, 0, 0));
            card.addView(head, Ui.fill());
            String reason = k.optString("reason");
            if (!reason.isEmpty()) {
                TextView why = Ui.text(this, reason, 14, Ui.G900);
                why.setMaxLines(6);
                why.setEllipsize(android.text.TextUtils.TruncateAt.END);
                card.addView(why, Ui.margins(Ui.fill(), 0, 6, 0, 0));
            }
            card.addView(Ui.text(this, (passed ? "Asked earlier; the chat has moved on. " : "") + ("value".equals(k.optString("kind")) ? "The key can only be entered in Hub on the PC, not on the phone." : "Answer it in Hub on the PC."), 13, Ui.G700), Ui.margins(Ui.fill(), 0, 6, 0, 8));
            card.addView(small(passed ? "Dismiss" : "Deny", () -> dismissAsk(id)), Ui.wrap());
            status.addView(card, Ui.margins(Ui.fill(), 0, 4, 0, 4));
        }
    }

    private void dismissAsk(String id) {
        Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + chatId + "/dismiss_ask", new JSONObject().put("ask", id)), r -> load(false));
    }

    private TextView small(String label, Runnable on) {
        TextView t = Ui.bold(this, label, 13, Ui.FG);
        t.setPadding(Ui.dp(12), Ui.dp(6), Ui.dp(12), Ui.dp(6));
        t.setBackground(Ui.press(Ui.CARD, Ui.LINE, 14));
        t.setOnClickListener(v -> on.run());
        return t;
    }

    /** "Working… · 1 sub-agent running · 12s": the elapsed part counts here, once a second. */
    private final Runnable ticker = this::tick;

    private void tick() {
        Ui.main.removeCallbacks(ticker);
        if (workingText == null || isFinishing()) return;
        JSONObject w = (JSONObject) workingText.getTag();
        long s = Math.max(0, (System.currentTimeMillis() - w.optLong("since_ms")) / 1000);
        String el = s < 60 ? s + "s" : s / 60 + "m " + s % 60 + "s";
        String text = w.optString("text", "Working…");
        workingText.setText(text + " · " + el);
        // The line follows the PC's events; one missed (its Hub restarted, the way dropped) would leave it working
        // forever: while it shows, the chat is read again now and then, and an idle chat's answer takes it away.
        long now = System.currentTimeMillis();
        if (front && now - workingCheck >= WORKING_CHECK_MS) {
            if (workingCheck != 0) load(false);
            workingCheck = now;
        }
        Ui.main.postDelayed(ticker, 1000);
    }

    /** How often a shown working line is checked with the PC (tick). */
    private static final long WORKING_CHECK_MS = 20_000;
    private long workingCheck;

    /** The limit line's Continue on…: a sheet of the accounts the hub offers; the chat moves
     *  to the one picked and continues there (`POST continue_on`). */
    private void continueOn(JSONArray targets) {
        List<Sheet.Option> o = new ArrayList<>();
        for (int i = 0; i < targets.length(); i++) {
            JSONObject t = targets.optJSONObject(i);
            if (t == null) continue;
            String name = t.optString("name", t.optString("id"));
            int dot = name.indexOf(" · ");
            o.add(new Sheet.Option(t.optString("id"), dot > 0 ? name.substring(0, dot) : name, dot > 0 ? name.substring(dot + 3) : "", true));
        }
        Sheet.pick(this, "Continue on", "This account is at its usage limit. The chat moves to the one you pick and goes on there now.", o, null, id -> {
            JSONObject body = new JSONObject();
            try { body.put("account", id); } catch (Exception ignored) { }
            Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + chatId + "/continue_on", body), r -> load(false));
        });
    }

    /** The pinned limit line's Use another account this time: it goes on now on another account of
     *  its provider; the pin stays, and it goes back after the reset (`POST use_other`). */
    private void useOther() {
        Ui.bg(this, () -> folderCall("use_other", null), r -> load(false));
    }

    /** The folder line's Clone here (or Use a folder here): where on the PC (the hub suggests the
     *  owner's place under this PC's home; a folder that already holds the project is used as it is). */
    private void cloneHere(String suggested, String action, String note) {
        EditText e = Ui.input(this, "Folder on the PC", false);
        e.setText(suggested);
        FrameLayout f = new FrameLayout(this);
        f.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), 0);
        f.addView(e);
        Ui.dialog(this).setTitle(action).setMessage(note)
                .setView(f).setNegativeButton("Cancel", null)
                .setPositiveButton(action.startsWith("Clone") ? "Clone" : "Use it", (d, w) -> {
                    String p = e.getText().toString().trim();
                    if (p.isEmpty()) return;
                    Ui.bg(this, () -> folderCall("clone", new JSONObject().put("path", p)), r -> load(false));
                }).show();
    }

    /** The folder line's Run on <owner>: the chat starts on the PC that has the project; open it. */
    private void runOnOwner() {
        Ui.bg(this, () -> folderCall("run_on", null), r -> {
            String id = r.optString("id");
            if (id.isEmpty() || r.isNull("id")) { refreshState(); return; }
            open(this, hub, id);
            finish();
        });
    }

    /** A folder line action; a hub without it (404) says to update Harbor there. */
    private JSONObject folderCall(String action, JSONObject body) throws Exception {
        try {
            return hub.call("POST", "/v1/chats/" + chatId + "/" + action, body);
        } catch (Hub.ApiError x) {
            if (x.code == 404) throw new Hub.ApiError(404, "Update Hub on that PC to do this from the phone.");
            throw x;
        }
    }

    private void post(String action) {
        Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + chatId + "/" + action, null), r -> load(false));
    }

    private String you() {
        JSONObject st = Hub.states.get(hub.id);
        return st == null ? "" : st.optString("you", "");
    }

    // ---- run settings and typing ----

    /** A run-settings pick: PATCH the chat; the hub answers with the chat as it is now. */
    private void change(String field, Object value) {
        // The account pin's row: its own call.
        if ("pin".equals(field)) { pin(value instanceof String ? (String) value : null); return; }
        JSONObject body = new JSONObject();
        try { body.put(field, value); } catch (Exception ignored) { }
        Ui.bg(this, () -> hub.call("PATCH", "/v1/chats/" + chatId, body), r -> {
            JSONObject c = r.optJSONObject("chat");
            // A started chat moving to another device: the hub moves it in the background.
            String to = c == null || c.isNull("moving_to") ? "" : c.optString("moving_to", "");
            if (!to.isEmpty()) Ui.toast(this, "Moving to " + to + "…");
            if (c != null) {
                JSONObject st = Hub.states.get(hub.id);
                if (st != null) replaceChat(st, c);
                showChat(c);
            } else refreshState();
        });
    }

    /** Keeps the chat on account `to` (null: unpins it; `POST pin`, PROTOCOL.md "Account pins"): the
     *  hub moves it there now or when its running turn ends, and answers what it did and the chat. */
    private void pin(String to) {
        JSONObject body = new JSONObject();
        try { body.put("account", to == null ? JSONObject.NULL : to); } catch (Exception ignored) { }
        Ui.bg(this, () -> folderCall("pin", body), r -> {
            String said = r.optString("text", "");
            if (!said.isEmpty()) Ui.toast(this, said);
            JSONObject c = r.optJSONObject("chat");
            if (c != null) {
                JSONObject st = Hub.states.get(hub.id);
                if (st != null) replaceChat(st, c);
                showChat(c);
            } else refreshState();
            // The limit bar's choices follow the pin.
            load(false);
        });
    }

    /** A broken pin's Pick another account: the account picker (the hub moves the pin to the one picked). */
    private void pickAccount() {
        if (run == null) return;
        if (!run.can("account")) { Ui.toast(this, "The account can't change now: " + run.why("account")); return; }
        run.pickAccount(this, this::change);
    }

    /** The slash menu's Harbor commands: /model and /effort open their pickers, /new a new chat
     *  in the project; /plan, /default, /fork, /settle and /clear-queue act on the PC, as its
     *  composer does them. */
    private void harbor(String command) {
        if ("model".equals(command)) {
            if (run != null) run.pickModel(this, this::change);
            return;
        }
        if ("effort".equals(command)) {
            if (run != null) run.pickEffort(this, this::change);
            return;
        }
        if ("new".equals(command)) {
            Intent i = new Intent(this, NewChat.class).putExtra("hub", hub.id);
            if (run != null && !run.project.isEmpty()) i.putExtra("project", run.project);
            startActivity(i);
            return;
        }
        if ("fork".equals(command) || "settle".equals(command) || "clear-queue".equals(command)) {
            Ui.bg(this, () -> slash.call("POST", "/v1/chats/" + chatId + "/slash", new JSONObject().put("command", command)), r -> {
                if ("fork".equals(command)) {
                    // Its id on the PC that forked it: by the state's ids when that's another PC.
                    if (slash.elsewhere() || r.optString("id").isEmpty()) { refreshState(); Ui.toast(this, "Forked: the new chat is in the list"); }
                    else open(this, hub, r.optString("id"));
                } else if ("settle".equals(command)) {
                    Ui.toast(this, "Settled");
                    // On to its project's main chat, as the desktop does.
                    Chats.landAfterSettle(this, hub, chatId, this::refreshState);
                } else {
                    int n = r.optInt("dropped");
                    Ui.toast(this, n == 1 ? "Dropped 1 waiting message" : "Dropped " + n + " waiting messages");
                    refreshState();
                }
            });
            return;
        }
        // To the PC that gave the menu (the one calls go to may not have it).
        Ui.bg(this, () -> slash.call("POST", "/v1/chats/" + chatId + "/slash", new JSONObject().put("command", command)), r -> {
            JSONObject c = r.optJSONObject("chat");
            // From another PC its answer has that PC's ids: the state says it with ours.
            if (c == null || slash.elsewhere()) {
                refreshState();
                Ui.toast(this, "plan".equals(command) ? "Read only: this chat reads and plans, and changes nothing" : "Back from read only");
                return;
            }
            JSONObject st = Hub.states.get(hub.id);
            if (st != null) replaceChat(st, c);
            showChat(c);
            Ui.toast(this, "plan".equals(command) ? "Read only: this chat reads and plans, and changes nothing" : "Permission: " + run.accessLabel());
        });
    }

    @Override
    public void onBackPressed() {
        if (!drawerOpen() && !rightOpen() && slash != null && (slash.back() || tags.back())) return;
        super.onBackPressed();
    }

    private static void replaceChat(JSONObject st, JSONObject c) {
        JSONArray a = st.optJSONArray("chats");
        if (a == null) return;
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null && o.optString("id").equals(c.optString("id"))) { try { a.put(i, c); } catch (Exception ignored) { } return; }
        }
    }

    // ---- the shared draft (PROTOCOL.md "Typing"): the same composer on every device ----

    /** What the composer holds, as typing reports carry it. */
    private JSONObject draftJson() {
        JSONObject d = new JSONObject();
        try { d.put("text", composer.getText().toString()).put("files", attach.ids()).put("mentions", mentions); } catch (Exception ignored) { }
        return d;
    }

    private boolean emptyDraft() {
        return composer.getText().toString().trim().isEmpty() && !attach.any() && mentions.length() == 0;
    }

    /** An edit here (text, files, mentions): the draft goes to the hub at most every 400 ms
     *  while it changes (the last one always goes), and every 3 s anyway while the user types;
     *  the lease runs out 6 s after. An emptied composer empties the draft everywhere. */
    private void typed() {
        Swap.input();
        Swap.dirty();
        if (comp != null) comp.again();
        if (applying || composer == null) return;
        // Editing a queued message isn't writing a draft: nothing goes to the other devices.
        if (editId != 0) return;
        editedAt = System.currentTimeMillis();
        ownDraft = true;
        Ui.main.removeCallbacks(draftPing);
        if (emptyDraft()) { typing(false, true); return; }
        long wait = typedAt + 400 - System.currentTimeMillis();
        if (wait <= 0) pingDraft();
        else Ui.main.postDelayed(draftPing, wait);
    }

    private void pingDraft() {
        if (composer == null || gone || emptyDraft()) return;
        String d = draftJson().toString();
        long now = System.currentTimeMillis();
        if (d.equals(sentDraft) && now - typedAt < 3000) return;
        typedAt = now;
        sentDraft = d;
        typing(true, true);
    }

    /** on: still typing; withDraft: the composer's content goes too (off and empty: the
     *  draft empties everywhere; off without it: only the lease ends, e.g. leaving the chat). */
    private void typing(boolean on, boolean withDraft) {
        if (!on) Ui.main.removeCallbacks(draftPing);
        if (!on && typedAt == 0 && !withDraft) return;
        if (!on) { typedAt = 0; sentDraft = null; }
        Hub h = hub;
        String id = chatId;
        JSONObject d = withDraft ? draftJson() : null;
        Ui.pool.execute(() -> {
            try {
                JSONObject b = new JSONObject().put("typing", on).put("kind", "phone");
                if (d != null) {
                    b.put("draft", d);
                    // Hubs before 0.64 keep the end of the text only.
                    String t = d.optString("text");
                    b.put("text", t.substring(Math.max(0, t.length() - 500)));
                }
                h.call("POST", "/v1/chats/" + id + "/typing", b);
            } catch (Exception ignored) { }
        });
    }

    /** The chat's shared draft from the hub into this composer: one newer than the last seen,
     *  written on another device, unless this composer was edited in the last second (it's
     *  tried again then). The same rules as the desktop (api::should_apply). */
    private void applyDraft(JSONObject d) {
        if (d == null || composer == null) return;
        long rev = d.optLong("rev");
        if (rev <= appliedRev) return;
        String by = d.optString("by");
        if (!by.isEmpty() && by.equals(you())) {
            appliedRev = rev;
            // After a live restart the text is back already; the files and mentions come from here.
            if (liveDraft) {
                liveDraft = false;
                if (d.has("files")) attach.setRemote(d.optJSONArray("files"), chatId);
                JSONArray ms = d.optJSONArray("mentions");
                if (ms != null && ms.length() > 0) { mentions = ms; drawMentions(); tags.rehighlight(); }
            }
            return;
        }
        liveDraft = false;
        long wait = editedAt + 1000 - System.currentTimeMillis();
        // Editing a queued message: the composer holds that message; the draft comes in once the edit ends.
        if (editId != 0) wait = Math.max(wait, 1000);
        if (wait > 0) {
            pendingDraft = d;
            Ui.main.removeCallbacks(retryDraft);
            Ui.main.postDelayed(retryDraft, wait);
            return;
        }
        appliedRev = rev;
        ownDraft = false;
        applying = true;
        try {
            String text = d.optString("text");
            if (!text.equals(composer.getText().toString())) {
                int sel = composer.getSelectionEnd();
                boolean atEnd = sel < 0 || sel >= composer.length();
                composer.setText(text);
                composer.setSelection(atEnd ? text.length() : Math.min(sel, text.length()));
            }
            // Another PC's chat leaves `files` out: the files here stay.
            if (d.has("files")) attach.setRemote(d.optJSONArray("files"), chatId);
            JSONArray ms = d.optJSONArray("mentions");
            mentions = ms == null ? new JSONArray() : ms;
            drawMentions();
            tags.rehighlight();
        } finally {
            applying = false;
        }
    }

    /** A chat from the `$` list: a mention in the draft (once), as the desktop's composer adds it.
     *  Its title (the row's `label`) is what Tags writes in the text: that's the mention. */
    private void mentionChat(JSONObject row) {
        String gid = row.optString("chat");
        if (gid.isEmpty()) return;
        for (int i = 0; i < mentions.length(); i++) {
            JSONObject m = mentions.optJSONObject(i);
            if (m != null && "chat".equals(m.optString("kind")) && gid.equals(m.optString("chat"))) return;
        }
        try {
            String title = row.optString("label", row.optString("title")).trim();
            mentions.put(new JSONObject().put("kind", "chat").put("chat", gid).put("title", title).put("from", row.optString("line")));
        } catch (Exception ignored) { }
        drawMentions();
        typed();
    }

    /** The titles of the chats the draft mentions, highlighted in the composer. */
    private List<String> chatTitles() {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < mentions.length(); i++) {
            JSONObject m = mentions.optJSONObject(i);
            if (m != null && "chat".equals(m.optString("kind"))) out.add(m.optString("title"));
        }
        return out;
    }

    /** The draft's mentions as the message keeps them (src/usertext.rs `kept`): a chat whose
     *  title was taken out of the text is no longer mentioned. */
    private JSONArray kept(String text) {
        JSONArray out = new JSONArray();
        for (int i = 0; i < mentions.length(); i++) {
            JSONObject m = mentions.optJSONObject(i);
            if (m == null) continue;
            String title = m.optString("title");
            if (!"chat".equals(m.optString("kind")) || title.trim().isEmpty() || text.contains(title)) out.put(m);
        }
        return out;
    }

    /** A mentioned chat's chip: tap opens that chat. */
    private void openMentioned(JSONObject m) {
        String gid = m.optString("chat");
        if (!gid.isEmpty()) open(this, hub, gid);
    }

    /** The messages the draft mentions, as chips over the composer (a tap on ✕ drops one). A
     *  mentioned chat has no chip: it's its title in the text, highlighted. */
    private void drawMentions() {
        comp.mentions.removeAllViews();
        int chips = 0;
        for (int i = 0; i < mentions.length(); i++) {
            JSONObject m = mentions.optJSONObject(i);
            if (m == null || "chat".equals(m.optString("kind"))) continue;
            chips++;
            String q = m.optString("text").replaceAll("\\s+", " ").trim();
            if (q.length() > 80) q = q.substring(0, 80) + "…";
            TextView t = Ui.text(this, "❝ " + m.optString("from") + ": " + (m.optBoolean("excerpt") ? "\"" + q + "\"" : q) + "  ✕", 13, Ui.FG);
            t.setSingleLine(true);
            t.setEllipsize(android.text.TextUtils.TruncateAt.END);
            t.setPadding(Ui.dp(10), Ui.dp(6), Ui.dp(10), Ui.dp(6));
            t.setBackground(Ui.round(Ui.G100, 0, 14));
            final int at = i;
            t.setOnClickListener(v -> { mentions.remove(at); drawMentions(); typed(); });
            comp.mentions.addView(t, Ui.margins(Ui.fill(), 8, 6, 8, 0));
        }
        comp.mentions.setVisibility(chips == 0 ? View.GONE : View.VISIBLE);
        comp.again();
    }

    /** The images and videos of card {@code seq} in the order it shows them (its large ones,
     *  then its strip), each once, as the desktop's viewer browses them (view.rs `gallery`): a
     *  tap on any of them opens the viewer here, and swipes go on to the others. */
    @Override public List<Images.Src> gallery(int seq) {
        List<Images.Src> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        JSONObject it = items.get(seq);
        if (it == null || "hidden".equals(it.optString("kind"))) return out;
        JSONArray media = it.optJSONArray("media"), rest = notShown(it);
        for (JSONArray list : new JSONArray[]{media, rest}) {
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject m = list.optJSONObject(i);
                if (m == null) continue;
                String url = m.optString("url");
                if (!url.isEmpty() && seen.add(url)) out.add(FilePreview.Item.of(hub, m).src());
            }
        }
        return out;
    }

    private boolean hasImages(JSONObject it) {
        for (Images.Src s : gallery(it.optInt("seq"))) if (!s.video()) return true;
        return false;
    }

    /** A card's `images` without those its `media` already draws large. */
    /** What a reply draws at one place among its blocks (Render.text): its images and videos,
     *  then the files it attached there (theirs have `meta`). */
    private View placed(Hub hub, JSONArray here, JSONArray media, int seq) {
        JSONArray shown = new JSONArray(), files = new JSONArray();
        for (int i = 0; i < here.length(); i++) {
            JSONObject m = here.optJSONObject(i);
            if (m != null) (m.has("meta") ? files : shown).put(m);
        }
        View a = shown.length() == 0 ? null : FilePreview.large(this, hub, shown, media, seq);
        View b = FilePreview.cards(this, attached(files));
        if (a == null || b == null) return a != null ? a : b;
        LinearLayout col = Ui.col(this);
        col.addView(a, Ui.fill());
        col.addView(b, Ui.margins(Ui.fill(), 0, 8, 0, 0));
        return col;
    }

    /** The files a reply attached: each card with Download. */
    private List<FilePreview.Item> attached(JSONArray files) {
        List<FilePreview.Item> out = FilePreview.Item.list(hub, files);
        for (FilePreview.Item f : out) f.download = true;
        return out;
    }

    /** The items of a card's list that carry no place among its blocks (no `after`). */
    private static JSONArray unplaced(JSONArray all) {
        JSONArray out = new JSONArray();
        for (int i = 0; all != null && i < all.length(); i++) {
            JSONObject m = all.optJSONObject(i);
            if (m != null && !m.has("after")) out.put(m);
        }
        return out;
    }

    private static JSONArray notShown(JSONObject it) {
        JSONArray images = it.optJSONArray("images"), media = it.optJSONArray("media");
        if (images == null || media == null) return images;
        java.util.Set<String> shown = new java.util.HashSet<>();
        for (int i = 0; i < media.length(); i++) {
            JSONObject m = media.optJSONObject(i);
            if (m != null) shown.add(m.optString("url"));
        }
        JSONArray out = new JSONArray();
        for (int i = 0; i < images.length(); i++) {
            JSONObject im = images.optJSONObject(i);
            if (im != null && !shown.contains(im.optString("url"))) out.put(im);
        }
        return out;
    }

    /** One card of the hub's projection, drawn as the desktop draws it (PROTOCOL.md): no
     *  filtering or grouping of our own; "hidden" cards draw nothing (but their fork dividers). */
    private View itemView(JSONObject it) {
        String kind = it.optString("kind");
        LinearLayout wrap = Ui.col(this);
        wrap.setPadding(Ui.dp(20), Ui.dp(6), Ui.dp(20), Ui.dp(6));
        int seq = it.optInt("seq");
        switch (kind) {
            case "hidden":
                break;
            case "user": {
                wrap.setGravity(Gravity.END);
                // Over the bubble, as the desktop draws it: who wrote it on a phone or another PC
                // (icon, then the name) and "↻ Steer" when it steered a running turn (its why in the
                // long-press menu), in one row.
                String intent = it.optString("intent", "");
                // WhatsApp-style runs: a message joined to the user message above it (the hub's
                // `joined`) has no sender row and sits close under it.
                boolean joined = joinedAbove(it);
                CharSequence meta = userMeta(it, !intent.isEmpty(), joined);
                if (meta != null) {
                    wrap.setOrientation(LinearLayout.VERTICAL);
                    TextView row = Ui.text(this, meta, 12, Ui.G700);
                    row.setSingleLine(true);
                    row.setEllipsize(TextUtils.TruncateAt.END);
                    row.setGravity(Gravity.END);
                    row.setMaxWidth(maxBubble());
                    wrap.addView(row, Ui.margins(Ui.wrap(), 0, 0, 0, 2));
                }
                LinearLayout bubble = Ui.col(this);
                bubble.setTag(BUBBLE);
                bubble.setBackground(bubbleShape(joined, joinedBelow(seq)));
                bubble.setPadding(Ui.dp(16), Ui.dp(11), Ui.dp(16), Ui.dp(11));
                // The text as the desktop draws it (hubs from 0.94): mentioned chats are links in
                // it, so only the other mentions are chips.
                JSONArray parts = it.optJSONArray("parts");
                JSONArray mentions = it.optJSONArray("mentions");
                // The widest chip or note: a message of mentions alone hugs them, not its empty text.
                float cites = 0;
                if (mentions != null) for (int i = 0; i < mentions.length(); i++) {
                    JSONObject m = mentions.optJSONObject(i);
                    if (m == null) continue;
                    boolean chat = "chat".equals(m.optString("kind"));
                    if (chat && parts != null) continue;
                    String said = m.optBoolean("excerpt") ? "\u201c" + m.optString("text") + "\u201d" : m.optString("text");
                    // A mentioned chat (hubs from 0.69): its title; a tap opens it.
                    TextView chip = Ui.subtitle(Ui.text(this, chat ? "\uD83D\uDCAC " + m.optString("title") : m.optString("from") + ": " + said, 13, Ui.G900));
                    if (chat) chip.setOnClickListener(v -> openMentioned(m));
                    chip.setBackground(Ui.round(Ui.CARD, Ui.LINE, 12));
                    chip.setPadding(Ui.dp(10), Ui.dp(4), Ui.dp(10), Ui.dp(4));
                    chip.setMaxWidth(maxBubble());
                    bubble.addView(chip, Ui.margins(Ui.wrap(), 0, 0, 0, 6));
                    cites = Math.max(cites, chip.getPaint().measureText(chip.getText().toString().replace('\n', ' ')) + Ui.dp(20));
                    String note = m.optString("note");
                    if (!note.isEmpty()) {
                        TextView n = Ui.text(this, note, 14, Ui.G900);
                        n.setMaxWidth(maxBubble());
                        bubble.addView(n, Ui.margins(Ui.wrap(), 10, 0, 0, 8));
                        for (String line : note.split("\n")) cites = Math.max(cites, n.getPaint().measureText(line) + Ui.dp(10));
                    }
                }
                // Its pictures and files as Persons' (FilePreview), each picture with the number the text calls it by.
                List<FilePreview.Item> pics = FilePreview.Item.list(hub, it.optJSONArray("images"));
                List<Images.Src> srcs = new ArrayList<>();
                boolean named = namesImages(parts);
                for (FilePreview.Item f : pics) {
                    srcs.add(f.src());
                    if (named) f.number = srcs.size();
                }
                int room = Math.min(getResources().getDisplayMetrics().widthPixels - Ui.dp(76), maxBubble() + Ui.dp(32)) - Ui.dp(34);
                View imgs = FilePreview.pictures(this, pics, room, at -> Images.open(this, seq, srcs, at));
                if (imgs != null) bubble.addView(imgs, Ui.margins(new LinearLayout.LayoutParams(imgs.getLayoutParams().width, imgs.getLayoutParams().height), 0, 0, 0, 6));
                String text = it.optString("text");
                CharSequence shown = parts != null ? userText(parts) : text;
                if (shown.length() > 0) {
                    TextView t = Ui.text(this, "", 16, Ui.FG);
                    t.setText(shown);
                    t.setMaxWidth(maxBubble());
                    selectable(t, it, text);
                    // Chat links open on a tap: LinkMovementMethod after selectable keeps both.
                    if (shown instanceof android.text.Spanned && ((android.text.Spanned) shown).getSpans(0, shown.length(), android.text.style.ClickableSpan.class).length > 0)
                        t.setMovementMethod(android.text.method.LinkMovementMethod.getInstance());
                    bubble.addView(t);
                }
                // An older PC sends their names alone (`files`): cards that don't open.
                List<FilePreview.Item> files = FilePreview.Item.list(hub, it.optJSONArray("sent"));
                JSONArray names = it.optJSONArray("files");
                if (files.isEmpty()) for (int i = 0; names != null && i < names.length(); i++) {
                    String n = names.optString(i);
                    files.add(new FilePreview.Item(hub, "", n.substring(n.lastIndexOf('/') + 1), ""));
                }
                for (FilePreview.Item f : files) {
                    View card = FilePreview.card(this, f);
                    card.setOnLongClickListener(v -> { itemMenu(it, text); return true; });
                    bubble.addView(card, Ui.margins(new LinearLayout.LayoutParams(Math.min(room, Ui.dp(280)), -2), 0, bubble.getChildCount() > 0 ? 6 : 0, 0, 0));
                }
                bubble.setOnLongClickListener(v -> { itemMenu(it, text); return true; });
                // Hug the content like the desktop: as wide as the longest line (or the image
                // strip), at most maxBubble(); a wrap_content bubble cut lines short next to images.
                android.text.TextPaint tp = new android.text.TextPaint();
                tp.setTextSize(android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, 16, getResources().getDisplayMetrics()));
                tp.setTypeface(Ui.sans);
                float need = cites;
                for (String line : shown.toString().split("\n")) need = Math.max(need, tp.measureText(line));
                if (imgs != null) need = Math.max(need, imgs.getLayoutParams().width);
                if (!files.isEmpty()) need = Math.max(need, Math.min(room, Ui.dp(280)));
                int avail = getResources().getDisplayMetrics().widthPixels - Ui.dp(76); // the row's padding
                int w = (int) Math.min(need + Ui.dp(34), Math.min(avail, maxBubble() + Ui.dp(32)));
                wrap.addView(bubble, new LinearLayout.LayoutParams(w, -2));
                wrap.setPadding(Ui.dp(56), joined ? 0 : Ui.dp(10), Ui.dp(20), Ui.dp(10));
                break;
            }
            case "text": {
                String md = it.optString("markdown");
                View.OnLongClickListener lp = v -> { itemMenu(it, md); return true; };
                Render r = new Render(this, lp).reply().commits(it.optJSONObject("commits"), (sha, info) -> CommitSheet.open(this, hub, chatId, sha, info))
                        .chats(it.optJSONObject("chat_links"), this::openLink)
                        .select(t -> selectMenu(it, md, t));
                // Images on their own line sit next to their text, and attached files where their link
                // was; the rest go after it.
                JSONArray media = it.optJSONArray("media"), attached = it.optJSONArray("files");
                View body = r.text(it, here -> placed(hub, here, media, seq));
                JSONArray rest = media, restFiles = attached;
                if (body == null) body = r.text(it);
                else {
                    rest = unplaced(media);
                    restFiles = unplaced(attached);
                }
                body.setOnLongClickListener(lp);
                wrap.setOnLongClickListener(lp);
                wrap.addView(body, Ui.fill());
                View shown = FilePreview.large(this, hub, rest, media, seq);
                if (shown != null) wrap.addView(shown, Ui.margins(Ui.fill(), 0, 8, 0, 0));
                View imgs = Images.strip(this, hub, notShown(it), 120, seq);
                if (imgs != null) wrap.addView(imgs, Ui.margins(Ui.fill(), 0, 8, 0, 0));
                // Files the reply attached (hubs from 0.191) not placed among its blocks: a card each, with Download.
                View files = FilePreview.cards(this, attached(restFiles));
                if (files != null) wrap.addView(files, Ui.margins(Ui.fill(), 0, 8, 0, 0));
                break;
            }
            case "thinking":
                fold(wrap, seq, Ui.I_BRAIN, Ui.G700, "Thinking", "", () -> {
                    TextView t = Ui.text(this, it.optString("text"), 15, Ui.G700);
                    t.setTypeface(Ui.sans, android.graphics.Typeface.ITALIC);
                    t.setOnLongClickListener(v -> { Ui.copy(this, it.optString("text")); return true; });
                    return t;
                });
                break;
            case "tool": {
                boolean done = it.optBoolean("done", !it.isNull("result"));
                boolean err = it.optBoolean("is_error");
                // The hub's look (0.150) when it sent one: the desktop's glyph and tone.
                JSONObject look = it.optJSONObject("look");
                String glyph = Look.or(look == null ? null : look.optString("glyph"), Look.toolGlyph(done, err));
                String tone = look != null && look.has("tone") ? look.optString("tone") : Look.toolTone(done, err);
                int tint = "red".equals(tone) ? Ui.RED : "green".equals(tone) ? Ui.GREEN : Ui.G900;
                fold(wrap, seq, glyph, tint, it.optString("label", it.optString("name")), it.optString("summary"), () -> {
                    LinearLayout c = Ui.col(this);
                    String in = json(it.opt("input"));
                    if (!in.isEmpty()) c.addView(render.code(null, clip(in)), Ui.margins(Ui.fill(), 0, 0, 0, 6));
                    String res = json(it.opt("result"));
                    if (!res.isEmpty()) {
                        View box = render.code(null, clip(res));
                        if (err) tint(box, Ui.RED);
                        c.addView(box, Ui.fill());
                    }
                    return c;
                });
                View vids = FilePreview.large(this, hub, it.optJSONArray("media"), it.optJSONArray("media"), seq);
                if (vids != null) wrap.addView(vids, Ui.margins(Ui.fill(), 30, 6, 0, 0));
                View imgs = Images.strip(this, hub, notShown(it), 96, seq);
                if (imgs != null) wrap.addView(imgs, Ui.margins(Ui.fill(), 30, 6, 0, 0));
                break;
            }
            // "footer" (a turn's usage line, from hubs before 0.59.2): not drawn, as on the desktop.
            case "forked_from": {
                JSONObject look = it.optJSONObject("look");
                wrap.addView(divider(look, Ui.I_FORK, "Forked from conversation", "Open source conversation",
                        () -> open(this, hub, it.optString("chat"))), Ui.fill());
                break;
            }
            case "chat_link": {
                // A chat an agent opened: back to the chat it came from, or on to the new one.
                String to = it.isNull("chat") ? "" : it.optString("chat", "");
                if (to.isEmpty()) {
                    TextView t = Ui.text(this, it.optString("text"), 13, Ui.G700);
                    t.setGravity(Gravity.CENTER_HORIZONTAL);
                    wrap.addView(t, Ui.fill());
                } else {
                    wrap.addView(divider(it.optJSONObject("look"), Ui.I_BOT, it.optString("text"), "Open chat", () -> open(this, hub, to)), Ui.fill());
                }
                break;
            }
            case "notice": {
                // A Discord captcha's notices are plain lines: Hub never shows a captcha, whichever PC the chat is on.
                JSONObject cap = captchaOf(it);
                JSONObject look = it.optJSONObject("look");
                String role = look == null ? "" : look.optString("captcha");
                if (cap != null && !role.isEmpty()) {
                    if (!"none".equals(role)) notice(wrap, "pending".equals(cap.optString("state")) ? captchaLine(it) : it, seq);
                    break;
                }
                if (cap == null) { notice(wrap, it, seq); break; }
                String cid = cap.optString("captcha"), state = cap.optString("state");
                if ("pending".equals(state)) {
                    if (captchaEnded(cid, seq)) break;
                    notice(wrap, captchaLine(it), seq);
                } else {
                    try {
                        JSONObject line = new JSONObject(it.toString());
                        line.remove("detail");
                        line.put("icon", "captcha-" + state);
                        notice(wrap, line, seq);
                    } catch (org.json.JSONException e) {
                        notice(wrap, it, seq);
                    }
                }
                break;
            }
            case "message": {
                LinearLayout card = Ui.col(this);
                card.setBackground(Ui.round(Ui.dark ? 0xff1d2a3a : 0xffeaf2fd, Ui.dark ? 0xff2c4766 : 0xffc4dafa, 16));
                card.setPadding(Ui.dp(14), Ui.dp(10), Ui.dp(14), Ui.dp(12));
                LinearLayout head = Ui.row(this);
                head.addView(Ui.icon(this, Ui.I_CHAT, 15, Ui.BLUE));
                head.addView(Ui.bold(this, it.optString("from") + " → " + it.optString("to"), 15, Ui.BLUE), Ui.margins(Ui.wrap(), 8, 0, 0, 0));
                card.addView(head);
                String text = it.optString("text");
                TextView body = Ui.text(this, clip(text), 15, Ui.FG);
                selectable(body, it, text);
                card.addView(body, Ui.margins(Ui.fill(), 0, 6, 0, 0));
                card.setOnLongClickListener(v -> { if (it.has("actions")) itemMenu(it, text); else Ui.copy(this, text); return true; });
                wrap.addView(card, Ui.fill());
                break;
            }
            case "error": {
                TextView t = Ui.text(this, clip(it.optString("text")), 13, Ui.RED);
                t.setTypeface(Ui.mono);
                t.setBackground(Ui.round(Ui.RED_BG, 0, 14));
                t.setPadding(Ui.dp(14), Ui.dp(10), Ui.dp(14), Ui.dp(10));
                t.setOnLongClickListener(v -> { Ui.copy(this, t.getText().toString()); return true; });
                wrap.addView(t, Ui.fill());
                break;
            }
            default:
                break; // a card this version doesn't know
        }
        // A tool call's row or a notice's pill: a long-press mentions it (the desktop's "@").
        if ((kind.equals("tool") || kind.equals("notice")) && it.has("actions") && wrap.getChildCount() > 0)
            wrap.getChildAt(0).setOnLongClickListener(v -> { itemMenu(it, ""); return true; });
        // "Conversation fork · Open fork" right after this card, once per fork.
        JSONArray forks = it.optJSONArray("forks_after");
        if (forks != null) for (int i = 0; i < forks.length(); i++) {
            String f = forks.optString(i);
            JSONObject look = it.optJSONObject("look");
            wrap.addView(divider(look == null ? null : look.optJSONObject("fork"), Ui.I_FORK, "Conversation fork", "Open fork", () -> open(this, hub, f)), Ui.margins(Ui.fill(), 0, 6, 0, 0));
        }
        if (wrap.getChildCount() == 0) wrap.setVisibility(View.GONE);
        View out = grouped(it, wrap);
        return out;
    }

    /** A Discord captcha notice's detail ({captcha, state, guild}), or null for any other card. */
    static JSONObject captchaOf(JSONObject it) {
        if (!"notice".equals(it.optString("kind")) || !"captcha".equals(it.optString("icon"))) return null;
        try {
            JSONObject d = it.optJSONObject("detail");
            if (d == null) d = new JSONObject(it.optString("detail", ""));
            return d.optString("captcha").isEmpty() ? null : d;
        } catch (org.json.JSONException e) {
            return null;
        }
    }

    /** What a captcha still waiting in an old chat (or an older PC's) says: Hub never shows one. */
    private static JSONObject captchaLine(JSONObject it) {
        try {
            JSONObject line = new JSONObject(it.toString());
            line.remove("detail");
            line.remove("look");
            return line.put("text", "Discord wants a captcha. Solve it in Discord on the MacBook");
        } catch (org.json.JSONException e) {
            return it;
        }
    }

    /** Whether a card after `seq` is captcha `id`'s outcome. */
    private boolean captchaEnded(String id, int seq) {
        for (JSONObject m : items.tailMap(seq, false).values()) {
            JSONObject d = captchaOf(m);
            if (d != null && id.equals(d.optString("captcha"))) return true;
        }
        return false;
    }

    /** The desktop's centred notice pill; expands to its detail, or opens its link. Its glyph,
     *  text and whether it expands are the hub's `look` (0.150), else Look's fallbacks. */
    private void notice(LinearLayout wrap, JSONObject it, int seq) {
        String icon = it.optString("icon"), detail = it.optString("detail", "");
        String url = it.isNull("url") ? "" : it.optString("url", "");
        JSONObject look = it.optJSONObject("look");
        // A captcha's outcome line from an older hub (Chat.captchaOf): "captcha-<state>".
        String glyph = Look.or(look == null ? null : look.optString("glyph"),
                icon.startsWith("captcha-") ? Look.captchaGlyph(icon.substring(8)) : Look.noticeGlyph(icon));
        String text = Look.or(look == null ? null : look.optString("text"), it.optString("text"));
        boolean expandable = look != null && look.has("expandable") ? look.optBoolean("expandable") : Look.expandable(detail, url);
        JSONArray detailBlocks = look == null ? null : look.optJSONArray("blocks");
        LinearLayout pill = Ui.row(this);
        pill.setBackground(Ui.press(Ui.G100, Ui.LINE, 16));
        pill.setPadding(Ui.dp(12), Ui.dp(6), Ui.dp(12), Ui.dp(6));
        pill.addView(Ui.icon(this, glyph, 14, Ui.G700));
        // Weighted: a line wider than the screen wraps instead of pushing the chevron out.
        pill.addView(Ui.text(this, text, 14, Ui.FG), Ui.margins(Ui.weight(), 6, 0, 0, 0));
        TextView chev = Ui.icon(this, expanded.contains(seq) ? Ui.I_UP_CHEVRON : Ui.I_DOWN, 13, Ui.G700);
        if (expandable) pill.addView(chev, Ui.margins(Ui.wrap(), 6, 0, 0, 0));
        LinearLayout.LayoutParams pp = Ui.wrap();
        pp.gravity = Gravity.CENTER_HORIZONTAL;
        wrap.addView(pill, pp);
        if (!url.isEmpty()) {
            pill.setOnClickListener(v -> Ui.openUrl(this, url));
        } else if (expandable) {
            final View[] body = {null};
            Runnable show = () -> {
                LinearLayout well = Ui.col(this);
                well.setBackground(Ui.round(Ui.G100, 0, 12));
                well.setPadding(Ui.dp(12), Ui.dp(10), Ui.dp(12), Ui.dp(10));
                // A markdown detail (a sub-agent's report) as the hub parsed it, as a reply draws.
                if (detailBlocks != null && detailBlocks.length() > 0) {
                    LinearLayout md = Ui.col(this);
                    new Render(this, null).blocks(md, detailBlocks);
                    well.addView(md, Ui.fill());
                } else if (it.optBoolean("detail_markdown")) well.addView(new Render(this, null).para(detail), Ui.fill());
                else {
                    TextView d = Ui.text(this, clip(detail), 13, Ui.FG);
                    d.setTypeface(Ui.mono);
                    well.addView(d, Ui.fill());
                }
                body[0] = well;
                wrap.addView(well, Ui.margins(Ui.fill(), 0, 8, 0, 0));
            };
            if (expanded.contains(seq)) show.run();
            pill.setOnClickListener(v -> {
                if (expanded.remove(seq)) {
                    if (body[0] != null) wrap.removeView(body[0]);
                    chev.setText(Ui.I_DOWN);
                } else {
                    expanded.add(seq);
                    show.run();
                    chev.setText(Ui.I_UP_CHEVRON);
                }
            });
            pill.setOnLongClickListener(v -> { Ui.copy(this, detail); return true; });
        }
    }

    /** A thin line with a glyph, a label and a link in the middle (fork dividers, a chat an
     *  agent opened), as the desktop draws it: the hub's `look` {glyph, text, link} when it sent
     *  one, else the given ones. */
    private View divider(JSONObject look, String glyph, String label, String link, Runnable on) {
        if (look != null) {
            glyph = Look.or(look.optString("glyph"), glyph);
            label = Look.or(look.optString("text"), label);
            link = Look.or(look.optString("link"), link);
        }
        LinearLayout r = Ui.row(this);
        r.setPadding(0, Ui.dp(6), 0, Ui.dp(6));
        View l = new View(this);
        l.setBackgroundColor(Ui.LINE);
        r.addView(l, new LinearLayout.LayoutParams(0, Ui.dp(1), 1));
        r.addView(Ui.icon(this, glyph, 13, Ui.G700), Ui.margins(Ui.wrap(), 10, 0, 0, 0));
        r.addView(Ui.text(this, label, 13, Ui.G700), Ui.margins(Ui.wrap(), 8, 0, 8, 0));
        TextView a = Ui.bold(this, link, 13, Ui.BLUE);
        a.setBackground(Ui.press(0, 0, 8));
        a.setOnClickListener(v -> on.run());
        r.addView(a, Ui.margins(Ui.wrap(), 0, 0, 10, 0));
        View l2 = new View(this);
        l2.setBackgroundColor(Ui.LINE);
        r.addView(l2, new LinearLayout.LayoutParams(0, Ui.dp(1), 1));
        return r;
    }

    private static void tint(View box, int color) {
        if (box instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) box;
            for (int i = 0; i < g.getChildCount(); i++) tint(g.getChildAt(i), color);
        } else if (box instanceof TextView) ((TextView) box).setTextColor(color);
    }

    interface Body { View make(); }

    /** A one-line row (status icon, label, summary) that expands to body on tap, like the desktop. */
    /** A card in a run of tool calls (its `group`, PROTOCOL.md): the run's first card carries the
     *  chevron row ("› 5 tool calls"); the cards show only while the run is open. Opens on a tap,
     *  never by itself. Without `group` (an older hub) the card draws as it is. */
    private View grouped(JSONObject it, LinearLayout card) {
        int g = it.optInt("group", -1), seq = it.optInt("seq");
        if (g < 0) return card;
        boolean open = openGroups.contains(g);
        if (!open) card.setVisibility(View.GONE);
        // The run starts above the drawn window ("Show earlier"): its first drawn card has the row.
        boolean first = g == seq;
        if (g < from && seq >= from) {
            first = true;
            for (JSONObject m : items.subMap(from, seq).values()) if (m.optInt("group", -1) == g) first = false;
        }
        if (!first) return card;
        // The run's row as the hub says it (0.150: its first card's look `run`), else counted here.
        JSONObject head0 = items.get(g), look = head0 == null ? null : head0.optJSONObject("look");
        JSONObject run = look == null ? null : look.optJSONObject("run");
        int calls = 0;
        boolean pending = false;
        if (run == null) for (JSONObject m : items.tailMap(g).values()) {
            if (m.optInt("group", -1) != g) { if (!"hidden".equals(m.optString("kind"))) break; continue; }
            if (!"tool".equals(m.optString("kind"))) continue;
            calls++;
            if (!m.optBoolean("done", !m.isNull("result"))) pending = true;
        }
        String label = run != null ? run.optString("label") : Look.runLabel(calls);
        if (run != null) pending = run.optBoolean("pending");
        LinearLayout col = Ui.col(this);
        LinearLayout head = Ui.row(this);
        head.setPadding(Ui.dp(20), Ui.dp(4), Ui.dp(20), Ui.dp(4));
        head.addView(Ui.icon(this, open ? Ui.I_DOWN : Ui.I_RIGHT, 13, Ui.G700));
        head.addView(Ui.text(this, label, 13, Ui.G700), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
        if (pending && running) {
            TextView spin = Ui.icon(this, Ui.I_LOADER, 12, Ui.G700);
            android.view.animation.RotateAnimation a = new android.view.animation.RotateAnimation(0, 360,
                    android.view.animation.Animation.RELATIVE_TO_SELF, 0.5f, android.view.animation.Animation.RELATIVE_TO_SELF, 0.5f);
            a.setDuration(1200);
            a.setRepeatCount(android.view.animation.Animation.INFINITE);
            a.setInterpolator(new android.view.animation.LinearInterpolator());
            spin.startAnimation(a);
            head.addView(spin, Ui.margins(Ui.wrap(), 8, 0, 0, 0));
        }
        head.setBackground(Ui.press(0, 0, 10));
        head.setOnClickListener(v -> {
            if (!openGroups.remove(g)) openGroups.add(g);
            for (Map.Entry<Integer, JSONObject> e : new ArrayList<>(items.tailMap(g).entrySet())) {
                if (e.getValue().optInt("group", -1) != g) { if (!"hidden".equals(e.getValue().optString("kind"))) break; continue; }
                if (e.getKey() >= from) place(e.getKey());
            }
        });
        col.addView(head, Ui.wrap());
        col.addView(card, Ui.fill());
        return col;
    }

    private void fold(LinearLayout wrap, int seq, String glyph, int tint, String name, String summary, Body body) {
        LinearLayout head = Ui.row(this);
        head.setPadding(Ui.dp(10), Ui.dp(7), Ui.dp(10), Ui.dp(7));
        head.setBackground(Ui.press(expanded.contains(seq) ? Ui.BG2 : 0, 0, 12));
        head.addView(Ui.icon(this, glyph, 15, tint));
        TextView n = Ui.bold(this, name, 15, Ui.FG);
        n.setSingleLine(true);
        head.addView(n, Ui.margins(Ui.wrap(), 10, 0, 0, 0));
        TextView s = Ui.subtitle(Ui.text(this, summary, 13, Ui.G700));
        s.setTypeface(Ui.mono);
        head.addView(s, Ui.margins(Ui.weight(), 10, 0, 0, 0));
        wrap.addView(head, Ui.fill());
        final View[] open = {null};
        Runnable show = () -> {
            open[0] = body.make();
            wrap.addView(open[0], Ui.margins(Ui.fill(), 10, 6, 0, 0));
        };
        if (expanded.contains(seq)) show.run();
        head.setOnClickListener(v -> {
            if (expanded.remove(seq)) {
                if (open[0] != null) wrap.removeView(open[0]);
                head.setBackground(Ui.press(0, 0, 12));
            } else {
                expanded.add(seq);
                show.run();
                head.setBackground(Ui.press(Ui.BG2, 0, 12));
            }
        });
    }

    private int maxBubble() { return (int) (getResources().getDisplayMetrics().widthPixels * 0.78f); }

    private static String json(Object o) {
        if (o == null || o == JSONObject.NULL) return "";
        try {
            if (o instanceof JSONObject) return ((JSONObject) o).toString(2);
            if (o instanceof JSONArray) return ((JSONArray) o).toString(2);
        } catch (Exception ignored) { }
        return String.valueOf(o);
    }

    private static String clip(String s) {
        return s.length() > 20000 ? s.substring(0, 20000) + "\n… (" + (s.length() - 20000) + " more characters)" : s;
    }

    /** A long-press: the card's `actions` from the hub (the desktop's hover bar, in its order)
     *  in a bottom sheet, the message's time on top. A hub before 0.69 sends none: Copy, and
     *  Fork when the reply is `forkable`. Actions this version doesn't know are left out. */
    private void itemMenu(JSONObject it, String text) {
        List<String> ids = new ArrayList<>();
        JSONArray acts = it.optJSONArray("actions");
        if (acts != null) for (int i = 0; i < acts.length(); i++) ids.add(acts.optString(i));
        else {
            if (!text.isEmpty()) ids.add("copy");
            if (it.optBoolean("forkable")) ids.add("fork");
        }
        String time = it.optString("time", "");
        long at = it.optLong("at");
        if (time.isEmpty() && at > 0) time = android.text.format.DateFormat.getTimeFormat(this).format(new java.util.Date(at * 1000));
        int seq = it.optInt("seq");
        Sheet s = new Sheet(this, time.isEmpty() ? "Message" : time);
        // A steer says how it reached the turn (the desktop's caption tooltip).
        String intent = it.optString("intent", "");
        if (!intent.isEmpty()) {
            TextView why = Ui.text(this, "promoted".equals(intent) ? "Originally queued, then promoted to steer the active turn" : "Steered the active turn", 14, Ui.G700);
            why.setPadding(Ui.dp(6), 0, Ui.dp(6), Ui.dp(10));
            s.body.addView(why);
        }
        LinearLayout c = s.card();
        int n = 0;
        for (String id : ids) {
            Object glyph;
            String label;
            Runnable on;
            switch (id) {
                case "copy": glyph = Ui.I_COPY; label = "Copy"; on = () -> copyWith(it, text); break;
                case "quote": glyph = Ui.I_LINK; label = "Quote in reply"; on = () -> quote(text); break;
                case "fork": glyph = Ui.I_FORK; label = "Fork from this response"; on = () -> fork(seq); break;
                case "mention": glyph = atSign(); label = "Mention in your next message"; on = () -> mention(seq); break;
                default: continue;
            }
            if (n++ > 0) c.addView(Ui.gap(this));
            c.addView(Ui.cardRow(this, glyph, label, null, Ui.FG, v -> { s.dismiss(); on.run(); }), Ui.fill());
        }
        if (n > 0) s.show();
    }

    /** Copy of `text` (card `it`'s, or a selection in it) with the card's images, as the desktop
     *  copies (ts shell.ts `copyMessage`); false when the card has none (the text copies as ever). */
    private boolean copyWith(JSONObject it, String text) {
        List<Images.Src> pics = new ArrayList<>();
        for (Images.Src s : gallery(it.optInt("seq"))) if (!s.video()) pics.add(s);
        if (pics.isEmpty()) {
            Ui.copy(this, text);
            return false;
        }
        Copied.copy(this, hub, text, pics, "user".equals(it.optString("kind")));
        return true;
    }

    /** A message's text is selectable (Android's handles, as on the desktop): its menu adds
     *  Mention (just the selection, `actions` permitting) and More… (the long-press sheet). */
    private android.view.ActionMode.Callback selectMenu(JSONObject it, String whole, TextView t) {
        final int MENTION = 0x4801, MORE = 0x4802;
        JSONArray acts = it.optJSONArray("actions");
        boolean canMention = acts != null && acts.toString().contains("\"mention\"");
        return new android.view.ActionMode.Callback() {
            @Override public boolean onCreateActionMode(android.view.ActionMode mode, android.view.Menu menu) {
                if (canMention) menu.add(0, MENTION, 0, "Mention").setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_IF_ROOM);
                menu.add(0, MORE, 200, "More…").setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_NEVER);
                return true;
            }
            @Override public boolean onPrepareActionMode(android.view.ActionMode mode, android.view.Menu menu) { return false; }
            @Override public boolean onActionItemClicked(android.view.ActionMode mode, android.view.MenuItem item) {
                int a = Math.max(0, Math.min(t.getSelectionStart(), t.getSelectionEnd())), z = Math.max(t.getSelectionStart(), t.getSelectionEnd());
                String part = t.getText().subSequence(a, Math.min(z, t.length())).toString();
                // Copy takes the message's images along (Copied); a message without any copies as ever.
                if (item.getItemId() == android.R.id.copy && !part.isEmpty() && hasImages(it)) { mode.finish(); copyWith(it, part); return true; }
                if (item.getItemId() == MENTION) { mode.finish(); if (!part.trim().isEmpty()) mention(it.optInt("seq"), part); return true; }
                if (item.getItemId() == MORE) { mode.finish(); itemMenu(it, whole); return true; }
                return false;
            }
            @Override public void onDestroyActionMode(android.view.ActionMode mode) { }
        };
    }

    /** A text view of a message: selectable, with the message's selection menu. */
    private void selectable(TextView t, JSONObject it, String whole) {
        t.setTextIsSelectable(true);
        t.setCustomSelectionActionModeCallback(selectMenu(it, whole, t));
    }

    /** Whether a user message's `parts` name its images: its thumbnails wear their numbers. */
    private static boolean namesImages(JSONArray parts) {
        for (int i = 0; parts != null && i < parts.length(); i++) {
            JSONObject p = parts.optJSONObject(i);
            if (p != null && "image".equals(p.optString("kind"))) return true;
        }
        return false;
    }

    /** A user message's `parts` (src/usertext.rs): tags and commands blue, `[Image #N]` marked,
     *  a mentioned chat's title a blue underlined link that opens it, a bare web address one to the browser. */
    private CharSequence userText(JSONArray parts) {
        android.text.SpannableStringBuilder sb = new android.text.SpannableStringBuilder();
        for (int i = 0; i < parts.length(); i++) {
            JSONObject p = parts.optJSONObject(i);
            if (p == null) continue;
            int a = sb.length();
            sb.append(p.optString("text"));
            int z = sb.length();
            if (a == z) continue;
            int f = android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE;
            switch (p.optString("kind")) {
                case "tag": case "command":
                    sb.setSpan(new android.text.style.ForegroundColorSpan(Ui.BLUE), a, z, f);
                    break;
                case "image":
                    sb.setSpan(new android.text.style.ForegroundColorSpan(Ui.BLUE), a, z, f);
                    sb.setSpan(new android.text.style.BackgroundColorSpan((Ui.BLUE & 0x00ffffff) | 0x26000000), a, z, f);
                    break;
                case "chat": {
                    String gid = p.optString("chat");
                    sb.setSpan(new android.text.style.ClickableSpan() {
                        @Override public void onClick(View w) {
                            if (gid.isEmpty()) Ui.toast(Chat.this, "Chat not found");
                            else if (!gid.equals(chatId)) open(Chat.this, hub, gid);
                        }
                        @Override public void updateDrawState(android.text.TextPaint tp) { tp.setColor(Ui.BLUE); tp.setUnderlineText(true); }
                    }, a, z, f);
                    break;
                }
                default: {
                    // A bare web address opens in the phone's browser, as on the desktop.
                    String text = p.optString("text");
                    for (int[] w : WebLinks.find(text)) {
                        final String url = text.substring(w[0], w[1]);
                        sb.setSpan(new android.text.style.ClickableSpan() {
                            @Override public void onClick(View v) { Ui.openUrl(Chat.this, url); }
                            @Override public void updateDrawState(android.text.TextPaint tp) { tp.setColor(Ui.BLUE); tp.setUnderlineText(true); }
                        }, a + w[0], a + w[1], f);
                    }
                }
            }
        }
        return sb;
    }

    /** The desktop's mention button is a plain "@" (Lucide has no glyph for it in our subset). */
    private View atSign() {
        TextView t = Ui.bold(this, "@", 20, Ui.FG);
        t.setGravity(Gravity.CENTER);
        t.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(26), Ui.dp(26)));
        return t;
    }

    /** Quote in reply, as the desktop does it: the message as "> " lines on top of the draft. */
    private void quote(String text) {
        StringBuilder q = new StringBuilder();
        // Its tokens name the old message's images, not this draft's (src/usertext.rs).
        for (String l : TagList.defuse(text).split("\n", -1)) q.append("> ").append(l).append('\n');
        String draft = q + "\n" + composer.getText().toString();
        composer.setText(draft);
        composer.setSelection(draft.length());
        focusComposer();
    }

    /** Mention in your next message: the hub makes the same mention the desktop's composer
     *  gets (`GET …/mention`), and it joins the draft's chips (once, as on the desktop). */
    private void mention(int seq) { mention(seq, null); }

    /** `part`: text selected in the message (the hub makes it an excerpt mention, as the
     *  desktop's "Mention selection"; all of the message selected is the message). */
    private void mention(int seq, String part) {
        Ui.bg(this, () -> part == null
                ? hub.call("GET", "/v1/chats/" + chatId + "/mention?seq=" + seq, null)
                : hub.call("POST", "/v1/chats/" + chatId + "/mention", new JSONObject().put("seq", seq).put("text", part)), r -> {
            JSONObject m = r.optJSONObject("mention");
            if (m == null) return;
            // Once each, as on the desktop: the same message, or the same excerpt of it.
            for (int i = 0; i < mentions.length(); i++) {
                JSONObject x = mentions.optJSONObject(i);
                if (x != null && !"chat".equals(x.optString("kind")) && x.optInt("item", -1) == m.optInt("item")
                        && x.optBoolean("excerpt") == m.optBoolean("excerpt")
                        && (!m.optBoolean("excerpt") || x.optString("text").equals(m.optString("text")))) { focusComposer(); return; }
            }
            mentions.put(m);
            drawMentions();
            typed();
            focusComposer();
        });
    }

    private void focusComposer() {
        composer.requestFocus();
        ((android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).showSoftInput(composer, 0);
    }

    /** The row over a user bubble: "[phone or PC] Name · ↻ Steer", either part alone; null when
     *  it has neither. A message joined to the one above has no name. Hubs before 0.115 send
     *  only `sender`: "from …" without an icon. */
    private CharSequence userMeta(JSONObject it, boolean steer, boolean joined) {
        // Hubs from 0.150 say the row in `look` {glyph, name, steer, steer_glyph}, as the desktop draws it.
        JSONObject look = it.optJSONObject("look");
        if (look != null) {
            String name = joined ? "" : look.optString("name");
            boolean st = look.optBoolean("steer");
            if (name.isEmpty() && !st) return null;
            android.text.SpannableStringBuilder sb = new android.text.SpannableStringBuilder();
            if (!name.isEmpty()) {
                String g = look.optString("glyph");
                if (!g.isEmpty()) { glyph(sb, g, 13); sb.append(" "); }
                sb.append(name);
            }
            if (!name.isEmpty() && st) sb.append("  \u00b7  ");
            if (st) {
                glyph(sb, Look.or(look.optString("steer_glyph"), Ui.I_REDO), 12);
                sb.append(" Steer");
            }
            return sb;
        }
        String from = joined ? "" : it.optString("sender", "");
        if (from.isEmpty() && !steer) return null;
        android.text.SpannableStringBuilder sb = new android.text.SpannableStringBuilder();
        String via = it.optString("via", "");
        if (!from.isEmpty() && via.isEmpty()) sb.append("from ").append(from);
        else if (!from.isEmpty()) {
            glyph(sb, Look.senderGlyph(via), 13);
            sb.append(" ").append(it.optString("who", from));
        }
        if (!from.isEmpty() && steer) sb.append("  \u00b7  ");
        if (steer) {
            glyph(sb, Ui.I_REDO, 12);
            sb.append(" Steer");
        }
        return sb;
    }

    /** A Lucide glyph at `dp` in the text. */
    private static void glyph(android.text.SpannableStringBuilder sb, String g, int dp) {
        int at = sb.length();
        sb.append(g);
        sb.setSpan(new Ui.Font(Ui.icons, 0), at, sb.length(), 0);
        sb.setSpan(new android.text.style.AbsoluteSizeSpan(dp, true), at, sb.length(), 0);
    }

    /** A small muted icon + label, right-aligned ("↻ Steering…"). */
    private TextView caption(String icon, String label) {
        TextView t = Ui.text(this, "", 12, Ui.G700);
        android.text.SpannableStringBuilder sb = new android.text.SpannableStringBuilder(icon + "  " + label);
        sb.setSpan(new Ui.Font(Ui.icons, 0), 0, icon.length(), 0);
        t.setText(sb);
        t.setGravity(Gravity.END);
        return t;
    }

    // ---- Steer and the queue (PROTOCOL.md "Steer and the queue") ----

    /** The send button while the agent works: always steers (the setting is gone since 0.147);
     *  a long press queues one message instead (sendMenu). */
    static final String FOLLOW_UP = "steer";

    /** "Up next · N queued": dashed bubbles under the turn. Tap one to edit it in the composer;
     *  long-press for Steer now / Edit / Move / Remove; its Steer pill steers with it now (Send
     *  now when the agent isn't running). A hub before 0.71 sends no ids: read-only bubbles. */
    private void drawQueue(List<JSONObject> q, boolean held, boolean canSteer) {
        // An edit whose message started or went: it ends here too.
        if (editId != 0) {
            boolean here = false;
            for (JSONObject m : q) if (m.optLong("id") == editId && !m.optBoolean("sending")) here = true;
            if (!here) endEdit(false);
        }
        if (q.isEmpty()) return;
        int n = q.size();
        TextView head = caption(Ui.I_LIST_ORDERED, "Up next · " + n + " queued" + (held ? " · paused" : ""));
        status.addView(head, Ui.margins(Ui.fill(), 36, 6, 0, 2));
        if (held) {
            LinearLayout r = Ui.row(this);
            r.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
            r.addView(Ui.text(this, "Queue paused", 13, Ui.G700), Ui.margins(Ui.wrap(), 0, 0, 8, 0));
            r.addView(small("Resume queue", this::resume));
            status.addView(r, Ui.margins(Ui.fill(), 36, 2, 0, 4));
        }
        int waiting = 0;
        for (JSONObject m : q) if (!m.optBoolean("sending")) waiting++;
        boolean fold = n > 3 && !queueUnfolded;
        int pos = 0;
        for (int i = 0; i < (fold ? 2 : n); i++) {
            JSONObject m = q.get(i);
            boolean sending = m.optBoolean("sending");
            long id = m.optLong("id");
            final int place = sending ? -1 : pos;
            if (!sending) pos++;
            boolean mine = id != 0 && id == editId, elsewhere = !mine && m.optBoolean("editing");
            LinearLayout w = Ui.col(this);
            w.setGravity(Gravity.END);
            String text = m.optString("text");
            JSONArray f = m.optJSONArray("files");
            if (text.isEmpty() && f != null) text = f.length() + " attachment(s)";
            TextView t = Ui.text(this, text, 15, mine ? Ui.FG : Ui.G700);
            t.setPadding(Ui.dp(14), Ui.dp(8), Ui.dp(14), Ui.dp(8));
            t.setMaxWidth(maxBubble());
            if (sending) {
                w.addView(Ui.text(this, "Sending", 12, Ui.G700));
                t.setBackground(Ui.round(Ui.G100, Ui.LINE, 18));
            } else {
                android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
                d.setCornerRadius(Ui.dp(18));
                d.setColor(0);
                d.setStroke(Ui.dp(1), mine || elsewhere ? Ui.INK : Ui.G400, Ui.dp(4), Ui.dp(3));
                t.setBackground(d);
            }
            w.addView(t, Ui.wrap());
            if (f != null) for (int j = 0; j < f.length(); j++) w.addView(Ui.text(this, "📎 " + f.optString(j), 12, Ui.G700));
            if (!sending && id != 0) {
                t.setOnClickListener(v -> startEdit(m));
                t.setOnLongClickListener(v -> { queueMenu(m, place, waiting(q), canSteer && !held); return true; });
                LinearLayout acts = Ui.row(this);
                acts.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
                String note = m.optString("note");
                if (!note.isEmpty()) acts.addView(Ui.text(this, note, 12, Ui.RED), Ui.margins(Ui.wrap(), 0, 0, 8, 0));
                if (mine) {
                    acts.addView(Ui.text(this, "Editing in the composer", 12, Ui.G700), Ui.margins(Ui.wrap(), 0, 0, 8, 0));
                    acts.addView(small("Cancel", () -> endEdit(false)));
                } else if (elsewhere) {
                    acts.addView(Ui.text(this, "Being edited on another device", 12, Ui.G700));
                } else {
                    if (waiting > 1) acts.addView(Ui.text(this, String.valueOf(place + 1), 12, Ui.G700), Ui.margins(Ui.wrap(), 0, 0, 10, 0));
                    boolean on = !running || canSteer && !held;
                    TextView pill = small(running ? "Steer" : "Send now", () -> queueCall("POST", id + "/steer", null));
                    if (!on) { pill.setAlpha(0.4f); pill.setOnClickListener(v -> Ui.toast(this, "The agent can't be steered now: it waits for the turn to end")); }
                    acts.addView(pill);
                }
                w.addView(acts, Ui.margins(Ui.wrap(), 0, 4, 0, 0));
            }
            status.addView(w, Ui.margins(Ui.fill(), 36, 4, 0, 4));
        }
        if (fold) {
            TextView all = Ui.text(this, "Show all " + n + " queued", 13, Ui.G700);
            all.setGravity(Gravity.END);
            all.setPadding(0, Ui.dp(4), 0, Ui.dp(4));
            all.setOnClickListener(v -> { queueUnfolded = true; drawBars(); });
            status.addView(all, Ui.margins(Ui.fill(), 36, 0, 0, 4));
        }
    }

    private static int waiting(List<JSONObject> q) {
        int n = 0;
        for (JSONObject m : q) if (!m.optBoolean("sending")) n++;
        return n;
    }

    private void queueMenu(JSONObject m, int place, int waiting, boolean steerable) {
        long id = m.optLong("id");
        List<String> opts = new ArrayList<>();
        List<Runnable> acts = new ArrayList<>();
        if (!running || steerable) { opts.add(running ? "Steer now" : "Send now"); acts.add(() -> queueCall("POST", id + "/steer", null)); }
        opts.add("Edit"); acts.add(() -> startEdit(m));
        if (place > 0) { opts.add("Move up"); acts.add(() -> queueMove(id, place - 1)); }
        if (place >= 0 && place + 1 < waiting) { opts.add("Move down"); acts.add(() -> queueMove(id, place + 1)); }
        opts.add("Remove"); acts.add(() -> queueCall("DELETE", String.valueOf(id), null));
        Ui.dialog(this).setItems(opts.toArray(new String[0]), (d, w) -> acts.get(w).run()).show();
    }

    private void queueMove(long id, int to) {
        try { queueCall("POST", id + "/move", new JSONObject().put("to", to)); } catch (Exception e) { /* not reached */ }
    }

    private void queueCall(String method, String tail, JSONObject body) {
        Ui.bg(this, () -> hub.call(method, "/v1/chats/" + chatId + "/queue/" + tail, body), r -> load(false));
    }

    /** Tap on a queued bubble: its text into the composer, the draft aside; it keeps its place. */
    private void startEdit(JSONObject m) {
        if (editId != 0) endEdit(false);
        long id = m.optLong("id");
        if (id == 0) return;
        editId = id;
        editOriginal = m.optString("text");
        editAside = composer.getText().toString();
        applying = true;
        composer.setText(editOriginal);
        composer.setSelection(composer.length());
        applying = false;
        comp.editing(true);
        composer.requestFocus();
        try { queueCall("PATCH", String.valueOf(id), new JSONObject().put("editing", true)); } catch (Exception e) { /* not reached */ }
    }

    /** Ends the edit: `save` writes the composer into the message; the draft set aside comes
     *  back (after the edited text when the message already left the queue). */
    private void endEdit(boolean save) {
        if (editId == 0) return;
        long id = editId;
        String text = composer.getText().toString().trim();
        boolean changed = !text.equals(editOriginal.trim());
        editId = 0;
        comp.editing(false);
        applying = true;
        boolean gone = !save && bars != null && !hasQueued(id);
        composer.setText(gone && changed && !text.isEmpty() ? (text + (editAside.trim().isEmpty() ? "" : "\n" + editAside)) : editAside);
        composer.setSelection(composer.length());
        applying = false;
        if (gone) return;
        try {
            JSONObject b = new JSONObject().put("editing", false);
            if (save) b.put("text", text);
            queueCall("PATCH", String.valueOf(id), b);
        } catch (Exception e) { /* not reached */ }
    }

    private boolean hasQueued(long id) {
        JSONArray q = bars == null ? null : bars.optJSONArray("queue");
        if (q != null) for (int i = 0; i < q.length(); i++) {
            JSONObject m = q.optJSONObject(i);
            if (m != null && m.optLong("id") == id && !m.optBoolean("sending")) return true;
        }
        return false;
    }

    /** Long-press on send while the agent works: Steer now or Queue for this one message. */
    private void sendMenu() {
        List<Sheet.Option> o = new ArrayList<>();
        o.add(new Sheet.Option("steer", "Steer now", "Interrupt what the agent is doing", true));
        o.add(new Sheet.Option("queue", "Queue", "Run after the current turn", true));
        Sheet.pick(this, "Choose how to send this message", null, o, FOLLOW_UP, this::send);
    }

    /** An empty composer's send, as the desktop's (ts resume.ts): after a Stop held the queue the
     *  next queued message starts, else the agent is asked to go on from where it left off. The
     *  chat's home PC decides which (a copy's goes there, as a send does) and writes the message. */
    private void resume() {
        if (attach.busy()) { Ui.toast(this, "Still uploading…"); return; }
        typing(false, false);
        String cid = java.util.UUID.randomUUID().toString();
        Ui.bg(this, () -> hub.send(chatId, new JSONObject().put("text", "").put("resume", true).put("client_id", cid)), r -> { toEnd(); load(false); });
    }

    // ---- actions ----

    /** A chat link in a reply (PROTOCOL.md `chat_links`): the hub found the chat, or says why not. */
    private void openLink(JSONObject target) {
        String to = target.isNull("chat") ? "" : target.optString("chat", "");
        if (to.isEmpty()) Ui.toast(this, target.optString("missing", "Chat not found"));
        else if (!to.equals(chatId)) open(this, hub, to);
    }

    private void fork(int seq) {
        Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + chatId + "/fork", new JSONObject().put("seq", seq)), r -> {
            String id = r.optString("id");
            if (id.isEmpty()) return;
            Ui.toast(this, "Forked");
            open(this, hub, id);
        });
    }

    // ---- drafts ----

    /** Unsent composer text, per hub and chat: "<hub id>/<chat id>" (chat ids repeat across PCs). */
    static SharedPreferences drafts(Context c) {
        SharedPreferences p = c.getSharedPreferences("drafts", MODE_PRIVATE);
        // Older versions keyed by chat id alone: keep them only when that can't mix up PCs.
        List<Hub> hubs = null;
        SharedPreferences.Editor e = null;
        for (Map.Entry<String, ?> d : p.getAll().entrySet()) {
            if (d.getKey().contains("/")) continue;
            if (hubs == null) { hubs = Hub.all(c); e = p.edit(); }
            if (hubs.size() == 1 && d.getValue() instanceof String) e.putString(draftKey(hubs.get(0), d.getKey()), (String) d.getValue());
            e.remove(d.getKey());
        }
        if (e != null) e.apply();
        return p;
    }

    static String draftKey(Hub hub, String chat) { return hub.id + "/" + chat; }

    /** Drops a hub's drafts (unpaired), or one chat's (deleted) when chat isn't null. */
    static void forget(Context c, String hubId, String chat) {
        SharedPreferences p = c.getSharedPreferences("drafts", MODE_PRIVATE);
        SharedPreferences.Editor e = p.edit();
        for (String k : p.getAll().keySet())
            if (chat == null ? k.startsWith(hubId + "/") : k.equals(hubId + "/" + chat)) e.remove(k);
        e.apply();
    }

    static void open(Context c, Hub hub, String id) {
        c.startActivity(new Intent(c, Chat.class).putExtra("hub", hub.id).putExtra("chat", id));
    }

    private void stop() {
        // The queue waits, held, for Resume (0.71); an older hub hands it back instead.
        Ui.bg(this, () -> hub.call("POST", "/v1/chats/" + chatId + "/stop", new JSONObject().put("hold", true)), r -> {
            // Messages that waited behind the stopped turn come back from an older hub: into the
            // composer, ahead of whatever is being typed.
            JSONArray back = r.optJSONArray("returned");
            if (back != null && back.length() > 0) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < back.length(); i++) {
                    JSONObject m = back.optJSONObject(i);
                    if (m == null) continue;
                    // Its images follow the ones already here: their numbers too.
                    String t = TagList.shifted(m.optString("text").trim(), attach.images());
                    if (!t.isEmpty()) sb.append(sb.length() > 0 ? "\n\n" : "").append(t);
                    JSONArray f = m.optJSONArray("files");
                    if (f != null) for (int j = 0; j < f.length(); j++) attach.addUploaded(f.optString(j));
                }
                String now = composer.getText().toString().trim();
                if (!now.isEmpty()) sb.append(sb.length() > 0 ? "\n\n" : "").append(now);
                composer.setText(sb);
                composer.setSelection(composer.length());
                Ui.toast(this, back.length() == 1 ? "The waiting message is back in the composer" : back.length() + " waiting messages are back in the composer");
            }
            load(false);
        });
    }

    private void send() {
        if (editId != 0) { endEdit(true); return; }
        send(comp.sendMode());
    }

    /** `mode`: "steer" or "queue" while the agent works (ignored by an idle chat, and by hubs
     *  before 0.71, which queue). The message shows at once (Echo) and the composer empties; it
     *  goes to the PC in the background, with a client id that makes a repeat harmless. */
    private void send(String mode) {
        String text = composer.getText().toString().trim();
        if (text.isEmpty() && !attach.any() && mentions.length() == 0) return;
        // Syncing: nothing goes out (the PC would refuse it too); the draft stays, the note above says why.
        if (comp.syncing()) { Ui.toast(this, "Syncing… try again in a moment"); return; }
        // Files still uploading don't hold the message: it shows at once and goes once they're up (deliver).
        boolean uploading = attach.busy();
        List<Attach.Up> ups = uploading ? attach.take() : null;
        if (ups != null) ups.removeIf(u -> u.failed); // as before: a file that failed isn't sent
        typing(false, false);
        JSONArray files = uploading ? new JSONArray() : attach.ids();
        JSONArray ms = kept(text);
        String cid = java.util.UUID.randomUUID().toString();
        JSONObject body;
        try {
            body = new JSONObject().put("text", text).put("files", files).put("mentions", ms).put("mode", mode).put("client_id", cid);
            // Never sent without them: after a restart (the uploads gone with the app) it waits for Retry or Discard.
            if (uploading) body.put(WAIT_UPS, true);
        } catch (org.json.JSONException e) {
            return;
        }
        if (uploading) synchronized (waitingUps) { waitingUps.put(cid, ups); }
        long now = System.currentTimeMillis();
        Echo.Msg m = echo.add(cid, text.isEmpty() && (files.length() > 0 || uploading) ? "" : text, body.toString(), now, items.isEmpty() ? 0 : items.lastKey() + 1);
        saveEcho(echoKey, echo);
        // The hub empties the draft everywhere once it has the message; this composer now.
        applying = true;
        composer.setText("");
        attach.clear();
        mentions = new JSONArray();
        drawMentions();
        applying = false;
        drafts(this).edit().remove(draftKey(hub, chatId)).apply();
        drawBars();
        toEnd();
        deliver(hub, chatId, echoKey, m);
        // Still on its way after a moment: the bubble says so.
        Ui.main.postDelayed(() -> { if (!isFinishing()) drawBars(); }, SLOW + 100);
    }

    // ---- messages on their way (Echo) ----

    /** A send this slow says "Sending…" under its bubble (quicker ones don't flash it). */
    private static final long SLOW = 1_500;

    /** Per chat ("<hub id>/<chat id>"): its messages on their way, shared by its screens (a
     *  send outlives the screen it was made on), and the screen showing it now. */
    private static final Map<String, Echo> echoes = new java.util.HashMap<>();
    private static final Map<String, Chat> showing = new java.util.HashMap<>();
    /** Per chat: its sends go one at a time, in the order they were made. */
    private static final Map<String, java.util.concurrent.ExecutorService> lanes = new java.util.HashMap<>();
    private Echo echo;
    private String echoKey;
    /** The messages on their way drawn last time (a new one enters). */
    private Set<String> drawnEchoes = new HashSet<>();

    /** The chat's messages on their way; read from disk the first time in this process, where
     *  a send that was under way goes again (the PC runs it once however often it comes). */
    private static Echo echoOf(Hub hub, String chat, String key) {
        Echo e = echoes.get(key);
        if (e != null) return e;
        e = new Echo();
        echoes.put(key, e);
        List<Echo.Msg> saved = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(echoPrefs().getString(key, "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null) continue;
                Echo.Msg m = new Echo.Msg(o.optString("cid"), o.optString("text"), o.optString("body"), o.optLong("at"), o.optInt("seq"), o.optInt("state"));
                m.why = o.optString("why");
                m.dropped = o.optBoolean("dropped");
                if (!m.cid.isEmpty() && !m.body.isEmpty()) saved.add(m);
            }
        } catch (org.json.JSONException ignored) { }
        for (Echo.Msg m : e.restore(saved, System.currentTimeMillis())) deliver(hub, chat, key, m);
        saveEcho(key, e);
        return e;
    }

    private static SharedPreferences echoPrefs() { return Ui.app.getSharedPreferences("echoes", MODE_PRIVATE); }

    private static void saveEcho(String key, Echo e) {
        JSONArray a = new JSONArray();
        for (Echo.Msg m : e.shown()) {
            try {
                a.put(new JSONObject().put("cid", m.cid).put("text", m.text).put("body", m.body).put("at", m.at).put("seq", m.seq).put("state", m.state).put("why", m.why).put("dropped", m.dropped));
            } catch (org.json.JSONException ignored) { }
        }
        if (a.length() == 0) echoPrefs().edit().remove(key).apply();
        else echoPrefs().edit().putString(key, a.toString()).apply();
    }

    /** Sends m in the background (Hub.send: tried again on a dropped way); the answer lands on
     *  the main thread, in the chat's Echo and on the screen showing it. */
    /** A message sent while its files uploaded: the body says so until they're in it. */
    private static final String WAIT_UPS = "_wait_uploads";
    /** Those files, per message (client id), while this process runs. */
    private static final Map<String, List<Attach.Up>> waitingUps = new java.util.HashMap<>();

    private static void deliver(Hub hub, String chat, String key, Echo.Msg m) {
        java.util.concurrent.ExecutorService lane;
        synchronized (lanes) {
            lane = lanes.get(key);
            if (lane == null) {
                java.util.concurrent.ThreadPoolExecutor t = new java.util.concurrent.ThreadPoolExecutor(1, 1, 30, java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.LinkedBlockingQueue<>());
                t.allowCoreThreadTimeOut(true);
                lane = t;
                lanes.put(key, lane);
            }
        }
        lane.execute(() -> {
            String err = null;
            boolean dropped = false;
            try {
                JSONObject body = new JSONObject(m.body);
                if (body.optBoolean(WAIT_UPS)) {
                    List<Attach.Up> ups;
                    synchronized (waitingUps) { ups = waitingUps.get(m.cid); }
                    String why = ups == null ? "Its files were still uploading when Hub closed: discard it and attach them again"
                            : Attach.waitUploads(ups, 15 * 60_000);
                    if (why != null) throw new Hub.ApiError(400, why);
                    JSONArray ids = new JSONArray();
                    for (Attach.Up u : ups) if (u.id != null && !u.id.isEmpty()) ids.put(u.id);
                    body.put("files", ids);
                    body.remove(WAIT_UPS);
                    m.body = body.toString(); // kept with the echo from now on (saved below)
                    synchronized (waitingUps) { waitingUps.remove(m.cid); }
                }
                hub.send(chat, body);
            } catch (Exception x) {
                err = Hub.why(x);
                // No answer from the PC (the way, its Hub restarting), or one that passes (the chat's PC off, the chat
                // syncing): sent again once the PC answers. A refusal (a bad upload…) stays until Retry or Discard.
                dropped = x instanceof Hub.ApiError ? passing((Hub.ApiError) x) : !(x instanceof Net.WrongKey || x instanceof org.json.JSONException);
            }
            final String fe = err;
            final boolean fd = dropped;
            Ui.main.post(() -> {
                Echo e = echoes.get(key);
                if (e == null) return;
                boolean there = fe == null ? e.sent(m.cid, System.currentTimeMillis()) : e.failed(m.cid, fe, fd);
                if (!there) return; // its card came first, or it was discarded
                saveEcho(key, e);
                Chat c = showing.get(key);
                if (c != null && !c.isFinishing()) c.echoed(fe == null);
                // The PC answers: what failed on the way before goes again.
                if (fe == null) resend(hub, chat, key);
            });
        });
    }

    /** A refusal that passes by itself: the chat's PC off or unreachable (503), the chat syncing (409 "Syncing…"). */
    static boolean passing(Hub.ApiError x) {
        String m = x.getMessage() == null ? "" : x.getMessage();
        return x.code == 503 || (x.code == 409 && m.startsWith("Syncing"));
    }

    /** The chat's messages that failed on the way (Echo.again) go again: the PC answers now (the
     *  chat reconnected, another send went, the screen came back). */
    private static void resend(Hub hub, String chat, String key) {
        Echo e = echoes.get(key);
        if (e == null) return;
        List<Echo.Msg> again = e.again(System.currentTimeMillis());
        if (again.isEmpty()) return;
        saveEcho(key, e);
        Chat c = showing.get(key);
        if (c != null && !c.isFinishing()) c.drawBars();
        for (Echo.Msg m : again) deliver(hub, chat, key, m);
    }

    /** The PC answered a send: the bubble shows it; once accepted, the chat is read at once
     *  (and again shortly, for a copy of another PC's chat, whose card comes from there). */
    private void echoed(boolean accepted) {
        drawBars();
        if (!accepted) return;
        load(false);
        for (long d : new long[] { 1_500, 4_000 }) Ui.main.postDelayed(() -> { if (!isFinishing() && echo.waiting()) load(false); }, d);
        Ui.main.postDelayed(() -> {
            if (!isFinishing() && echo.settle(seen(), System.currentTimeMillis())) { saveEcho(echoKey, echo); drawBars(); }
        }, Echo.SENT_FOR + 200);
    }

    /** The user cards and queued messages the chat shows now (Echo.settle). */
    private List<Echo.Seen> seen() {
        List<Echo.Seen> out = new ArrayList<>();
        for (Map.Entry<Integer, JSONObject> e : items.entrySet())
            if ("user".equals(e.getValue().optString("kind"))) out.add(new Echo.Seen(e.getKey(), e.getValue().optString("text")));
        JSONArray q = bars == null ? null : bars.optJSONArray("queue");
        if (q != null) for (int i = 0; i < q.length(); i++) {
            JSONObject m = q.optJSONObject(i);
            if (m != null) out.add(new Echo.Seen(-1, m.optString("text")));
        }
        return out;
    }

    /** A message on its way, drawn as the user's bubble: faint while it goes, "Sending…" when
     *  that takes a while; not sent: a red line, a tap tries again, a long press offers more. */
    private View echoView(Echo.Msg m) {
        LinearLayout w = Ui.col(this);
        w.setGravity(Gravity.END);
        String shown = m.text.isEmpty() ? "\uD83D\uDCCE " + filesOf(m) : m.text;
        TextView t = Ui.text(this, shown, 16, Ui.FG);
        t.setBackground(Ui.round(Ui.G100, 0, 20));
        t.setPadding(Ui.dp(16), Ui.dp(11), Ui.dp(16), Ui.dp(11));
        t.setMaxWidth(maxBubble());
        if (m.state == Echo.FAILED) t.setBackground(Ui.round(Ui.G100, Ui.RED, 20));
        w.addView(t, Ui.wrap());
        // WhatsApp's marks under it: a clock while it goes ("Sending…" too when that takes a while), ✓ once the PC
        // has it (its card then takes the place, and the working line shows under it); not sent: red, Tap to retry.
        long now = System.currentTimeMillis();
        String mark = m.state == Echo.SENT ? "✓" : m.state == Echo.FAILED ? "⚠ Not sent · Tap to retry" : now - m.at >= SLOW ? "🕓 Sending…" : "🕓";
        TextView st = Ui.text(this, mark, 12, m.state == Echo.FAILED ? Ui.RED : Ui.G600);
        st.setContentDescription(m.state == Echo.SENT ? "sent" : m.state == Echo.FAILED ? "not sent" : "sending");
        if (m.state != Echo.FAILED) {
            w.addView(st, Ui.margins(Ui.wrap(), 0, 3, 4, 0));
            return w;
        }
        // Not sent: why (the PC's answer, or that it didn't answer), and a way out beside Tap to retry: Discard
        // (Persons' failed bubbles go with a long press; that menu is here too, with Edit).
        if (!m.why.isEmpty()) {
            TextView why = Ui.text(this, m.why, 12, Ui.G600);
            why.setMaxWidth(maxBubble());
            why.setMaxLines(3);
            why.setEllipsize(android.text.TextUtils.TruncateAt.END);
            why.setGravity(Gravity.END);
            w.addView(why, Ui.margins(Ui.wrap(), 0, 3, 4, 0));
        }
        LinearLayout row = Ui.row(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        TextView discard = Ui.bold(this, "✕ Discard", 12, Ui.G700);
        discard.setPadding(Ui.dp(10), Ui.dp(4), Ui.dp(10), Ui.dp(4));
        discard.setBackground(Ui.press(Ui.CARD, Ui.LINE, 12));
        discard.setContentDescription("Discard this message");
        discard.setOnClickListener(v -> discardEcho(m));
        row.addView(discard, Ui.wrap());
        row.addView(st, Ui.margins(Ui.wrap(), 10, 0, 4, 0));
        w.addView(row, Ui.margins(Ui.wrap(), 0, 4, 0, 0));
        w.setOnClickListener(v -> retryEcho(m));
        w.setOnLongClickListener(v -> { echoMenu(m); return true; });
        w.setContentDescription("Not sent" + (m.why.isEmpty() ? "" : ": " + m.why) + ". Tap to retry, long-press for more.");
        return w;
    }

    /** A message that wasn't sent, away: it won't go (a late answer for it finds nothing). */
    private void discardEcho(Echo.Msg m) {
        echo.remove(m.cid);
        saveEcho(echoKey, echo);
        drawBars();
    }

    private static String filesOf(Echo.Msg m) {
        try {
            JSONObject b = new JSONObject(m.body);
            if (b.optBoolean(WAIT_UPS)) {
                List<Attach.Up> ups;
                synchronized (waitingUps) { ups = waitingUps.get(m.cid); }
                int n = ups == null ? 0 : ups.size();
                return n == 1 ? "1 file (uploading…)" : n > 1 ? n + " files (uploading…)" : "files";
            }
            int n = b.optJSONArray("files") == null ? 0 : b.optJSONArray("files").length();
            return n == 1 ? "1 file" : n + " files";
        } catch (org.json.JSONException e) {
            return "files";
        }
    }

    private void retryEcho(Echo.Msg m) {
        if (!echo.retry(m.cid)) return;
        saveEcho(echoKey, echo);
        drawBars();
        deliver(hub, chatId, echoKey, m);
    }

    /** A message that wasn't sent: try again (the same message: sent once even if the first
     *  try did arrive), back to the composer to change it, or away. */
    private void echoMenu(Echo.Msg m) {
        List<Sheet.Option> o = new ArrayList<>();
        o.add(new Sheet.Option("retry", "Try again", m.why.isEmpty() ? null : m.why, true));
        o.add(new Sheet.Option("edit", "Edit", "Back to the composer", true));
        o.add(new Sheet.Option("delete", "Discard", "Don't send it", true));
        Sheet.pick(this, "Not sent", null, o, null, id -> {
            if ("retry".equals(id)) { retryEcho(m); return; }
            if ("edit".equals(id)) {
                String now = composer.getText().toString();
                composer.setText(now.trim().isEmpty() ? m.text : now + "\n" + m.text);
                composer.setSelection(composer.length());
                // Its files, when it went while they uploaded: back in the strip too.
                List<Attach.Up> ups;
                synchronized (waitingUps) { ups = waitingUps.remove(m.cid); }
                if (ups != null) attach.putBack(ups);
            }
            discardEcho(m);
        });
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] granted) {
        super.onRequestPermissionsResult(req, perms, granted);
        if (comp.voice != null) comp.voice.permission(req, granted);
    }

    @Override
    Attach attach() { return attach; }
}
