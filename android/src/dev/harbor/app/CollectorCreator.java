package dev.harbor.app;

import android.app.AlertDialog;
import android.content.Context;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/** Collector's screens over the tab: {@link Detail} (a lead's detail), {@link Compose} (Send message) and the bar
 *  they share. */
final class CollectorCreator {
    private CollectorCreator() { }

    /** A screen's bar over the tab: back, the title (child 1), room on the right. */
    static LinearLayout topBar(Collector a, String title, Runnable back) {
        LinearLayout bar = Ui.row(a);
        bar.setPadding(Ui.dp(6), Ui.dp(6), Ui.dp(6), Ui.dp(6));
        bar.setMinimumHeight(Ui.dp(56));
        TextView x = Ui.iconButton(a, Ui.I_LEFT, Ui.FG, v -> back.run());
        x.setContentDescription("Back");
        bar.addView(x);
        TextView t = Ui.subtitle(Ui.bold(a, title, 17, Ui.FG));
        t.setGravity(Gravity.CENTER);
        bar.addView(t, Ui.weight());
        bar.addView(new View(a), new LinearLayout.LayoutParams(Ui.dp(44), Ui.dp(44)));
        return bar;
    }

    // ---------- Send message ----------

    /** Send message, the PC's composer as a phone screen. The top bar (back, "Send message", the lead's name); then a
     *  composer card: To (the destination: every channel of the Persons place picked, Email, WhatsApp, Discord,
     *  Instagram, each with who they are there, in a list over the screen; one that can't send says why) and the
     *  address, the Subject (email), the message; under it "Add to Persons" (Persons' places: each store, SpokPay,
     *  SpokPay, Neobux, Personal; the place's connections are To's), the template it starts from (a list over the screen),
     *  Save as template and Edit template; the CRM's guards. At the bottom, always in sight (over the keyboard too),
     *  the account it goes from and Send: it asks first, then POST /v1/collector/send, a real send, only on that tap.
     *  The template, channel and place picked are remembered (the PC's too). */
    static final class Compose implements Collector.Screen {
        private final Collector a;
        private final Hub h;
        private final String id;
        private final LinearLayout root, body;
        private final TextView fromLine, sendBtn;
        private JSONObject c;
        private EditText to, subject, text;
        private boolean sending;
        /** "email", "whatsapp", "discord" or "instagram": the channel it opens on (the Reach picked), else the usual pick. */
        private final String kind;
        /** What the Reach field held for that kind: To starts with it. */
        private String typedTo;
        /** A place switch: the channel kind it was on (its connections differ), and To as typed. */
        private String switchKind = "", switchTo = "";

        Compose(Collector a, String id, String name) { this(a, id, name, "", ""); }

        Compose(Collector a, String id, String name, String kind) { this(a, id, name, kind, ""); }

        Compose(Collector a, String id, String name, String kind, String to) {
            this.a = a;
            this.kind = kind == null ? "" : kind;
            this.typedTo = to == null ? "" : to.trim();
            this.h = a.hub;
            this.id = id;
            root = Ui.col(a);
            root.setBackgroundColor(Ui.BG);
            Ds.TopBar bar = Ds.topBar(a, Ds.backButton(a, v -> a.pop()), "Send message");
            if (name != null && !name.isEmpty()) bar.sub(name, Ui.G700);
            root.addView(bar.view, Ui.fill());
            ScrollView sv = new ScrollView(a);
            sv.setFillViewport(true);
            body = Ui.col(a);
            body.setPadding(Ui.dp(16), Ui.dp(12), Ui.dp(16), Ui.dp(20));
            sv.addView(body);
            root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
            // The sticky foot: the account it goes from, Send.
            LinearLayout foot = Ui.col(a);
            foot.setBackgroundColor(Ui.BG);
            View line = new View(a);
            line.setBackgroundColor(Ui.LINE);
            foot.addView(line, new LinearLayout.LayoutParams(-1, Math.max(1, Ui.dp(0.5f))));
            LinearLayout fr = Ui.row(a);
            fr.setGravity(Gravity.CENTER_VERTICAL);
            fr.setPadding(Ui.dp(16), Ui.dp(10), Ui.dp(16), Ui.dp(12));
            fromLine = Ui.subtitle(Ui.text(a, "", 12.5f, Ui.G700));
            fr.addView(fromLine, Ui.weight());
            sendBtn = Ui.button(a, "Send", true, v -> trySend());
            sendBtn.setCompoundDrawablePadding(Ui.dp(6));
            fr.addView(sendBtn, Ui.margins(Ui.wrap(), 12, 0, 0, 0));
            foot.addView(fr, Ui.fill());
            root.addView(foot, Ui.fill());
            body.addView(Ds.empty(a, "Loading…"), Ui.fill());
            load("", "", false, false, "");
        }

        @Override public View view() { return root; }

        @Override public void shown() { }

        private String template() { return c == null ? "" : c.optString("template"); }
        private String channel() { return c == null ? "" : c.optString("channel"); }
        private String sendKind() { return c == null ? "gmail" : c.optString("kind", "gmail"); }
        private boolean email() { return "gmail".equals(sendKind()); }
        private String place() { return c == null ? "" : c.optString("place", ""); }
        private String placeLabel() { return c == null ? "SpokPay" : c.optString("placeLabel", "SpokPay"); }

        static String kindLabel(String k) {
            return "whatsapp".equals(k) ? "WhatsApp" : "discord".equals(k) ? "Discord" : "instagram".equals(k) ? "Instagram" : "Email";
        }

        /** The brand mark's kind for a channel kind (Gmail is drawn as email). */
        private JSONObject picked() {
            JSONArray chs = c == null ? null : c.optJSONArray("channels");
            for (int i = 0; chs != null && i < chs.length(); i++) {
                JSONObject ch = chs.optJSONObject(i);
                if (ch != null && ch.optString("id").equals(channel())) return ch;
            }
            return null;
        }

        private String templateName() {
            JSONArray ts = c == null ? null : c.optJSONArray("templates");
            for (int i = 0; ts != null && i < ts.length(); i++) {
                JSONObject t = ts.optJSONObject(i);
                if (t != null && t.optString("id").equals(template())) return t.optString("name");
            }
            return "Template";
        }

        /** GET compose: the message for this template, channel and Persons place ("" the one picked last); keep = what
         *  was written stays (another channel or place); remember = the user picked it, so the next composer (PC or
         *  phone) opens on it. */
        private void load(String template, String channel, boolean keep, boolean remember, String place) { load(template, channel, keep, remember, place, false); }

        /** The same; byTemplate: the template was just picked, so its Persons place (if it has one) moves "Add to
         *  Persons ›" there. */
        private void load(String template, String channel, boolean keep, boolean remember, String place, boolean byTemplate) {
            if (h == null) return;
            final String keepText = keep && text != null ? text.getText().toString() : null;
            final String keepSubject = keep && subject != null ? subject.getText().toString() : null;
            final String pl = place.isEmpty() ? place() : place;
            final String want = !switchKind.isEmpty() ? switchKind : kind;
            Ui.bg(a, () -> h.get("/v1/collector/compose?id=" + Collector.q(id) + "&template=" + Collector.q(template) + "&channel=" + Collector.q(channel) + (channel.isEmpty() ? "&kind=" + Collector.q(want) : "") + "&place=" + Collector.q(pl) + (remember ? "&remember=1" : "") + (byTemplate ? "&bytemplate=1" : "")), r -> {
                c = r;
                draw();
                if (!switchTo.isEmpty() && to != null && sendKind().equals(switchKind)) to.setText(switchTo);
                switchKind = "";
                switchTo = "";
                // the Reach field's value goes into To once, when the composer opens on its channel
                String k = sendKind();
                if (!typedTo.isEmpty() && to != null && (k.equals(kind) || ("email".equals(kind) && "gmail".equals(k)))) to.setText(typedTo);
                typedTo = "";
                if (keepText != null && text != null) text.setText(keepText);
                if (keepSubject != null && subject != null && !keepSubject.isEmpty()) subject.setText(keepSubject);
            });
        }

        /** A pill that opens a list (the destination, the place, the template): its mark, its label, a chevron. */
        private LinearLayout pill(View lead, String label, View.OnClickListener on) {
            LinearLayout p = Ui.row(a);
            p.setGravity(Gravity.CENTER_VERTICAL);
            p.setPadding(Ui.dp(12), 0, Ui.dp(10), 0);
            p.setMinimumHeight(Ui.dp(40));
            p.setBackground(Ui.press(Ui.G100, Ui.LINE, 20));
            if (lead != null) p.addView(lead, Ui.margins(new LinearLayout.LayoutParams(Ui.dp(16), Ui.dp(16)), 0, 0, 8, 0));
            TextView t = Ui.subtitle(Ui.bold(a, label, 14, Ui.FG));
            p.addView(t, Ui.wrap());
            p.addView(Ui.icon(a, Ui.I_DOWN, 14, Ui.G700), Ui.margins(new LinearLayout.LayoutParams(Ui.dp(16), Ui.dp(16)), 6, 0, 0, 0));
            p.setOnClickListener(on);
            return p;
        }

        private TextView label(String s) {
            TextView t = Ui.text(a, s, 13, Ui.G600);
            t.setMinWidth(Ui.dp(34));
            return t;
        }

        private View hairline() {
            View v = new View(a);
            v.setBackgroundColor(Ui.LINE);
            return v;
        }

        private void draw() {
            body.removeAllViews();
            to = subject = text = null;
            if (c == null) return;
            JSONObject picked = picked();
            String sk = sendKind();
            boolean em = email();
            // The composer card: To (destination + address), Subject, the message.
            LinearLayout card = Ui.col(a);
            card.setBackground(Ui.round(Ui.CARD, Ui.LINE, 16));
            card.setPadding(Ui.dp(12), Ui.dp(10), Ui.dp(12), Ui.dp(12));
            LinearLayout tr = Ui.row(a);
            tr.setGravity(Gravity.CENTER_VERTICAL);
            tr.addView(label("To"), Ui.wrap());
            tr.addView(pill(brand(a, sk, 16, picked != null && picked.optBoolean("connected") ? brandColor(sk) : Ui.G600, picked == null || !picked.optBoolean("connected")), picked == null ? "Pick where it goes" : kindLabel(sk), v -> pickDestination()), Ui.wrap());
            card.addView(tr, Ui.fill());
            to = Ui.input(a, em ? "their@email.com" : "whatsapp".equals(sk) ? "+55 11 91234-5678" : "discord".equals(sk) ? "Discord username or user ID" : "@handle", false);
            to.setInputType(em ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS : "whatsapp".equals(sk) ? InputType.TYPE_CLASS_PHONE : InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
            to.setTypeface(Ui.sans);
            to.setBackground(Ui.round(Ui.BG, Ui.LINE, 12));
            to.setText(c.optString("to"));
            card.addView(to, Ui.margins(Ui.fill(), 0, 10, 0, 0));
            if (picked != null && !picked.optString("why").isEmpty())
                card.addView(Collector.pad(Ui.text(a, picked.optString("why"), 12.5f, picked.optBoolean("connected") ? Ui.G600 : Ui.AMBER), 6), Ui.fill());
            JSONArray chs = c.optJSONArray("channels");
            if (chs == null || chs.length() == 0)
                card.addView(Collector.pad(Ui.text(a, "Nothing to send on: connect Gmail, WhatsApp, Discord or Instagram in Persons › " + placeLabel() + ".", 12.5f, Ui.AMBER), 6), Ui.fill());
            card.addView(hairline(), Ui.margins(new LinearLayout.LayoutParams(-1, Math.max(1, Ui.dp(0.5f))), -12, 12, -12, 12));
            if (em) {
                subject = Ui.input(a, "Subject", false);
                subject.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
                subject.setBackground(Ui.round(Ui.BG, Ui.LINE, 12));
                subject.setText(c.optString("subject"));
                card.addView(subject, Ui.margins(Ui.fill(), 0, 0, 0, 10));
            }
            text = Ui.input(a, "Write the message", true);
            text.setMinLines(9);
            text.setGravity(Gravity.TOP | Gravity.START);
            text.setLineSpacing(0, 1.12f);
            text.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15);
            text.setBackground(Ui.round(Ui.BG, Ui.LINE, 12));
            text.setText(c.optString("text"));
            card.addView(text, Ui.fill());
            body.addView(card, Ui.fill());
            // Where in Persons they go.
            LinearLayout pr = Ui.row(a);
            pr.setGravity(Gravity.CENTER_VERTICAL);
            pr.addView(Ui.text(a, "Add to Persons ›", 13.5f, Ui.G700), Ui.margins(Ui.wrap(), 2, 0, 10, 0));
            pr.addView(pill(Ui.icon(a, Ui.I_USERS, 14, Ui.G700), placeLabel(), v -> pickPlace()), Ui.wrap());
            body.addView(pr, Ui.margins(Ui.fill(), 0, 16, 0, 0));
            // The template: pick one (it fills the message again), save what's written into it, or edit it.
            LinearLayout tl = Ui.row(a);
            tl.setGravity(Gravity.CENTER_VERTICAL);
            tl.addView(Ui.text(a, "Template", 13.5f, Ui.G700), Ui.margins(Ui.wrap(), 2, 0, 10, 0));
            tl.addView(pill(Ui.icon(a, Ui.I_FILE, 14, Ui.G700), templateName(), v -> pickTemplate()), Ui.wrap());
            body.addView(tl, Ui.margins(Ui.fill(), 0, 10, 0, 0));
            LinearLayout tb = Ui.row(a);
            tb.addView(Ui.rowButton(a, "Save as template", false, v -> saveAsTemplate()), Ui.wrap());
            tb.addView(Ui.rowButton(a, "Edit template", false, v -> editTemplate()), Ui.margins(Ui.wrap(), 8, 0, 0, 0));
            body.addView(tb, Ui.margins(Ui.fill(), 0, 10, 0, 0));
            // The guards.
            JSONObject g = c.optJSONObject("guard");
            boolean blocked = false;
            if (g != null) {
                String already = g.optString("already", "");
                if (!already.isEmpty() && !"null".equals(already)) body.addView(Collector.pad(Ui.text(a, already, 12.5f, Ui.AMBER), 10), Ui.fill());
                if (g.optBoolean("justSent")) {
                    blocked = true;
                    body.addView(Collector.pad(Ui.text(a, "Just sent to them: wait a couple of minutes before another.", 12.5f, Ui.RED), 10), Ui.fill());
                }
            }
            // The foot: from, Send.
            boolean ok = picked != null && picked.optBoolean("connected");
            String acc = picked == null ? "" : picked.optString("account", "");
            String conn = picked == null ? "" : picked.optString("conn", "");
            fromLine.setText(ok ? "From " + (!acc.isEmpty() && !"null".equals(acc) ? acc + " · " : "") + conn : picked == null ? "Nothing to send on" : picked.optString("why"));
            fromLine.setTextColor(ok ? Ui.G700 : Ui.AMBER);
            boolean can = ok && !blocked && !sending;
            sendBtn.setText(sending ? "Sending…" : "Send");
            sendBtn.setEnabled(can);
            sendBtn.setAlpha(can ? 1f : 0.45f);
        }

        /** A list over the screen (the destination, the place, the template): rows of a mark, a title and a line under
         *  it, the picked one ticked; a tap picks and closes it. */
        static void sheet(Context a, String title, java.util.List<View> rows, java.util.List<Runnable> picks) {
            android.app.Dialog dlg = new android.app.Dialog(a);
            dlg.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
            LinearLayout box = Ui.col(a);
            box.setBackground(Ui.round(Ui.CARD, Ui.LINE, 18));
            box.setPadding(Ui.dp(6), Ui.dp(6), Ui.dp(6), Ui.dp(8));
            TextView t = Ds.caps(a, title, false);
            t.setPadding(Ui.dp(12), Ui.dp(8), Ui.dp(12), Ui.dp(6));
            box.addView(t, Ui.fill());
            for (int i = 0; i < rows.size(); i++) {
                final Runnable run = picks.get(i);
                View r = rows.get(i);
                r.setOnClickListener(v -> { dlg.dismiss(); if (run != null) run.run(); });
                box.addView(r, Ui.fill());
            }
            ScrollView sv = new ScrollView(a);
            sv.addView(box);
            dlg.setContentView(sv);
            android.view.Window w = dlg.getWindow();
            if (w != null) {
                w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT));
                w.setLayout(a.getResources().getDisplayMetrics().widthPixels - Ui.dp(32), android.view.ViewGroup.LayoutParams.WRAP_CONTENT);
                w.setDimAmount(0.6f);
            }
            dlg.setCanceledOnTouchOutside(true);
            dlg.show();
        }

        /** One row of a list: its mark, the title (and what's beside it), the line under it, a tick when picked. */
        static LinearLayout sheetRow(Context a, View mark, String title, String beside, String under, int underColor, boolean on, boolean dim) {
            LinearLayout r = Ui.row(a);
            r.setGravity(Gravity.CENTER_VERTICAL);
            r.setMinimumHeight(Ui.dp(56));
            r.setPadding(Ui.dp(10), Ui.dp(8), Ui.dp(12), Ui.dp(8));
            r.setBackground(Ui.press(on ? Ui.G100 : 0, 0, 12));
            if (mark != null) {
                android.widget.FrameLayout f = new android.widget.FrameLayout(a);
                f.setBackground(Ui.round(Ui.G100, 0, 10));
                f.addView(mark, new android.widget.FrameLayout.LayoutParams(Ui.dp(16), Ui.dp(16), Gravity.CENTER));
                r.addView(f, new LinearLayout.LayoutParams(Ui.dp(34), Ui.dp(34)));
            }
            LinearLayout col = Ui.col(a);
            col.setPadding(Ui.dp(12), 0, Ui.dp(8), 0);
            LinearLayout tl = Ui.row(a);
            tl.addView(Ui.bold(a, title, 15, dim ? Ui.G600 : Ui.FG), Ui.wrap());
            if (beside != null && !beside.isEmpty()) tl.addView(Ui.subtitle(Ui.text(a, beside, 14, Ui.G700)), Ui.margins(Ui.weight(), 8, 0, 0, 0));
            col.addView(tl, Ui.fill());
            if (under != null && !under.isEmpty()) {
                TextView u = Ui.text(a, under, 12.5f, underColor);
                u.setMaxLines(2);
                u.setEllipsize(TextUtils.TruncateAt.END);
                col.addView(u, Ui.margins(Ui.fill(), 0, 2, 0, 0));
            }
            r.addView(col, Ui.weight());
            if (on) r.addView(Ui.icon(a, Ui.I_CHECK, 16, Ui.FG), new LinearLayout.LayoutParams(Ui.dp(20), Ui.dp(20)));
            return r;
        }

        private void pickDestination() {
            JSONArray chs = c == null ? null : c.optJSONArray("channels");
            if (chs == null || chs.length() == 0) { Ui.toast(a, "Nothing to send on in Persons › " + placeLabel() + "."); return; }
            java.util.List<View> rows = new java.util.ArrayList<>();
            java.util.List<Runnable> picks = new java.util.ArrayList<>();
            for (int i = 0; i < chs.length(); i++) {
                JSONObject ch = chs.optJSONObject(i);
                if (ch == null) continue;
                final String cid = ch.optString("id");
                boolean ok = ch.optBoolean("connected"), on = cid.equals(channel());
                String k = ch.optString("kind");
                String acc = ch.optString("account", "");
                String under = ok ? ch.optString("conn") + (!acc.isEmpty() && !"null".equals(acc) ? " · " + acc : "") + (ch.optString("to").isEmpty() ? " · none yet: type it in To" : "") : ch.optString("why");
                rows.add(sheetRow(a, brand(a, k, 16, ok ? brandColor(k) : Ui.G600, !ok), kindLabel(ch.optString("kind")), ch.optString("to"), under, ok ? Ui.G600 : Ui.AMBER, on, !ok));
                picks.add(on ? null : () -> load(template(), cid, true, true, ""));
            }
            sheet(a, "Send through Persons › " + placeLabel(), rows, picks);
        }

        private void pickPlace() {
            JSONArray pls = c == null ? null : c.optJSONArray("places");
            if (pls == null || pls.length() == 0) return;
            java.util.List<View> rows = new java.util.ArrayList<>();
            java.util.List<Runnable> picks = new java.util.ArrayList<>();
            for (int i = 0; i < pls.length(); i++) {
                JSONObject p = pls.optJSONObject(i);
                if (p == null) continue;
                final String pv = p.optString("value");
                boolean on = pv.equals(place());
                boolean store = "stores".equals(p.optString("section"));
                rows.add(sheetRow(a, Ui.icon(a, store ? Ui.I_TAG : Ui.I_USERS, 15, Ui.G900), p.optString("label"), "", store ? "A store (Stores' connections)" : "", Ui.G600, on, false));
                picks.add(on ? null : () -> {
                    // the same kind of channel there when it has one, and what's written stays
                    switchKind = sendKind();
                    switchTo = to == null ? "" : to.getText().toString();
                    load(template(), "", true, true, pv);
                });
            }
            sheet(a, "Add them to", rows, picks);
        }

        private void pickTemplate() {
            JSONArray ts = c == null ? null : c.optJSONArray("templates");
            if (ts == null || ts.length() == 0) return;
            java.util.List<View> rows = new java.util.ArrayList<>();
            java.util.List<Runnable> picks = new java.util.ArrayList<>();
            for (int i = 0; i < ts.length(); i++) {
                JSONObject t = ts.optJSONObject(i);
                if (t == null) continue;
                final String tid = t.optString("id");
                boolean on = tid.equals(template());
                rows.add(sheetRow(a, null, t.optString("name"), "", t.optString("description"), Ui.G600, on, false));
                picks.add(on ? null : () -> load(tid, channel(), false, true, "", true));
            }
            sheet(a, "Template", rows, picks);
        }

        /** Checks what's typed (to whom, the subject, the message) and sends right away: no confirmation, the toast after says how it went. */
        private void trySend() {
            if (c == null || to == null || text == null || sending) return;
            final String dest = to.getText().toString().trim();
            final String subj = subject == null ? "" : subject.getText().toString().trim();
            final String msg = text.getText().toString().trim();
            final boolean em = email();
            final String sk = sendKind();
            if (dest.isEmpty()) { Ui.toast(a, em ? "Type their email address." : "whatsapp".equals(sk) ? "Type their WhatsApp number." : "discord".equals(sk) ? "Type their Discord username or user ID." : "Type their Instagram handle."); return; }
            if (msg.isEmpty()) { Ui.toast(a, "The message is empty."); return; }
            if (em && subj.isEmpty()) { Ui.toast(a, "Add a subject."); return; }
            send(dest, subj, msg);
        }

        private void send(String dest, String subj, String msg) {
            if (h == null || sending) return;
            sending = true;
            final String keepTo = dest, keepSubject = subj, keepText = msg;
            draw();
            restore(keepTo, keepSubject, keepText);
            JSONObject b = new JSONObject();
            try {
                b.put("id", id).put("channel", channel()).put("to", dest).put("subject", subj).put("text", msg).put("template", template()).put("place", place().isEmpty() ? "spokpay" : place()).put("recorded", true);
            } catch (Exception ignored) { }
            Ui.pool.execute(() -> {
                try {
                    JSONObject r = h.call("POST", "/v1/collector/send", b, 90_000);
                    Ui.main.post(() -> {
                        sending = false;
                        // sent, or a failure that moved the lead to Sent all the same: the PC says which
                        String notice = r == null ? "" : r.optString("notice", "");
                        Ui.toast(a, !notice.isEmpty() ? notice : r != null && !r.optBoolean("ok", true) ? "Not sent: " + r.optString("error") : "Sent. They're in Persons › " + placeLabel() + ".");
                        // over a lead's detail: on to the next lead of its list
                        if (!a.isDestroyed()) a.sent(id);
                    });
                } catch (Exception e) {
                    Ui.main.post(() -> {
                        sending = false;
                        Ui.toast(a, h.whyDown(e));
                        if (a.isDestroyed()) return;
                        draw();
                        restore(keepTo, keepSubject, keepText);
                    });
                }
            });
        }

        private void restore(String dest, String subj, String msg) {
            if (to != null) to.setText(dest);
            if (subject != null) subject.setText(subj);
            if (text != null) text.setText(msg);
        }

        /** Save as template (the PC's): the subject and message as written go into the picked template (a new one from
         *  Blank), the lead's name turned back into {name}. */
        private void saveAsTemplate() {
            if (h == null || c == null || text == null) return;
            String tid = template();
            String name = c.optString("name");
            String bd = text.getText().toString();
            if (!name.isEmpty()) bd = bd.replace(name, "{name}");
            JSONObject b = new JSONObject();
            try {
                if (!tid.isEmpty() && !"blank".equals(tid)) b.put("id", tid).put("name", templateName());
                else b.put("name", "Template " + new java.text.SimpleDateFormat("dd/MM/yyyy", Locale.US).format(new java.util.Date())).put("description", "");
                // the place picked goes with it: picking it again sends them there
                b.put("subject", subject == null ? "" : subject.getText().toString()).put("body", bd).put("place", place());
            } catch (Exception ignored) { }
            final String keepS = subject == null ? null : subject.getText().toString();
            final String keepT = text.getText().toString();
            final String ch = channel();
            Ui.bg(a, () -> h.call("POST", "/v1/collector/template", b), r -> {
                JSONObject t = r.optJSONObject("template");
                Ui.toast(a, "Template saved");
                String nid = t == null ? tid : t.optString("id", tid);
                Ui.bg(a, () -> h.get("/v1/collector/compose?id=" + Collector.q(id) + "&template=" + Collector.q(nid) + "&channel=" + Collector.q(ch) + "&place=" + Collector.q(place()) + "&remember=1"), r2 -> {
                    String dest = to == null ? "" : to.getText().toString();
                    c = r2;
                    draw();
                    restore(dest, keepS == null ? "" : keepS, keepT);
                });
            });
        }

        /** The picked template itself ({name} and {handle} as they are): name, description, subject, body; Save
         *  (POST template), or Save as new; the message is filled from it again. */
        private void editTemplate() {
            if (h == null || c == null) return;
            final String tid = template().isEmpty() ? "blank" : template(); // none picked yet: the empty message is Blank's
            Ui.bg(a, () -> h.get("/v1/collector/templates"), r -> {
                JSONArray ts = r.optJSONArray("templates");
                JSONObject t = null;
                for (int i = 0; ts != null && i < ts.length(); i++) {
                    JSONObject o = ts.optJSONObject(i);
                    if (o != null && tid.equals(o.optString("id"))) t = o;
                }
                if (t == null) { Ui.toast(a, "That template is gone."); return; }
                LinearLayout box = Ui.col(a);
                box.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), Ui.dp(8));
                final EditText name = field(box, "Name", t.optString("name"), false);
                final EditText desc = field(box, "Description", t.optString("description"), false);
                final EditText subj = field(box, "Subject", t.optString("subject"), false);
                final EditText bd = field(box, "Message", t.optString("body"), true);
                bd.setMinLines(6);
                bd.setGravity(Gravity.TOP | Gravity.START);
                TextView hint = Ui.text(a, "{name} and {handle} are filled in for each creator.", 12, Ui.G600);
                hint.setPadding(0, Ui.dp(8), 0, 0);
                box.addView(hint, Ui.fill());
                ScrollView sv = new ScrollView(a);
                sv.addView(box);
                AlertDialog dlg = Ui.dialog(a).setTitle("Edit template").setView(sv)
                        .setPositiveButton("Save", (x, w) -> saveTemplate(tid, name, desc, subj, bd))
                        .setNeutralButton("Save as new", (x, w) -> saveTemplate("", name, desc, subj, bd))
                        .setNegativeButton("Cancel", null)
                        .create();
                dlg.show();
            });
        }

        private EditText field(LinearLayout box, String label, String value, boolean multi) {
            TextView l = Ui.text(a, label, 13, Ui.G700);
            l.setPadding(Ui.dp(2), Ui.dp(10), 0, Ui.dp(4));
            box.addView(l, Ui.fill());
            EditText e = Ui.input(a, label, multi);
            e.setText(value);
            box.addView(e, Ui.fill());
            return e;
        }

        private void saveTemplate(String tid, EditText name, EditText desc, EditText subj, EditText bd) {
            JSONObject b = new JSONObject();
            try {
                if (!tid.isEmpty()) b.put("id", tid);
                b.put("name", name.getText().toString().trim())
                        .put("description", desc.getText().toString().trim())
                        .put("subject", subj.getText().toString())
                        .put("body", bd.getText().toString());
            } catch (Exception ignored) { }
            final String ch = channel();
            Ui.bg(a, () -> h.call("POST", "/v1/collector/template", b), r -> {
                JSONObject t = r.optJSONObject("template");
                Ui.toast(a, "Template saved");
                load(t == null ? tid : t.optString("id", tid), ch, false, true, "");
            });
        }
    }

    // ---------- A lead's detail ----------

    /** Reach kinds, as the SpokPay CRM has them: one way to contact a creator. */
    static final String[] REACH = {"email", "discord", "whatsapp", "instagram"};

    static String reachLabel(String k) {
        switch (k) {
            case "discord": return "Discord";
            case "whatsapp": return "WhatsApp";
            case "instagram": return "Instagram";
            default: return "Email";
        }
    }

    static int brandColor(String k) {
        switch (k) {
            case "discord": return 0xff5865f2;
            case "whatsapp": return 0xff25d366;
            case "instagram": return 0xffe1306c;
            case "youtube": return 0xffff0000;
            case "tiktok": return 0xfffe2c55;
            case "gmail": return 0xffea4335;
            case "twitch": return 0xff9146ff;
            case "x": return 0xffd7dbe0;
            default: return 0xff9aa4b2;
        }
    }

    /** A colour at the CRM's tint (hex alpha 22). */
    static int tint(int color) { return (color & 0x00ffffff) | 0x22000000; }

    /** A brand's mark, `size` dp: its logo (BrandMark) in its own colours, or all in `color` when `mono`
     *  (off, not connected); a mail or globe glyph in `color` for what has no logo. */
    static View brand(Context c, String kind, float size, int color) { return brand(c, kind, size, color, false); }

    static View brand(Context c, String kind, float size, int color, boolean mono) {
        if (BrandMark.has(kind)) return BrandMark.view(c, kind, size, mono ? color : 0);
        TextView t = Ui.icon(c, "email".equals(kind) ? I_MAIL : Ui.I_GLOBE, size, color);
        t.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(size), Ui.dp(size)));
        return t;
    }

    static final String I_MAIL = "", I_FLAME = "", I_VIDEO = "", I_EYE = "", I_HEART = "",
            I_NOTE = "", I_PENCIL = "", I_AT = "\ue04e";

    /** Lucide's arrow-down (not in the font subset), stroked: the review bar's Skip. */
    static final class ArrowDown extends android.graphics.drawable.Drawable {
        private final android.graphics.Paint p = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        ArrowDown(int color) {
            p.setColor(color);
            p.setStyle(android.graphics.Paint.Style.STROKE);
            p.setStrokeCap(android.graphics.Paint.Cap.ROUND);
            p.setStrokeJoin(android.graphics.Paint.Join.ROUND);
        }
        @Override public void draw(android.graphics.Canvas c) {
            android.graphics.Rect b = getBounds();
            float s = Math.min(b.width(), b.height()) / 24f;
            c.save();
            c.translate(b.left, b.top);
            c.scale(s, s);
            p.setStrokeWidth(2);
            c.drawLine(12, 5, 12, 19, p);
            android.graphics.Path h = new android.graphics.Path();
            h.moveTo(19, 12);
            h.lineTo(12, 19);
            h.lineTo(5, 12);
            c.drawPath(h, p);
            c.restore();
        }
        @Override public void setAlpha(int a) { p.setAlpha(a); }
        @Override public void setColorFilter(android.graphics.ColorFilter f) { p.setColorFilter(f); }
        @Override public int getOpacity() { return android.graphics.PixelFormat.TRANSLUCENT; }
    }

    /** The Reach icon on a lead's card: the brand's mark on its tint. */
    static View reachMark(Context c, String kind) {
        android.widget.FrameLayout f = new android.widget.FrameLayout(c);
        f.setBackground(Ui.round(tint(brandColor(kind)), 0, 6));
        f.addView(brand(c, kind, 14, brandColor(kind)), new android.widget.FrameLayout.LayoutParams(Ui.dp(14), Ui.dp(14), Gravity.CENTER));
        f.setContentDescription("Reach: " + reachLabel(kind));
        return f;
    }

    static String detailPath(String id) { return "/v1/collector/creator?id=" + Collector.q(id); }

    /** Details fetched ahead (one at a time, the newest asked first; a few dozen waiting at most). */
    private static final java.util.concurrent.ThreadPoolExecutor ahead = new java.util.concurrent.ThreadPoolExecutor(1, 1, 30, java.util.concurrent.TimeUnit.SECONDS,
            new java.util.concurrent.LinkedBlockingDeque<Runnable>(40) {
                @Override public boolean offer(Runnable r) { return offerFirst(r); }
            }, (r, e) -> {
                // full: the oldest ask (the far end of the queue) goes
                ((java.util.concurrent.LinkedBlockingDeque<Runnable>) e.getQueue()).pollLast();
                e.getQueue().offer(r);
            });
    static { ahead.allowCoreThreadTimeOut(true); }
    /** Details asked for ahead lately (not again for a while: the opened detail refreshes itself). */
    private static final android.util.LruCache<String, Long> fetched = new android.util.LruCache<>(500);

    /** A lead's detail onto this phone (NetCache: memory and disk) before it's opened; nothing when it's there. */
    static void prefetch(Hub h, String id) {
        if (h == null || id == null || id.isEmpty()) return;
        final String path = detailPath(id);
        synchronized (fetched) {
            Long at = fetched.get(h.id + path);
            if (at != null && System.currentTimeMillis() - at < 10 * 60_000) return;
            fetched.put(h.id + path, System.currentTimeMillis());
        }
        ahead.execute(() -> {
            if (NetCache.get(h.id, path) != null) return;
            try { h.get(path); } catch (Exception ignored) { }
        });
    }

    /** A lead's profile, in the tab's page over the tab bar (the PC's detail dialog, the SpokPay CRM's creator profile, on the
     *  phone's design system). The top bar: back and the name (no pager: a keyboard's ← → still step through the list it
     *  was opened from). Then the profile as the PC's dialog has it: the picture, name, platform (no handle or pills), Open channel, Edit, Reject (only without the review bar: an Approved
     *  lead, not a Sent one) and No Contact (To Available on a No Contact lead; none on a Sent one), the stat tiles (followers, videos, views), then cards: Most
     *  recent (3, a tap opens one), Bio, Reach (Email, Discord, WhatsApp, Instagram, one value, Save / Clear, Send
     *  message). At the bottom, while the lead is under review (not Approved), the review bar: Reject / Skip /
     *  Approve, each going on to the next lead. GET /v1/collector/creator, then POST fill (an older lead's missing data,
     *  read once). */
    static final class Detail implements Collector.Screen {
        private final Collector a;
        private final Hub h;
        private final String id, title;
        private final LinearLayout root, body, foot;
        private final Ds.TopBar bar;
        private final java.util.List<String> queue;
        private boolean busy;
        private JSONObject d;
        private String kind = "email";
        /** A Reach kind was tapped in this detail: Send message opens on its channel (else on the one picked last). */
        private boolean reachPicked;
        private final java.util.Map<String, String> drafts = new java.util.HashMap<>();
        private EditText field, noteField;
        private boolean filling;
        /** When its lead first showed (the review bar waits LeadNav.SETTLE_MS: a double tap doesn't review the next). */
        private long shownAt;
        /** The note as typed (null: as saved), kept through redraws and a live restart (Collector.liveScreen). */
        String typedNote;

        String id() { return id; }
        String title() { return title; }
        java.util.List<String> queue() { return queue; }
        EditText noteField() { return noteField; }

        Detail(Collector a, String id, String name) { this(a, id, name, new java.util.ArrayList<>()); }

        Detail(Collector a, String id, String name, java.util.List<String> queue) {
            this.a = a;
            this.h = a.hub;
            this.id = id;
            this.title = name;
            this.queue = queue;
            root = Ui.col(a);
            root.setBackgroundColor(Ui.BG);
            bar = Ds.topBar(a, Ds.backButton(a, v -> a.pop()), name);
            root.addView(bar.view, Ui.fill());
            ScrollView sv = new ScrollView(a);
            body = Ui.col(a);
            body.setPadding(Ui.dp(16), Ui.dp(8), Ui.dp(16), Ui.dp(24));
            sv.addView(body);
            root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
            foot = Ui.col(a);
            foot.setBackgroundColor(Ui.BG);
            View top = new View(a);
            top.setBackgroundColor(Ui.LINE);
            foot.addView(top, new LinearLayout.LayoutParams(-1, Math.max(1, Ui.dp(0.5f))));
            // The review bar: three equal cells, hairlines between (Approve → the Approved list; Persons gets them with their
            // first message, in the place it pitches for).
            LinearLayout rb = Ui.row(a);
            rb.addView(cell(Ui.I_X, false, "Reject", Ui.RED, "reject"), new LinearLayout.LayoutParams(0, Ui.dp(56), 1));
            rb.addView(rule(), new LinearLayout.LayoutParams(Math.max(1, Ui.dp(0.5f)), -1));
            rb.addView(cell(null, true, "Skip", Ui.G700, "skip"), new LinearLayout.LayoutParams(0, Ui.dp(56), 1));
            rb.addView(rule(), new LinearLayout.LayoutParams(Math.max(1, Ui.dp(0.5f)), -1));
            rb.addView(cell(Ui.I_CHECK, false, "Approve", Ui.GREEN, "approve"), new LinearLayout.LayoutParams(0, Ui.dp(56), 1));
            foot.addView(rb, Ui.fill());
            root.addView(foot, Ui.fill());
            body.addView(Ds.empty(a, "Loading…"), Ui.fill());
            load(true);
        }

        @Override public View view() { return root; }

        @Override public void shown() { load(false); }

        /** Its lead was updated: read again in place; while something in it is being typed, after that. */
        void renewed() {
            if (a.isDestroyed() || !a.isTop(this)) return;
            if (a.getCurrentFocus() instanceof EditText) { Ui.main.postDelayed(this::renewed, 2000); return; }
            load(false);
        }

        /** The previous (-1) or next (+1) lead of the list, in place of this one (a keyboard's ← →). */
        void step(int dir) {
            String other = LeadNav.step(queue, id, dir);
            if (other == null) return;
            a.replace(new Detail(a, other, a.nameOf(other), queue));
        }

        private View rule() {
            View v = new View(a);
            v.setBackgroundColor(Ui.LINE);
            return v;
        }

        /** One cell of the review bar: its icon (or Lucide's arrow-down, drawn) and label in its colour. */
        private View cell(String glyph, boolean down, String label, int color, String what) {
            LinearLayout c = Ui.row(a);
            c.setGravity(Gravity.CENTER);
            c.setBackground(Ui.press(Ui.BG, 0, 0));
            if (glyph != null) c.addView(Ui.icon(a, glyph, 16, color), new LinearLayout.LayoutParams(Ui.dp(18), Ui.dp(18)));
            if (down) {
                ImageView iv = new ImageView(a);
                iv.setImageDrawable(new ArrowDown(color));
                c.addView(iv, new LinearLayout.LayoutParams(Ui.dp(17), Ui.dp(17)));
            }
            // three cells across a phone: 14sp on one line ("Approve" fits a 360dp screen's quarter)
            TextView t = Ui.bold(a, label, 14, color);
            t.setSingleLine(true);
            t.setPadding(Ui.dp(6), 0, 0, 0);
            c.addView(t, Ui.wrap());
            c.setContentDescription(label);
            c.setOnClickListener(v -> review(what));
            return c;
        }

        private void review(String what) {
            if (busy || d == null || !LeadNav.settled(shownAt, android.os.SystemClock.uptimeMillis())) return;
            busy = true;
            a.review(id, d.optString("name", title), what, queue);
            // The next detail replaces this one; a refusal leaves it here, usable again.
            Ui.main.postDelayed(() -> busy = false, 1500);
        }

        private void load(boolean fill) {
            if (h == null) return;
            final String path = detailPath(id);
            if (d == null) {
                // A lead seen before, or prefetched (the list's leads on screen, the next one in a review): its detail
                // as it was at once (NetCache, also after the app was closed), while the PC is asked.
                Ui.pool.execute(() -> {
                    JSONObject c = NetCache.last(h.id, path);
                    if (c != null && c.has("name")) Ui.main.post(() -> { if (d == null && !a.isDestroyed()) take(c, true); });
                });
            }
            Ui.bg(a, () -> h.get(path), r -> {
                take(r, d == null);
                if (!fill) return;
                filling = true;
                JSONObject b = new JSONObject();
                try { b.put("id", id); } catch (Exception ignored) { }
                Ui.pool.execute(() -> {
                    JSONObject f = null;
                    try { f = h.call("POST", "/v1/collector/fill", b, 60_000); } catch (Exception ignored) { }
                    // (the copy a next opening shows at once)
                    if (f != null && f.has("name")) NetCache.put(h.id, path, "", f.toString());
                    final JSONObject got = f;
                    Ui.main.post(() -> {
                        filling = false;
                        if (a.isDestroyed()) return;
                        if (got != null) take(got, false); else draw();
                    });
                });
            });
        }

        /** A fresh detail; the Reach field and the note keep what was typed unless reset. */
        private void take(JSONObject r, boolean reset) {
            String typed = field != null ? field.getText().toString() : null;
            JSONObject old = d;
            d = r;
            if (old == null) {
                shownAt = android.os.SystemClock.uptimeMillis();
                // The review's next lead, before Approve / Skip / Reject (or →) opens it.
                String next = LeadNav.step(queue, id, 1);
                if (next != null) a.prefetchLead(a.rowOf(next), true);
            }
            JSONObject dr = r.optJSONObject("drafts");
            if (reset || old == null) {
                kind = r.optString("reachKind", "email");
                reachPicked = false;
                drafts.clear();
                for (String k : REACH) drafts.put(k, dr == null ? "" : dr.optString(k, ""));
            } else {
                if (typed != null) drafts.put(kind, typed);
                JSONObject od = old.optJSONObject("drafts");
                for (String k : REACH) {
                    String was = od == null ? "" : od.optString(k, "");
                    if (dr != null && was.equals(drafts.get(k))) drafts.put(k, dr.optString(k, ""));
                }
            }
            draw();
        }

        /** A card with a caps head (glyph, TITLE, an optional quiet action on the right); its content goes into it. */
        private LinearLayout card(String glyph, String head, String action, View.OnClickListener on) {
            LinearLayout c = Ds.card(a);
            LinearLayout r = Ui.row(a);
            r.setGravity(Gravity.CENTER_VERTICAL);
            r.setPadding(0, 0, 0, Ui.dp(8));
            r.addView(Ui.icon(a, glyph, 13, Ui.G600), new LinearLayout.LayoutParams(Ui.dp(15), Ui.dp(15)));
            TextView t = Ui.text(a, head, Ds.T_CAPS, Ui.G600);
            t.setTypeface(Ui.semi);
            t.setLetterSpacing(0.06f);
            t.setAllCaps(true);
            t.setPadding(Ui.dp(7), 0, 0, 0);
            r.addView(t, Ui.weight());
            if (action != null) {
                TextView b = Ui.bold(a, action, 13, Ui.G900);
                b.setPadding(Ui.dp(10), Ui.dp(4), Ui.dp(4), Ui.dp(4));
                b.setBackground(Ui.press(0, 0, 10));
                b.setOnClickListener(on);
                r.addView(b, Ui.wrap());
            }
            c.addView(r, Ui.fill());
            body.addView(c, Ui.margins(Ui.fill(), 0, 12, 0, 0));
            return c;
        }

        /** A header action: a 44 dp square outlined icon button, no label; its name for TalkBack and as the long-press tip. */
        private TextView headIcon(String glyph, String name, View.OnClickListener on) {
            TextView t = Ui.icon(a, glyph, 20, Ui.FG);
            t.setBackground(Ui.press(Ui.CARD, Ui.LINE, 12));
            t.setContentDescription(name);
            t.setTooltipText(name);
            t.setOnClickListener(on);
            t.setLayoutParams(Ui.margins(new LinearLayout.LayoutParams(Ui.dp(44), Ui.dp(44)), 4, 0, 4, 0));
            return t;
        }

        private void draw() {
            body.removeAllViews();
            field = null;
            noteField = null;
            if (d == null) return;
            final String name = d.optString("name"), url = d.optString("url");
            bar.title.setText(name);
            // The profile: the picture (round), the name, the platform.
            LinearLayout head = Ui.col(a);
            head.setGravity(Gravity.CENTER_HORIZONTAL);
            head.setPadding(0, Ui.dp(8), 0, 0);
            android.widget.FrameLayout pic = new android.widget.FrameLayout(a);
            TextView ini = Ui.bold(a, Collector.initials(name), 30, 0xffffffff);
            ini.setGravity(Gravity.CENTER);
            ini.setIncludeFontPadding(false);
            ini.setBackground(Ui.round(Collector.color(id), 0, 44));
            pic.addView(ini, new android.widget.FrameLayout.LayoutParams(-1, -1));
            String av = d.optString("avatarId", "");
            if (!av.isEmpty() && !"null".equals(av) && h != null) {
                ImageView iv = new ImageView(a);
                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                iv.setOutlineProvider(Thumbs.OVAL);
                iv.setClipToOutline(true);
                pic.addView(iv, new android.widget.FrameLayout.LayoutParams(-1, -1));
                Thumbs.load(a, h, "/v1/collector/avatar?id=" + av, iv, Ui.dp(88), Ui.dp(88));
            }
            head.addView(pic, new LinearLayout.LayoutParams(Ui.dp(88), Ui.dp(88)));
            TextView nm = Ui.bold(a, name, 20, Ui.FG);
            nm.setGravity(Gravity.CENTER);
            nm.setLetterSpacing(-0.01f);
            head.addView(nm, Ui.margins(Ui.wrap(), 0, 12, 0, 0));
            TextView who = Ui.subtitle(Ui.text(a, d.optString("platform"), 14, Ui.G700));
            head.addView(who, Ui.margins(Ui.wrap(), 0, 3, 0, 0));
            boolean restricted = d.optBoolean("restricted"), approved = !restricted && d.optBoolean("approved"), nocontact = d.optBoolean("nocontact"), sent = d.optBoolean("sent");
            body.addView(head, Ui.fill());
            // The PC dialog's header actions, as same-size square icon buttons (no labels; each says its name to TalkBack and on a
            // long press): Open channel, Edit, Reject, No Contact / To Available. Send message is Reach's. None on the triage card
            // (the review bar shows, not a Restricted lead): no row, no gap; ← back stays.
            boolean triage = !approved && !sent && !restricted;
            if (!triage) {
                LinearLayout acts = Ui.row(a);
                acts.setGravity(Gravity.CENTER);
                if (!url.isEmpty()) acts.addView(headIcon(Ui.I_EXTERNAL, d.optString("openLabel", "Open profile"), v -> Ui.openUrl(a, url)));
                acts.addView(headIcon(I_PENCIL, "Edit", v -> edit()));
                // Reject (to Restricted) in one click, only where there's no review bar (whose Reject does it): an Approved lead;
                // then the next lead. Never on a Restricted or Sent one.
                if (approved && !sent) acts.addView(headIcon(Ui.I_CIRCLE_SLASH, "Reject", v -> review("reject")));
                // To No Contact (no way to reach them), or back to Available; then the next lead. Not for a Sent lead.
                if (!sent) acts.addView(headIcon(nocontact ? Ui.I_ROTATE : Collector.I_PHONE_OFF, nocontact ? "To Available" : "No Contact", v -> review(nocontact ? "nocontact-off" : "nocontact")));
                body.addView(acts, Ui.margins(Ui.fill(), 0, 16, 0, 0));
            }
            // The stat tiles (only those with data): followers, videos, views.
            JSONArray st = d.optJSONArray("stats");
            if (st != null && st.length() > 0) {
                LinearLayout tiles = Ui.row(a);
                tiles.setBaselineAligned(false);
                for (int i = 0; i < st.length(); i++) {
                    JSONObject s = st.optJSONObject(i);
                    if (s == null) continue;
                    LinearLayout t = Ui.col(a);
                    t.setGravity(Gravity.CENTER_HORIZONTAL);
                    t.setPadding(Ui.dp(8), Ui.dp(10), Ui.dp(8), Ui.dp(10));
                    t.setBackground(Ui.round(Ui.CARD, Ui.LINE, 12));
                    t.addView(Ui.bold(a, s.optString("value"), 17, Ui.FG), Ui.wrap());
                    LinearLayout l = Ui.row(a);
                    l.setGravity(Gravity.CENTER_VERTICAL);
                    String ic = s.optString("icon");
                    l.addView(Ui.icon(a, "video".equals(ic) ? I_VIDEO : "heart".equals(ic) ? I_HEART : "eye".equals(ic) ? I_EYE : Ui.I_USERS, 12, Ui.G600), new LinearLayout.LayoutParams(Ui.dp(14), Ui.dp(14)));
                    l.addView(Ui.subtitle(Ui.text(a, s.optString("label"), 12, Ui.G700)), Ui.margins(Ui.wrap(), 4, 0, 0, 0));
                    t.addView(l, Ui.margins(Ui.wrap(), 0, 2, 0, 0));
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -2, 1);
                    if (i > 0) lp.leftMargin = Ui.dp(8);
                    tiles.addView(t, lp);
                }
                body.addView(tiles, Ui.margins(Ui.fill(), 0, 16, 0, 0));
            } else if (filling) {
                TextView t = Ui.text(a, "Reading their profile…", 12.5f, Ui.G600);
                t.setGravity(Gravity.CENTER);
                body.addView(t, Ui.margins(Ui.fill(), 0, 14, 0, 0));
            }
            // Recent videos: three across (16:9 for YouTube, upright for Shorts, TikTok and Reels).
            JSONArray rv = d.optJSONArray("recent");
            if (rv != null && rv.length() > 0) {
                LinearLayout c = card(I_FLAME, "Most recent", null, null);
                LinearLayout row = Ui.row(a);
                row.setBaselineAligned(false); // tops in line, whatever their titles' lines
                row.setGravity(Gravity.TOP);
                int w = (a.getResources().getDisplayMetrics().widthPixels - Ui.dp(32) - Ui.dp(Ds.CARD_PAD_X * 2) - Ui.dp(12)) / 3;
                boolean upright = !"youtube".equals(d.optString("platformKey"));
                for (int i = 0; i < 3; i++) {
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -2, 1);
                    if (i > 0) lp.leftMargin = Ui.dp(6);
                    JSONObject v = i < rv.length() ? rv.optJSONObject(i) : null;
                    if (v == null) { row.addView(new View(a), lp); continue; }
                    row.addView(tile(v, w, upright ? w * 4 / 3 : w * 9 / 16), lp);
                }
                c.addView(row, Ui.fill());
            }
            // Bio: a few lines (a tap shows it all).
            LinearLayout bc = card(I_NOTE, "Bio", null, null);
            String bio = d.optString("bio");
            if (bio.isEmpty()) bc.addView(Ui.text(a, filling ? "Reading their profile…" : "No bio on the profile.", 13.5f, Ui.G600), Ui.fill());
            else {
                TextView t = Ui.text(a, bio, 14, Ui.G900);
                t.setLineSpacing(0, 1.15f);
                t.setMaxLines(5);
                t.setEllipsize(TextUtils.TruncateAt.END);
                t.setOnClickListener(v -> { t.setMaxLines(Integer.MAX_VALUE); t.setEllipsize(null); });
                bc.addView(t, Ui.fill());
            }
            drawPartnership();
            drawReach();
            // The review bar only while the lead is under review (not an Approved or Sent one).
            foot.setVisibility(approved || d.optBoolean("sent") ? View.GONE : View.VISIBLE);
        }

        /** Whether they promote a store or a brand: only the partner's link (a tap opens it in the browser), Edit sets it
         *  by hand. Not expandable. */
        private void drawPartnership() {
            final JSONObject p = d.optJSONObject("partnership");
            if (p == null) return; // a PC on an older version
            // Only when one was found (or may be): "None found" / "Not checked" isn't shown; Edit › Partnership sets it.
            String state = p.optString("state");
            if (!"found".equals(state) && !"possible".equals(state)) return;
            LinearLayout c = card(Ui.I_LINK, "Partnership", "Edit", v -> editPartnership(p));
            JSONArray links = p.optJSONArray("links");
            if (links == null || links.length() == 0) {
                // a PC before links: its line, as it was
                c.addView(Ui.text(a, p.optString("line"), 14, Ui.G900), Ui.fill());
                return;
            }
            for (int i = 0; i < links.length(); i++) {
                JSONObject l = links.optJSONObject(i);
                if (l == null) continue;
                final String u = l.optString("url");
                TextView t = Ui.text(a, l.optString("text"), 14, u.isEmpty() ? Ui.G900 : Ui.BLUE);
                t.setMaxLines(2);
                t.setEllipsize(TextUtils.TruncateAt.END);
                if (!u.isEmpty()) {
                    t.setPaintFlags(t.getPaintFlags() | android.graphics.Paint.UNDERLINE_TEXT_FLAG);
                    t.setOnClickListener(v -> Ui.openUrl(a, u));
                }
                c.addView(t, Ui.margins(Ui.fill(), 0, i == 0 ? 0 : 6, 0, 0));
            }
        }

        /** Set by hand (no check changes it), with the name when it's known, or back to automatic. */
        private void editPartnership(JSONObject p) {
            LinearLayout box = Ui.col(a);
            box.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), Ui.dp(8));
            final EditText name = field(box, "Store or brand (optional)", p.optString("manualName"), false);
            Ui.dialog(a).setTitle("Partnership").setView(box)
                    .setPositiveButton("Has a partner", (x, w) -> setPartnership("yes", name.getText().toString()))
                    .setNegativeButton("No partner", (x, w) -> setPartnership("none", ""))
                    .setNeutralButton("Automatic", (x, w) -> setPartnership("auto", "")).show();
        }

        private void setPartnership(String value, String name) {
            if (h == null) return;
            JSONObject b = new JSONObject();
            try { b.put("id", id).put("value", value).put("name", name); } catch (Exception ignored) { }
            Ui.bg(a, () -> h.call("POST", "/v1/collector/partnership", b), r -> { Ui.toast(a, "Saved"); take(r, false); });
        }

        /** Approve (no message sent): into the Approved list; Persons gets them with their first message. */
        private void approveToPersons(String name) {
            Ui.dialog(a).setTitle("Approve " + name + "?")
                    .setMessage("They leave Available for Approved. They join Persons with the first message you send them, in the place it pitches for. No message is sent.")
                    .setPositiveButton("Approve", (x, w) -> a.post("approve", () -> load(false), "id", id, "approved", true, "to", "list"))
                    .setNegativeButton("Cancel", null).show();
        }

        /** One recent video: its thumbnail (w x th px), two lines of title, "yesterday · 22K views"; a tap opens it. */
        private View tile(JSONObject v, int w, int th) {
            LinearLayout t = Ui.col(a);
            t.setBackground(Ui.press(0, 0, 8));
            ImageView iv = new ImageView(a);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            iv.setBackground(Ui.round(Ui.G200, 0, 8));
            iv.setClipToOutline(true);
            String tid = v.optString("thumbId", "");
            Thumbs.load(a, h, tid.isEmpty() || "null".equals(tid) ? null : "/v1/collector/avatar?id=" + tid, iv, w, th);
            t.addView(iv, new LinearLayout.LayoutParams(-1, th));
            TextView ti = Ui.text(a, v.optString("title").isEmpty() ? "Untitled" : v.optString("title"), 12, Ui.FG);
            ti.setMaxLines(2);
            ti.setEllipsize(TextUtils.TruncateAt.END);
            ti.setPadding(0, Ui.dp(6), 0, 0);
            t.addView(ti, Ui.fill());
            // "yesterday · 22K views" as the PC writes it; a narrow tile breaks it after the "·" rather than cut the views
            String meta = v.optString("meta");
            if (!meta.isEmpty() && !"null".equals(meta)) {
                TextView me = Ui.text(a, meta.replace(" ", "\u00a0").replace("\u00a0·\u00a0", "\u00a0· "), 11, Ui.G600);
                me.setMaxLines(2);
                me.setEllipsize(TextUtils.TruncateAt.END);
                me.setPadding(0, Ui.dp(2), 0, Ui.dp(2));
                t.addView(me, Ui.fill());
            }
            final String u = v.optString("url");
            t.setContentDescription(v.optString("title"));
            t.setOnClickListener(x -> { if (!u.isEmpty()) Ui.openUrl(a, u); });
            return t;
        }

        /** Reach (the PC dialog's): one way to contact them, Email, Discord, WhatsApp or Instagram (the email found shows
         *  under Email), the picked one's value, Save / Clear, and Send message (that kind's channel when it was tapped). */
        private void drawReach() {
            LinearLayout c = card(I_MAIL, "Reach", null, null);
            LinearLayout kinds = Ui.row(a);
            for (final String k : REACH) {
                boolean on = k.equals(kind);
                android.widget.FrameLayout b = new android.widget.FrameLayout(a);
                b.setBackground(Ui.press(on ? tint(brandColor(k)) : Ui.G100, on ? Ui.G700 : 0, 10));
                View m = brand(a, k, 18, on ? brandColor(k) : Ui.G600, !on);
                if (!on) m.setAlpha(0.6f);
                b.addView(m, new android.widget.FrameLayout.LayoutParams(Ui.dp(18), Ui.dp(18), Gravity.CENTER));
                b.setContentDescription(reachLabel(k));
                b.setOnClickListener(v -> {
                    if (k.equals(kind)) return;
                    if (field != null) drafts.put(kind, field.getText().toString());
                    kind = k;
                    reachPicked = true;
                    draw();
                });
                kinds.addView(b, Ui.margins(new LinearLayout.LayoutParams(Ui.dp(44), Ui.dp(40)), 0, 0, 6, 0));
            }
            c.addView(kinds, Ui.margins(Ui.fill(), 0, 0, 0, 8));
            field = Ui.input(a, "email".equals(kind) ? "name@studio.com" : "discord".equals(kind) ? "Discord user ID (17-20 digits)" : "whatsapp".equals(kind) ? "+55 21 97570-9440" : "@handle", false);
            field.setInputType("email".equals(kind) ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS : "whatsapp".equals(kind) ? InputType.TYPE_CLASS_PHONE : "discord".equals(kind) ? InputType.TYPE_CLASS_NUMBER : InputType.TYPE_CLASS_TEXT);
            field.setTypeface(Ui.sans);
            String dv = drafts.get(kind);
            field.setText(dv == null ? "" : dv);
            c.addView(field, Ui.fill());
            // a failed try's why, over Send message (as the PC)
            if (d.optBoolean("sentFailed")) c.addView(Collector.pad(Ui.text(a, d.optString("contacted"), 12.5f, Ui.RED), 8), Ui.fill());
            LinearLayout btns = Ui.row(a);
            btns.addView(Ui.rowButton(a, "Save", false, v -> save(field.getText().toString().trim())), Ui.wrap());
            final String saved = d.optString("reach");
            if (!saved.isEmpty()) btns.addView(Ui.rowButton(a, "Clear", false, v -> save("")), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
            btns.addView(new View(a), Ui.spacer());
            // Send message, the same whichever kind is picked: the composer with that channel picked in To
            btns.addView(Ui.rowButton(a, "Send message", true, v -> a.push(new Compose(a, id, d.optString("name"), reachPicked ? kind : "", reachPicked && field != null ? field.getText().toString() : ""))), Ui.wrap());
            c.addView(btns, Ui.margins(Ui.fill(), 0, 8, 0, 0));
            // Written to by hand outside Hub (TikTok's DMs, Discord…): Mark as sent (nothing is sent); a mark: Unmark sent
            boolean canMark = d.optBoolean("canMark"), marked = d.optBoolean("marked");
            if (canMark || marked) {
                LinearLayout mk = Ui.row(a);
                mk.setGravity(Gravity.CENTER_VERTICAL);
                if (marked) {
                    TextView note = Ui.text(a, d.optString("contacted"), 12.5f, Ui.G700);
                    mk.addView(note, Ui.weight());
                    mk.addView(Ui.rowButton(a, "Unmark sent", false, v -> unmark()), Ui.margins(Ui.wrap(), 8, 0, 0, 0));
                } else {
                    mk.addView(new View(a), Ui.spacer());
                    TextView b = Ui.rowButton(a, "Mark as sent", false, v -> markSent());
                    b.setBackground(Ui.press(0, Ui.LINE, 18));
                    mk.addView(b, Ui.wrap());
                }
                c.addView(mk, Ui.margins(Ui.fill(), 0, 8, 0, 0));
            }
        }

        /** Mark as sent (the PC's dialog): they were written to by hand outside Hub, so they go to Sent; nothing is sent.
         *  The channel (the Reach kind tapped here, else the engine's pick: the Reach's, else TikTok) with who it'll say
         *  it went to, the Persons place they join (Neobux first; or none), then Cancel / Mark as sent. */
        private String markVia = "tiktok", markPlace = "";

        private void markSent() {
            if (d == null || busy) return;
            JSONArray chans = d.optJSONArray("markChannels");
            if (chans == null || chans.length() == 0) return;
            String tapped = "email".equals(kind) ? "gmail" : kind;
            markVia = reachPicked ? tapped : d.optString("markVia", "tiktok");
            markPlace = d.optString("markPlace", "");
            android.app.Dialog dlg = new android.app.Dialog(a);
            dlg.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
            LinearLayout box = Ui.col(a);
            box.setBackground(Ui.round(Ui.CARD, Ui.LINE, 18));
            box.setPadding(Ui.dp(6), Ui.dp(6), Ui.dp(6), Ui.dp(10));
            final Runnable[] fill = new Runnable[1];
            fill[0] = () -> {
                box.removeAllViews();
                TextView t = Ds.caps(a, "Mark as sent", false);
                t.setPadding(Ui.dp(12), Ui.dp(8), Ui.dp(12), Ui.dp(2));
                box.addView(t, Ui.fill());
                TextView why = Ui.text(a, "You wrote to " + d.optString("name", title) + " outside Hub. Nothing is sent: they move to Sent.", 13.5f, Ui.G700);
                why.setPadding(Ui.dp(12), Ui.dp(4), Ui.dp(12), Ui.dp(8));
                box.addView(why, Ui.fill());
                for (int i = 0; i < chans.length(); i++) {
                    JSONObject ch = chans.optJSONObject(i);
                    if (ch == null) continue;
                    final String via = ch.optString("via");
                    String to = ch.optString("to");
                    boolean on = via.equals(markVia);
                    LinearLayout r = Compose.sheetRow(a, brand(a, via, 16, brandColor(via)), ch.optString("label"), "", to.isEmpty() ? "None known: marked all the same" : "To " + to, Ui.G600, on, false);
                    r.setOnClickListener(v -> { markVia = via; fill[0].run(); });
                    box.addView(r, Ui.fill());
                }
                String pl = markPlace.isEmpty() ? "Don't add to Persons" : placeLabel(markPlace);
                LinearLayout pr = Compose.sheetRow(a, Ui.icon(a, Ui.I_USERS, 15, Ui.G900), "Add to Persons › " + pl, "", "Where they go in Persons (made or joined, as Approve does)", Ui.G600, false, false);
                pr.setOnClickListener(v -> pickMarkPlace(fill[0]));
                box.addView(pr, Ui.margins(Ui.fill(), 0, 6, 0, 0));
                LinearLayout foot = Ui.row(a);
                foot.setGravity(Gravity.CENTER_VERTICAL);
                foot.setPadding(Ui.dp(8), Ui.dp(10), Ui.dp(8), 0);
                foot.addView(new View(a), Ui.spacer());
                TextView cancel = Ui.rowButton(a, "Cancel", false, v -> dlg.dismiss());
                cancel.setBackground(Ui.press(0, Ui.LINE, 18));
                foot.addView(cancel, Ui.wrap());
                foot.addView(Ui.rowButton(a, "Mark as sent", true, v -> {
                    dlg.dismiss();
                    mark();
                }), Ui.margins(Ui.wrap(), 8, 0, 0, 0));
                box.addView(foot, Ui.fill());
            };
            fill[0].run();
            ScrollView sv = new ScrollView(a);
            sv.addView(box);
            dlg.setContentView(sv);
            android.view.Window w = dlg.getWindow();
            if (w != null) {
                w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT));
                w.setLayout(a.getResources().getDisplayMetrics().widthPixels - Ui.dp(32), android.view.ViewGroup.LayoutParams.WRAP_CONTENT);
                w.setDimAmount(0.6f);
            }
            dlg.setCanceledOnTouchOutside(true);
            dlg.show();
        }

        /** A Persons place's name ("" when Persons doesn't have it). */
        private String placeLabel(String value) {
            JSONArray ps = d == null ? null : d.optJSONArray("markPlaces");
            for (int i = 0; ps != null && i < ps.length(); i++) {
                JSONObject p = ps.optJSONObject(i);
                if (p != null && value.equals(p.optString("value"))) return p.optString("label");
            }
            return "";
        }

        private void pickMarkPlace(Runnable then) {
            JSONArray ps = d.optJSONArray("markPlaces");
            java.util.List<View> rows = new java.util.ArrayList<>();
            java.util.List<Runnable> picks = new java.util.ArrayList<>();
            for (int i = 0; ps != null && i <= ps.length(); i++) {
                JSONObject p = i < ps.length() ? ps.optJSONObject(i) : null;
                if (i < ps.length() && p == null) continue;
                final String v = p == null ? "" : p.optString("value");
                boolean store = p != null && "stores".equals(p.optString("section"));
                rows.add(Compose.sheetRow(a, Ui.icon(a, p == null ? Ui.I_X : store ? Ui.I_TAG : Ui.I_USERS, 15, Ui.G900), p == null ? "Don't add to Persons" : p.optString("label"), "", "", Ui.G600, v.equals(markPlace), false));
                picks.add(() -> { markPlace = v; then.run(); });
            }
            Compose.sheet(a, "Add them to", rows, picks);
        }

        private void mark() {
            if (busy) return;
            busy = true;
            final String via = markVia, place = markPlace;
            String label = via;
            JSONArray chans = d.optJSONArray("markChannels");
            for (int i = 0; chans != null && i < chans.length(); i++) if (via.equals(chans.optJSONObject(i).optString("via"))) label = chans.optJSONObject(i).optString("label");
            final String said = "Marked as sent (" + label + ")" + (place.isEmpty() ? "." : ". They're in Persons › " + placeLabel(place) + ".");
            a.post("sent", () -> {
                busy = false;
                Ui.toast(a, said);
                a.marked(id, queue, this);
            }, "id", id, "via", via, "place", place);
            Ui.main.postDelayed(() -> busy = false, 4000);
        }

        private void unmark() {
            if (busy) return;
            busy = true;
            a.post("sent", () -> { busy = false; load(false); }, "id", id, "undo", true);
            Ui.main.postDelayed(() -> busy = false, 4000);
        }

        /** Links from the profile (and typed ones): the brand's mark, the title and the address; a tap opens it, a long
         *  press copies it. */
        private void drawLinks() {
            JSONArray ls = d.optJSONArray("links");
            LinearLayout c = card(Ui.I_LINK, "Links", "Edit", v -> edit());
            if (ls == null || ls.length() == 0) {
                c.addView(Ui.text(a, "No links on the profile.", 13.5f, Ui.G600), Ui.fill());
                return;
            }
            for (int i = 0; i < ls.length(); i++) {
                JSONObject l = ls.optJSONObject(i);
                if (l == null) continue;
                final String u = l.optString("url");
                LinearLayout r = Ui.row(a);
                r.setGravity(Gravity.CENTER_VERTICAL);
                r.setMinimumHeight(Ui.dp(44));
                r.setBackground(Ui.press(0, 0, 10));
                String b = l.optString("brand");
                int col = l.optString("color").startsWith("#") ? parse(l.optString("color")) : brandColor(b);
                android.widget.FrameLayout mk = new android.widget.FrameLayout(a);
                mk.setBackground(Ui.round(tint(col), 0, 8));
                mk.addView(brand(a, b, 15, col), new android.widget.FrameLayout.LayoutParams(Ui.dp(15), Ui.dp(15), Gravity.CENTER));
                r.addView(mk, new LinearLayout.LayoutParams(Ui.dp(30), Ui.dp(30)));
                LinearLayout tx = Ui.col(a);
                tx.setPadding(Ui.dp(10), 0, Ui.dp(6), 0);
                tx.addView(Ui.subtitle(Ui.text(a, l.optString("title").isEmpty() ? u : l.optString("title"), 14, Ui.FG)), Ui.fill());
                tx.addView(Ui.subtitle(Ui.text(a, u.replaceFirst("^https?://(www\\.)?", "").replaceFirst("/$", ""), 12, Ui.G600)), Ui.fill());
                r.addView(tx, Ui.weight());
                r.addView(Ui.icon(a, Ui.I_EXTERNAL, 14, Ui.G600), new LinearLayout.LayoutParams(Ui.dp(28), Ui.dp(28)));
                r.setOnClickListener(v -> { if (!u.isEmpty()) Ui.openUrl(a, u); });
                r.setOnLongClickListener(v -> { Ui.copy(a, u); return true; });
                c.addView(r, Ui.fill());
            }
        }

        private static int parse(String hex) {
            try { return android.graphics.Color.parseColor(hex); } catch (Exception e) { return Ui.G600; }
        }

        /** A private note (never exported): saved with its button. */
        private void drawNote() {
            LinearLayout c = card(I_PENCIL, "Note", null, null);
            noteField = Ui.input(a, "A quick note about them (only you see it)", true);
            noteField.setMinLines(2);
            noteField.setGravity(Gravity.TOP | Gravity.START);
            noteField.setText(typedNote != null ? typedNote : d.optString("note"));
            final EditText nf = noteField;
            nf.addTextChangedListener(new android.text.TextWatcher() {
                @Override public void beforeTextChanged(CharSequence t, int x, int y, int z) { }
                @Override public void onTextChanged(CharSequence t, int x, int y, int z) { }
                @Override public void afterTextChanged(android.text.Editable t) { if (noteField == nf) { typedNote = t.toString(); Swap.dirty(); } }
            });
            c.addView(noteField, Ui.fill());
            LinearLayout btns = Ui.row(a);
            btns.setGravity(Gravity.END);
            btns.addView(Ui.rowButton(a, "Save note", false, v -> {
                if (h == null || noteField == null) return;
                JSONObject b = new JSONObject();
                try { b.put("id", id).put("note", noteField.getText().toString().trim()); } catch (Exception ignored) { }
                Ui.bg(a, () -> h.call("POST", "/v1/collector/note", b), r -> Ui.toast(a, "Note saved"));
            }), Ui.wrap());
            c.addView(btns, Ui.margins(Ui.fill(), 0, 6, 0, 0));
        }

        private void save(String value) {
            if (h == null) return;
            if (value.isEmpty() && d.optString("reach").isEmpty()) return;
            JSONObject b = new JSONObject();
            try { b.put("id", id).put("kind", kind).put("value", value); } catch (Exception ignored) { }
            Ui.bg(a, () -> h.call("POST", "/v1/collector/reach", b), r -> {
                Ui.toast(a, value.isEmpty() ? "Reach cleared" : "Reach saved: " + reachLabel(kind));
                take(r, true);
            });
        }

        private static void changed(JSONObject b, String k, EditText f, String was) throws org.json.JSONException {
            String now = f.getText().toString();
            if (!now.equals(was)) b.put(k, now);
        }

        /** Edit: name, handle, bio and links typed by hand (a link a line: Title https://…). */
        private void edit() {
            JSONObject e = d == null ? null : d.optJSONObject("edit");
            if (e == null || h == null) return;
            LinearLayout box = Ui.col(a);
            box.setPadding(Ui.dp(20), Ui.dp(8), Ui.dp(20), Ui.dp(8));
            final EditText name = field(box, "Name", e.optString("name"), false);
            final EditText handle = field(box, "Handle", e.optString("handle"), false);
            final EditText bio = field(box, "Bio", e.optString("bio"), true);
            final EditText links = field(box, "Links (one a line: Title https://…)", e.optString("links"), true);
            ScrollView sv = new ScrollView(a);
            sv.addView(box);
            Ui.dialog(a).setTitle("Edit " + d.optString("name")).setView(sv)
                    .setPositiveButton("Save", (x, w) -> {
                        JSONObject b = new JSONObject();
                        // only what was changed: a field an update renewed meanwhile isn't taken for a typed one
                        try {
                            b.put("id", id);
                            changed(b, "name", name, e.optString("name"));
                            changed(b, "handle", handle, e.optString("handle"));
                            changed(b, "description", bio, e.optString("bio"));
                            changed(b, "links", links, e.optString("links"));
                        } catch (Exception ignored) { }
                        Ui.bg(a, () -> h.call("POST", "/v1/collector/edit", b), r -> { Ui.toast(a, "Saved"); take(r, false); });
                    })
                    .setNegativeButton("Cancel", null)
                    .setNeutralButton("Partnership…", (x, w) -> {
                        JSONObject p = d == null ? null : d.optJSONObject("partnership");
                        if (p != null) editPartnership(p);
                    }).show();
        }

        private EditText field(LinearLayout box, String label, String value, boolean multi) {
            TextView l = Ui.text(a, label, 13, Ui.G700);
            l.setPadding(Ui.dp(2), Ui.dp(10), 0, Ui.dp(4));
            box.addView(l, Ui.fill());
            EditText e = Ui.input(a, label, multi);
            e.setText(value);
            if (multi) { e.setMinLines(3); e.setGravity(Gravity.TOP | Gravity.START); }
            box.addView(e, Ui.fill());
            return e;
        }
    }
}
