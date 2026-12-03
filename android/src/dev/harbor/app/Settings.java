package dev.harbor.app;

import dev.harbor.shell.Shell;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** Settings in titled sections, like the desktop's pages: People and memory, the PC's apps, voice,
 *  worktrees, notifications, this app and its updates. No workspace switcher, account, members, PCs or
 *  Sign out (2026-12-03): the sign-in and the workspace stay under the hood (the backup PCs, the failover
 *  to another of the workspace's PCs, the mesh), Hubs asks for a sign-in again when it runs out.
 *  The phone is always black (no light theme). Settings that were dropped keep a
 *  fixed value in code: rows are the comfortable ones (no Density), updates install by
 *  themselves (Update), sending while
 *  the agent works steers (Chat.FOLLOW_UP), web links open in the phone's browser, dictation
 *  detects the language and takes spoken commands (Voice), the PCs transcribe every dictation
 *  (Asr keeps no model), and notifications are instant (Listen) and come whether or not you're
 *  at that PC (Notes). */
public class Settings extends Base {
    private TextView updateNote, gmailSub, discordSub, whatsappSub, appsHead;
    private LinearLayout gmailCard, gmailRowBox, discordBox, whatsappBox, voiceCard;
    private TextView voiceHead;
    private TextView wtHead;
    private LinearLayout wtCard;
    private View discordGap;
    private View updateBtn;
    /** The sections the PC draws (Voice, Worktrees); `older` once it turned out to be a PC without them. */
    private Prims.Screen pcScreen;
    private boolean older;
    /** After a dictionary change from the PC's Voice row: its screen again. */
    private Runnable wordsChanged;
    private long available;
    private boolean installing;
    /** Android's "Install unknown apps" was opened from Update: install once it's allowed. */
    private boolean installWhenAllowed;
    /** Why the version on offer didn't install by itself ("" none). */

    /** The version of the code running (dev.harbor.shell.Shell: a downloaded one, or the APK's
     *  own), in versionCode's numbering. */
    static long myCode(Context c) { return Shell.code(); }

    static String myName(Context c) { return Shell.name(); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (noHub()) return;
        LinearLayout root = frame("Settings", true);
        ScrollView sv = new ScrollView(this);
        LinearLayout col = Ui.col(this);
        col.setPadding(Ui.dp(14), Ui.dp(8), Ui.dp(14), Ui.dp(32));
        sv.addView(col);
        root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));

        // People and memory (and, on a paired PC, this phone and that PC).
        wsBox = Ui.col(this);
        col.addView(wsBox, Ui.fill());
        workspaceRows();

        // Who is who across the PCs, and whose instructions a chat run on another PC uses
        // (GET/PATCH /v1/people, hubs from 0.44; hidden on older ones): with the account.
        if (getIntent().getBooleanExtra("people", false)) people();
        // The "Hub X is ready: tap to install" notification (Update.offer): the install, in
        // front, where Play Protect can ask to scan it.
        long install = getIntent().getLongExtra("install", 0);
        if (b == null && install > Settings.myCode(this)) {
            available = install;
            Ui.main.post(this::update);
        }
        Ui.pool.execute(() -> {
            try {
                hub.get("/v1/people");
                runOnUiThread(() -> { hasPeople = true; workspaceRows(); });
            } catch (Exception e) { /* an older hub: no such call */ }
        });

        // Apps agents on this PC use (Gmail, 0.95: GET /v1/apps/gmail; hidden on older hubs).
        appsHead = section(col, "Apps");
        appsHead.setVisibility(View.GONE);
        LinearLayout apps = card(col);
        apps.setVisibility(View.GONE);
        LinearLayout gm = Ui.cardRow(this, new BrandMark("gmail", 0), "Gmail", "…", Ui.FG, v -> {
            Gmail.changed = this::gmailRow;
            Gmail.show(this, hub);
        });
        gm.addView(Ui.chevron(this));
        Ui.wrapSub(gm, 2);
        apps.addView(gm, Ui.fill());
        gmailSub = (TextView) ((LinearLayout) gm.getChildAt(1)).getChildAt(1);
        gmailRowBox = gm;
        gm.setVisibility(View.GONE);
        gmailCard = apps;
        // Discord (GET /v1/apps/discord; hidden on hubs without it): the desktop card's line.
        discordBox = Ui.col(this);
        discordBox.setVisibility(View.GONE);
        LinearLayout dc = Ui.cardRow(this, new BrandMark("discord", 0), "Discord", "…", Ui.FG, v -> {
            Discord.changed = this::discordRow;
            Discord.show(this, hub, hub.via());
        });
        dc.addView(Ui.chevron(this));
        Ui.wrapSub(dc, 3);
        discordGap = Ui.gap(this);
        discordBox.addView(discordGap);
        discordBox.addView(dc, Ui.fill());
        apps.addView(discordBox, Ui.fill());
        discordSub = (TextView) ((LinearLayout) dc.getChildAt(1)).getChildAt(1);
        if (getIntent().getBooleanExtra("discord", false)) {
            Discord.changed = this::discordRow;
            Discord.show(this, hub, hub.via());
        }
        // WhatsApp (GET /v1/apps/whatsapp; hidden on hubs without it): the desktop card's line.
        whatsappBox = Ui.col(this);
        whatsappBox.setVisibility(View.GONE);
        LinearLayout wa = Ui.cardRow(this, new BrandMark("whatsapp", 0), "WhatsApp", "…", Ui.FG, v -> {
            WhatsApp.changed = this::whatsappRow;
            WhatsApp.show(this, hub, hub.via());
        });
        wa.addView(Ui.chevron(this));
        whatsappBox.addView(Ui.gap(this));
        whatsappBox.addView(wa, Ui.fill());
        apps.addView(whatsappBox, Ui.fill());
        whatsappSub = (TextView) ((LinearLayout) wa.getChildAt(1)).getChildAt(1);
        if (getIntent().getBooleanExtra("whatsapp", false)) {
            WhatsApp.changed = this::whatsappRow;
            WhatsApp.show(this, hub, hub.via());
        }

        // Voice and Worktrees as the PC draws them (POST /v1/ui/settings, Prims): what changes
        // there comes with the PC's release, no new app. The dictionary keeps its own editor.
        LinearLayout fromPc = Ui.col(this);
        col.addView(fromPc, Ui.fill());
        pcScreen = new Prims.Screen(this, hub, "settings", fromPc, new String[] { "dictionary" }, (screen, done) -> {
            if (screen.equals("dictionary")) editDictionary(done);
        });

        // A PC without screens (before 0.172): the app's own Voice and Worktrees rows.
        // Dictation in the composer (Voice): the PC's dictionary (GET /v1/voice, PUT
        // /v1/voice/settings; the section stays hidden on hubs without one).
        voiceHead = section(col, "Voice");
        voiceHead.setVisibility(View.GONE);
        voiceCard = card(col);
        voiceCard.setVisibility(View.GONE);
        // Merged worktrees (GET/PUT /v1/worktrees/settings, the desktop's General › Worktrees; the
        // section stays hidden on hubs without it): account settings, the same on every PC.
        wtHead = section(col, "Worktrees");
        wtHead.setVisibility(View.GONE);
        wtCard = card(col);
        wtCard.setVisibility(View.GONE);
        pcScreen.load(this::olderSections);

        // Notifications (Notes): what the PCs tell this phone about, and when.
        section(col, "Notifications");
        LinearLayout nt = card(col);
        notifyRows(nt);

        // Other apps allowed to chat through Harbor on this phone (LocalApi): shown when there are any.
        LinearLayout others = Ui.col(this);
        col.addView(others, Ui.fill());
        LocalApi.settingsRows(this, others);

        // This app: one row for its version and its update (the latest GitHub release's),
        // with whatever keeps the automatic install from going in said on its line.
        section(col, "App");
        LinearLayout app = card(col);
        LinearLayout updateRow = Ui.cardRow(this, Ui.I_PHONE, "Hub for Android", myName(this), Ui.FG, null);
        updateNote = (TextView) ((LinearLayout) updateRow.getChildAt(1)).getChildAt(1);
        updateBtn = Ui.button(this, "Update", true, v -> update());
        updateBtn.setVisibility(View.GONE);
        updateRow.addView(updateBtn);
        Ui.wrapSub(updateRow, 4);
        app.addView(updateRow, Ui.fill());
        showUpdate(Math.max(Update.known(this), available)); // the version already known to be on offer: no wait for a check

        // The account's sign-in stays under the hood (the backup PCs' workspace, failover): no Sign out here.
        if (hub.id.startsWith(Pair.ID)) card(col).addView(Ui.cardRow(this, Ui.I_PLUG, "Forget this PC", hub.label(), Ui.RED, v -> forgetPc()), Ui.fill());
    }

    /** A section's title over its cards. */
    private TextView section(LinearLayout col, String title) {
        return Prims.section(this, col, title);
    }

    /** Voice and Worktrees on a PC without screens (Prims): the app's own rows, from its older routes. */
    private void olderSections() {
        older = true;
        Ui.pool.execute(() -> {
            try {
                org.json.JSONObject v = hub.call("GET", "/v1/voice", null, 8000);
                runOnUiThread(() -> {
                    // Hubs before 0.76 have no dictionary: the section stays hidden.
                    words = v.has("dictionary") ? v.optJSONArray("dictionary") : null;
                    voiceRows();
                });
            } catch (Exception e) { /* an older hub: no such call */ }
        });
        Ui.pool.execute(() -> {
            try {
                JSONObject v = hub.call("GET", "/v1/worktrees/settings", null, 8000);
                runOnUiThread(() -> worktreeRows(v));
            } catch (Exception e) { /* an older hub: no such call */ }
        });
    }

    /** The dictionary's editor, opened from the PC's Voice row: its words first, then `done`
     *  after each change so the PC's row says the new count. */
    private void editDictionary(Runnable done) {
        wordsChanged = done;
        Ui.bg(this, () -> hub.call("GET", "/v1/voice", null, 8000), v -> {
            words = v.optJSONArray("dictionary");
            if (words == null) words = new org.json.JSONArray();
            dictionary();
        });
    }

    private LinearLayout wsBox;
    private boolean hasPeople;

    /** People and memory, its own section now that the account, members and PCs are off this page (the sign-in and the
     *  workspace stay under the hood: the backup PCs and the failover use them). A paired PC: this phone and that PC. */
    private void workspaceRows() {
        wsBox.removeAllViews();
        if (hub.id.startsWith(Pair.ID)) { pairedRows(); return; }
        if (!hasPeople) return;
        section(wsBox, "People");
        LinearLayout acct = card(wsBox);
        LinearLayout pr = Ui.cardRow(this, Ui.I_BRAIN, "People and memory", "Who is who, and your instructions on other PCs", Ui.FG, v -> people());
        pr.addView(Ui.chevron(this));
        acct.addView(pr, Ui.fill());
    }

    /** Android's "Install unknown apps" for Harbor, straight away: asked once, for every update
     *  after it. Back here with it allowed, a ready update installs (onResume). */
    private void allowInstalls() {
        installWhenAllowed = available > myCode(this);
        Ui.toast(this, "Turn on “Allow from this source” for Hub, then come back");
        try {
            startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            installWhenAllowed = false;
            Ui.toast(this, "Android's settings didn't open: " + e.getMessage());
        }
    }

    private void notifyRows(LinearLayout nt) {
        nt.removeAllViews();
        if (!Notes.allowed(this)) {
            LinearLayout al = Ui.cardRow(this, Ui.I_BELL_OFF, "Allow notifications", "Android blocks Hub's notifications: tap to allow them", Ui.AMBER, v -> {
                if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 42);
                else startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName()));
            });
            Ui.wrapSub(al, 3);
            al.addView(Ui.chevron(this));
            nt.addView(al, Ui.fill());
            nt.addView(Ui.gap(this));
        }
        int on = 0;
        for (String k : Notes.KINDS) if (Notes.on(this, k)) on++;
        LinearLayout kinds = Ui.cardRow(this, Ui.I_BELL, "Notify me when", on + " of " + Notes.KINDS.length + " on", Ui.FG, v -> pickKinds(nt));
        kinds.addView(Ui.chevron(this));
        nt.addView(kinds, Ui.fill());
        nt.addView(Ui.gap(this));
        int qa = Notes.quietFrom(this), qb = Notes.quietTo(this);
        LinearLayout quiet = Ui.cardRow(this, Ui.I_MOON, "Quiet hours", qa < 0 ? "Off" : Notes.hm(qa) + " – " + Notes.hm(qb), Ui.FG, v -> pickQuiet(nt));
        quiet.addView(Ui.chevron(this));
        nt.addView(quiet, Ui.fill());
    }

    private void pickKinds(LinearLayout nt) {
        boolean[] on = new boolean[Notes.KINDS.length];
        for (int i = 0; i < on.length; i++) on[i] = Notes.on(this, Notes.KINDS[i]);
        Ui.dialog(this).setTitle("Notify me when")
                .setMultiChoiceItems(Notes.LABELS, on, (d, i, v) -> on[i] = v)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("OK", (d, w) -> {
                    for (int i = 0; i < on.length; i++) Notes.set(this, Notes.KINDS[i], on[i]);
                    notifyRows(nt);
                }).show();
    }

    private void pickQuiet(LinearLayout nt) {
        Ui.dialog(this).setTitle("Quiet hours").setItems(new String[] { "Off", "Set the hours…" }, (d, w) -> {
            if (w == 0) {
                Notes.prefs(this).edit().putInt("qfrom", -1).putInt("qto", -1).apply();
                notifyRows(nt);
                return;
            }
            int a = Notes.quietFrom(this) < 0 ? 22 * 60 : Notes.quietFrom(this), b = Notes.quietTo(this) < 0 ? 7 * 60 : Notes.quietTo(this);
            new android.app.TimePickerDialog(this, (t1, h1, m1) -> new android.app.TimePickerDialog(this, (t2, h2, m2) -> {
                Notes.prefs(this).edit().putInt("qfrom", h1 * 60 + m1).putInt("qto", h2 * 60 + m2).apply();
                notifyRows(nt);
            }, b / 60, b % 60, true) { { setTitle("Until"); } }.show(), a / 60, a % 60, true) { { setTitle("Quiet from"); } }.show();
        }).show();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == 42) recreate();
    }

    private Sheet peopleSheet;

    /** The desktop's Settings › Workspace › People and memory: this PC's owner, GitHub login and
     *  whether their instructions and memory go with their chats on other PCs, then every PC. */
    private void people() {
        Ui.bg(this, () -> hub.get("/v1/people"), this::showPeople);
    }

    private void showPeople(JSONObject r) {
        if (peopleSheet != null) peopleSheet.dialog.dismiss();
        Sheet s = new Sheet(this, "People and memory");
        peopleSheet = s;
        JSONObject me = r.optJSONObject("me");
        if (me == null) me = new JSONObject();
        final JSONObject m = me;
        // Hubs from 0.47 detect the owner (src/profile.rs): ask to confirm until the user has.
        boolean detects = m.has("confirmed");
        boolean confirmed = m.optBoolean("confirmed", true);
        String owner = m.optString("owner"), gh = m.optString("github");
        String shownOwner = m.optString("owner_hint"), shownGh = m.optString("github_hint");
        JSONObject sug = m.optJSONObject("suggested");
        if (detects && !confirmed && !shownOwner.isEmpty()) {
            LinearLayout d = s.card();
            d.setPadding(Ui.dp(18), Ui.dp(14), Ui.dp(16), Ui.dp(14));
            d.addView(Ui.bold(this, "Detected, confirm?", 17, Ui.FG));
            String why = sug == null ? "" : sug.optString("why");
            String who = shownOwner + (shownGh.isEmpty() ? "" : " · GitHub " + shownGh);
            d.addView(Ui.text(this, who + "." + (why.isEmpty() ? "" : " " + why.replaceAll("\\.$", "") + ".") + " Agents and your other PCs see it as this PC's owner.", 14, Ui.G700),
                    Ui.margins(Ui.fill(), 0, 4, 0, 12));
            LinearLayout btns = Ui.row(this);
            btns.addView(Ui.button(this, "Confirm", true, v -> patchPeople("op", "confirm")), Ui.margins(Ui.wrap(), 0, 0, 8, 0));
            btns.addView(Ui.button(this, "Edit", false, v -> editProfile(shownOwner, shownGh)), Ui.wrap());
            d.addView(btns);
        }
        LinearLayout you = s.card();
        String unconf = detects && !confirmed ? " (detected, not confirmed)" : "";
        you.addView(Ui.cardRow(this, Ui.I_USER, "Your name", owner.isEmpty()
                        ? (shownOwner.isEmpty() ? "Not set" : shownOwner + (detects ? unconf : " (from the PC's account)")) : owner, Ui.FG,
                v -> editPerson("Your name", "owner", owner, shownOwner)), Ui.fill());
        you.addView(Ui.gap(this));
        you.addView(Ui.cardRow(this, Ui.I_GLOBE, "Your GitHub login", gh.isEmpty() ? (shownGh.isEmpty() ? "Not set" : shownGh + (detects ? unconf : " (Hub's sign-in)")) : gh, Ui.FG,
                v -> editPerson("Your GitHub login", "github", gh, shownGh)), Ui.fill());
        if (detects) {
            you.addView(Ui.gap(this));
            boolean busy = m.optBoolean("detecting");
            String last = sug == null ? "Not run yet" : "rules".equals(sug.optString("by")) ? "Last run used rules only (no Claude account to ask)" : "Last run asked " + sug.optString("by");
            LinearLayout dr = Ui.cardRow(this, Ui.I_REFRESH, busy ? "Detecting…" : "Detect again",
                    last + ". Reads names and logins on the PC (git, gh, accounts, phones, SSH hosts and key comments; never keys or tokens). A name you typed stays.",
                    Ui.FG, busy ? null : v -> detectAgain());
            Ui.wrapSub(dr, 4);
            you.addView(dr, Ui.fill());
        }
        you.addView(Ui.gap(this));
        boolean send = m.optBoolean("send_context", true);
        you.addView(Ui.cardRow(this, Ui.I_BRAIN, "Send my instructions and memory", send
                ? "On: a chat you drive from this PC that runs on another PC uses your CLAUDE.md, memory and language there, and what it learns comes back"
                : "Off: such chats run with no user instructions or memory", Ui.FG, v -> patchPeople("send_context", !send)), Ui.fill());
        if (m.has("share_github")) {
            boolean ghOut = m.optBoolean("share_github", true);
            you.addView(Ui.gap(this));
            you.addView(Ui.cardRow(this, Ui.I_GLOBE, "My chats on other PCs may use my GitHub here", ghOut
                    ? "On: they can run gh on this PC with Hub's GitHub sign-in, so their issues and PRs are yours"
                    : "Off: only PCs allowed everything get it", Ui.FG, v -> patchPeople("share_github", !ghOut)), Ui.fill());
        }
        org.json.JSONArray pcs = r.optJSONArray("pcs");
        if (pcs != null && pcs.length() > 1) {
            TextView h = Ui.text(this, "Who is who", 13, Ui.G700);
            h.setPadding(Ui.dp(6), Ui.dp(10), Ui.dp(6), Ui.dp(6));
            s.body.addView(h);
            LinearLayout c = s.card();
            for (int i = 0; i < pcs.length(); i++) {
                JSONObject p = pcs.optJSONObject(i);
                if (p == null) continue;
                if (c.getChildCount() > 0) c.addView(Ui.gap(this));
                String title = p.optString("name") + (p.optBoolean("self") ? " (this PC)" : "");
                // Other PCs (hubs from 0.45): what their chats may do with this PC's files; tap to change.
                String share = p.optString("share", "");
                String why = p.optString("why");
                String sub = p.optString("line") + (why.isEmpty() ? "" : "\n" + why) + (share.isEmpty() ? "" : "\nIts chats here: " + p.optString("share_label"));
                View.OnClickListener tap = share.isEmpty() ? null : v -> pickShare(p.optString("id"), p.optString("name"), share, r.optJSONArray("levels"));
                LinearLayout row = Ui.cardRow(this, Ui.I_MONITOR, title, sub, p.optBoolean("online", true) ? Ui.FG : Ui.G700, tap);
                if (tap != null) row.addView(Ui.chevron(this));
                c.addView(row, Ui.fill());
            }
        }
        s.show();
    }

    private void pickShare(String pc, String name, String now, org.json.JSONArray levels) {
        if (levels == null) return;
        java.util.List<Sheet.Option> o = new java.util.ArrayList<>();
        for (int i = 0; i < levels.length(); i++) {
            JSONObject l = levels.optJSONObject(i);
            if (l != null) o.add(new Sheet.Option(l.optString("id"), l.optString("label"), l.optString("about"), true));
        }
        Sheet.pick(this, "Chats from " + name + " may", "What an agent in a chat that runs on " + name + " may do with this PC's files, shell and GitHub.", o, now, l -> {
            Ui.bg(this, () -> {
                JSONObject s = new JSONObject();
                s.put("pc", pc);
                s.put("level", l);
                JSONObject b = new JSONObject();
                b.put("share", s);
                return hub.call("PATCH", "/v1/people", b);
            }, this::showPeople);
        });
    }

    /** Edit the detected profile: both fields at once, filled with what was detected. */
    private void editProfile(String owner, String gh) {
        LinearLayout f = Ui.col(this);
        f.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), 0);
        EditText name = Ui.input(this, "Your name", false);
        name.setText(owner);
        EditText login = Ui.input(this, "GitHub login", false);
        login.setText(gh);
        f.addView(name, Ui.fill());
        f.addView(login, Ui.margins(Ui.fill(), 0, 8, 0, 0));
        Ui.dialog(this).setTitle("This PC's owner").setView(f).setNegativeButton("Cancel", null)
                .setPositiveButton("Save", (d, w) -> Ui.bg(this, () -> {
                    JSONObject b = new JSONObject();
                    b.put("owner", name.getText().toString().trim());
                    b.put("github", login.getText().toString().trim());
                    return hub.call("PATCH", "/v1/people", b);
                }, this::showPeople)).show();
    }

    /** "Detect again": the hub runs it in the background; ask until it's done (at most ~2 min). */
    private void detectAgain() {
        Ui.bg(this, () -> {
            JSONObject b = new JSONObject();
            b.put("op", "detect");
            JSONObject r = hub.call("PATCH", "/v1/people", b);
            for (int i = 0; i < 40 && r.optJSONObject("me") != null && r.optJSONObject("me").optBoolean("detecting"); i++) {
                Thread.sleep(3000);
                r = hub.get("/v1/people");
            }
            return r;
        }, this::showPeople);
        Ui.toast(this, "Detecting who is who…");
    }

    private void editPerson(String title, String key, String now, String hint) {
        EditText in = Ui.input(this, hint.isEmpty() ? "" : hint, false);
        in.setText(now);
        Ui.dialog(this).setTitle(title).setView(in).setNegativeButton("Cancel", null)
                .setPositiveButton("Save", (d, w) -> patchPeople(key, in.getText().toString().trim())).show();
    }

    private void patchPeople(String key, Object value) {
        Ui.bg(this, () -> {
            JSONObject b = new JSONObject();
            b.put(key, value);
            return hub.call("PATCH", "/v1/people", b);
        }, this::showPeople);
    }

    private LinearLayout card(LinearLayout col) {
        return Prims.card(this, col);
    }

    /** The hub's dictionary (GET /v1/voice `dictionary`, 0.76); null on older hubs. */
    private org.json.JSONArray words;

    /** Merged worktrees: one row saying what goes, tap to change it. */
    private void worktreeRows(JSONObject v) {
        wtCard.removeAllViews();
        wtHead.setVisibility(View.VISIBLE);
        wtCard.setVisibility(View.VISIBLE);
        boolean on = v.optBoolean("delete_merged", true), br = v.optBoolean("delete_branch", true), rm = v.optBoolean("delete_remote", false);
        String sub = !on ? "Off: merged worktrees stay" : "Once a chat's PR is merged" + (br ? (rm ? " · branches too, here and on GitHub" : " · their branches too") : "");
        LinearLayout row = Ui.cardRow(this, Ui.I_FOLDER_GIT, "Delete merged worktrees", sub, Ui.FG, x -> pickWorktrees(v));
        Ui.wrapSub(row, 2);
        row.addView(Ui.chevron(this));
        wtCard.addView(row, Ui.fill());
    }

    private void pickWorktrees(JSONObject v) {
        String[] keys = { "delete_merged", "delete_branch", "delete_remote" };
        String[] labels = { "Delete merged worktrees", "Also delete their branches", "Also delete their branches on GitHub" };
        boolean[] on = { v.optBoolean(keys[0], true), v.optBoolean(keys[1], true), v.optBoolean(keys[2], false) };
        Ui.dialog(this).setTitle("Merged worktrees")
                .setMultiChoiceItems(labels, on, (d, i, x) -> on[i] = x)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("OK", (d, w) -> Ui.pool.execute(() -> {
                    try {
                        JSONObject b = new JSONObject();
                        for (int i = 0; i < keys.length; i++) b.put(keys[i], on[i]);
                        JSONObject r = hub.call("PUT", "/v1/worktrees/settings", b);
                        runOnUiThread(() -> worktreeRows(r));
                    } catch (Exception e) {
                        runOnUiThread(() -> Ui.toast(this, Hub.why(e)));
                    }
                })).show();
    }

    /** Voice: the dictionary, kept on the PC (hubs from 0.76; else the section stays hidden). */
    private void voiceRows() {
        voiceCard.removeAllViews();
        boolean on = words != null;
        voiceHead.setVisibility(on ? View.VISIBLE : View.GONE);
        voiceCard.setVisibility(on ? View.VISIBLE : View.GONE);
        if (!on) return;
        int n = words.length();
        LinearLayout d = Ui.cardRow(this, Ui.I_FILE_TEXT, "Dictionary", n == 0 ? "Names and terms to spell exactly, like SpokPay"
                : n + (n == 1 ? " word" : " words") + " · " + termsPreview(), Ui.FG, v -> dictionary());
        Ui.wrapSub(d, 2);
        d.addView(Ui.chevron(this));
        voiceCard.addView(d, Ui.fill());
    }

    private String termsPreview() {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < words.length() && b.length() < 60; i++) {
            if (b.length() > 0) b.append(", ");
            b.append(words.optJSONObject(i) == null ? "" : words.optJSONObject(i).optString("term"));
        }
        return b.toString();
    }

    /** A hub voice setting (PUT /v1/voice/settings); the rows follow its answer. */
    private void putVoice(String key, Object value) {
        Ui.pool.execute(() -> {
            try {
                org.json.JSONObject v = hub.call("PUT", "/v1/voice/settings", new org.json.JSONObject().put(key, value));
                runOnUiThread(() -> {
                    if (v.has("dictionary")) words = v.optJSONArray("dictionary");
                    if (!older && wordsChanged != null) wordsChanged.run();
                    else voiceRows();
                });
            } catch (Exception e) {
                runOnUiThread(() -> Ui.toast(this, Hub.why(e)));
            }
        });
    }

    /** The dictionary: its words (tap one to edit or remove it), and Add. Kept on the PC, which
     *  spells them in everything it transcribes for this phone and for itself. */
    private void dictionary() {
        int n = words.length();
        String[] items = new String[n + 1];
        for (int i = 0; i < n; i++) {
            org.json.JSONObject e = words.optJSONObject(i);
            org.json.JSONArray snd = e == null ? null : e.optJSONArray("sounds");
            items[i] = (e == null ? "" : e.optString("term")) + (snd != null && snd.length() > 0 ? "  ·  sounds like " + join(snd) : "");
        }
        items[n] = "+ Add a word";
        Ui.dialog(this).setTitle("Dictionary")
                .setItems(items, (x, i) -> editWord(i < n ? i : -1))
                .setNegativeButton("Close", null).show();
    }

    private static String join(org.json.JSONArray a) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < a.length(); i++) { if (i > 0) b.append(", "); b.append(a.optString(i)); }
        return b.toString();
    }

    /** Add (`at` -1) or edit a word: its exact spelling and, optionally, how it comes out wrong. */
    private void editWord(int at) {
        org.json.JSONObject cur = at >= 0 ? words.optJSONObject(at) : null;
        LinearLayout box = Ui.col(this);
        box.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), 0);
        android.widget.EditText term = Ui.input(this, "Word or name, as it's spelled", false);
        android.widget.EditText sounds = Ui.input(this, "Sounds like (optional, commas)", false);
        if (cur != null) {
            term.setText(cur.optString("term"));
            org.json.JSONArray snd = cur.optJSONArray("sounds");
            if (snd != null) sounds.setText(join(snd));
        }
        box.addView(term, Ui.fill());
        box.addView(sounds, Ui.margins(Ui.fill(), 0, 10, 0, 0));
        android.app.AlertDialog.Builder d = Ui.dialog(this).setTitle(at >= 0 ? "Edit word" : "Add a word").setView(box)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", (x, w) -> {
                    String t = term.getText().toString().trim();
                    if (t.isEmpty()) return;
                    try {
                        org.json.JSONObject e = new org.json.JSONObject().put("term", t);
                        org.json.JSONArray sa = new org.json.JSONArray();
                        for (String p : sounds.getText().toString().split(",")) if (!p.trim().isEmpty()) sa.put(p.trim());
                        e.put("sounds", sa);
                        org.json.JSONArray next = new org.json.JSONArray(words.toString());
                        if (at >= 0) next.put(at, e); else next.put(e);
                        putVoice("dictionary", next);
                    } catch (org.json.JSONException ignored) { }
                });
        if (at >= 0) d.setNeutralButton("Remove", (x, w) -> {
            org.json.JSONArray next = new org.json.JSONArray();
            for (int i = 0; i < words.length(); i++) if (i != at) next.put(words.opt(i));
            putVoice("dictionary", next);
        });
        d.show();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (hub == null) return;
        // Back from Android's "Install unknown apps": the update it was opened for goes in.
        if (installWhenAllowed && getPackageManager().canRequestPackageInstalls()) {
            installWhenAllowed = false;
            update();
        } else {
            installWhenAllowed = false;
            refreshUpdate();
        }
        gmailRow(); // back from Google's page or the account sheet
        discordRow();
        whatsappRow();
        // An install that fails after its download (Android or Play Protect refused it).
        Update.changed = () -> { if (!isFinishing()) refreshUpdate(); };
    }

    @Override
    protected void onPause() {
        super.onPause();
        Update.changed = null;
    }

    /** The Apps card's Gmail row: the PC's accounts; the card stays hidden on hubs before 0.95. */
    private void gmailRow() {
        if (gmailCard == null) return;
        Ui.pool.execute(() -> {
            try {
                JSONObject r = hub.get("/v1/apps/gmail");
                runOnUiThread(() -> {
                    gmailSub.setText(Gmail.summary(r));
                    gmailRowBox.setVisibility(View.VISIBLE);
                    gmailCard.setVisibility(View.VISIBLE);
                    appsHead.setVisibility(View.VISIBLE);
                    discordGap.setVisibility(View.VISIBLE);
                });
            } catch (Exception e) { /* an older hub: no such call */ }
        });
    }

    /** The Apps card's Discord row: `card.text` as the desktop shows it, coloured by its tone;
     *  hidden on hubs without the Discord app. */
    private void discordRow() {
        if (discordBox == null) return;
        String pc = hub.via();
        Ui.pool.execute(() -> {
            try {
                JSONObject r = hub.callOn(pc, "GET", "/v1/apps/discord", null);
                runOnUiThread(() -> {
                    discordSub.setText(Discord.summary(r));
                    discordSub.setTextColor(Discord.toneColor(Discord.tone(r)));
                    discordGap.setVisibility(gmailRowBox.getVisibility() == View.VISIBLE ? View.VISIBLE : View.GONE);
                    discordBox.setVisibility(View.VISIBLE);
                    gmailCard.setVisibility(View.VISIBLE);
                    appsHead.setVisibility(View.VISIBLE);
                });
            } catch (Exception e) { /* an older hub: no such call */ }
        });
    }

    /** The Apps card's WhatsApp row: `card.text` as the desktop shows it, coloured by its tone;
     *  hidden on hubs without the WhatsApp app. */
    private void whatsappRow() {
        if (whatsappBox == null) return;
        String pc = hub.via();
        Ui.pool.execute(() -> {
            try {
                JSONObject r = hub.callOn(pc, "GET", "/v1/apps/whatsapp", null);
                runOnUiThread(() -> {
                    whatsappSub.setText(WhatsApp.summary(r));
                    whatsappSub.setTextColor(Discord.toneColor(WhatsApp.tone(r)));
                    whatsappBox.setVisibility(View.VISIBLE);
                    gmailCard.setVisibility(View.VISIBLE);
                    appsHead.setVisibility(View.VISIBLE);
                });
            } catch (Exception e) { /* an older hub: no such call */ }
        });
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (Gmail.result(this, req, res, data)) gmailRow();
    }

    /** The row from what's known, then a quiet look at GitHub's latest release (at most every
     *  5 minutes, Update.check): an update already known shows its Update button straight away. */
    private void refreshUpdate() {
        showUpdate(Update.known(this));
        Ui.pool.execute(() -> {
            long code;
            try { code = Update.check(getApplicationContext(), false); } catch (Exception e) { return; } // offline: what's known stays
            Ui.main.post(() -> { if (!isFinishing()) showUpdate(Math.max(code, Update.known(this))); });
        });
    }

    /** The row for app `code` on offer: its version and an Update button when it's newer than
     *  this one, else just this version. A download in progress keeps its line. */
    private void showUpdate(long code) {
        if (installing) return; // its progress stays on the line
        long mine = myCode(this);
        Context c = getApplicationContext();
        String failed = code > mine ? Update.failure(c, code) : "";
        // No tap on the row: Update appears by itself when GitHub's latest app is newer.
        String note = code > mine ? "Version " + name(code) + " is ready" + (failed.isEmpty() ? "" : " · it didn't install by itself: " + failed)
                : name(mine) + " · up to date";
        updateNote.setText(note);
        available = code;
        updateBtn.setVisibility(code > mine ? View.VISIBLE : View.GONE);
    }

    /** 7001 -> 0.7.1 (android/build.sh: major*1000000 + minor*1000 + patch). */
    static String name(long code) {
        // Hub's builds are numbered by their commit's time; their names come with the offer (Update.named).
        if (code >= 100_000_000L) {
            String n = Update.nameOf(code);
            return n != null ? n : "build " + code;
        }
        return (code / 1000000) + "." + (code / 1000 % 1000) + "." + (code % 1000);
    }

    private void update() {
        if (installing) return;
        // App code alone (Update.code) needs no install, so no "Install unknown apps" either.
        if (!Update.code(this) && !getPackageManager().canRequestPackageInstalls()) {
            allowInstalls();
            return;
        }
        updateBtn.setEnabled(false);
        updateBtn.setAlpha(0.5f);
        updateNote.setText("Downloading…");
        installing = true;
        boolean code = Update.code(this);
        Ui.pool.execute(() -> {
            String err = null;
            try {
                Update.install(getApplicationContext(), (done, total) -> {
                    int pct = (int) (done * 100 / total);
                    Ui.main.post(() -> updateNote.setText("Downloading… " + pct + "%"));
                }, false);
            } catch (Exception e) {
                err = Update.why(e);
            }
            final String fe = err;
            Ui.main.post(() -> {
                installing = false;
                updateBtn.setEnabled(true);
                updateBtn.setAlpha(1f);
                updateNote.setText(fe != null ? "Update failed: " + fe
                        : code ? "Restarting into " + name(available) + "…"
                        : "Installing " + name(available) + "… Hub closes when it's done: open it again and it's back on your chat.");
            });
        });
    }

    /** Hub: this phone and the paired PC (and the Hub PCs it meshes with), no account. */
    private void pairedRows() {
        section(wsBox, "This phone");
        LinearLayout me = card(wsBox);
        String fp = Net.myFp();
        me.addView(Ui.cardRow(this, Ui.disc(this, Ui.I_PHONE, 36), Hub.deviceName(), fp.isEmpty() ? "Paired by key" : "Key " + fp.substring(0, 16) + "…", Ui.FG, null), Ui.fill());
        if (hasPeople) {
            me.addView(Ui.gap(this));
            LinearLayout pr = Ui.cardRow(this, Ui.I_BRAIN, "People and memory", "Who is who, and your instructions on other PCs", Ui.FG, v -> people());
            pr.addView(Ui.chevron(this));
            me.addView(pr, Ui.fill());
        }
        section(wsBox, "PCs");
        LinearLayout pcCard = card(wsBox);
        pcCard.addView(Ui.cardRow(this, Ui.disc(this, Ui.I_MONITOR, 36), hub.pcName.isEmpty() ? hub.label() : hub.pcName,
                "Paired · key " + (hub.fp.length() >= 16 ? hub.fp.substring(0, 16) + "…" : hub.fp), Ui.FG, null), Ui.fill());
        for (Hub.Ep e : hub.eps) {
            pcCard.addView(Ui.gap(this));
            pcCard.addView(Ui.cardRow(this, Ui.disc(this, Ui.I_MONITOR, 36), e.label(), "Meshed with " + hub.label(), Ui.FG, null), Ui.fill());
        }
    }

    private void forgetPc() {
        Ui.dialog(this).setTitle("Forget " + hub.label() + "?")
                .setMessage("This phone forgets the PC, and the PC stops taking it. Chats stay on the PC. To use it again, pair again from Hub › Settings › Phones there.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Forget", (d, w) -> {
                    Pair.forget(this, hub.id);
                    startActivity(new Intent(this, Hubs.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP));
                    finish();
                }).show();
    }

}
