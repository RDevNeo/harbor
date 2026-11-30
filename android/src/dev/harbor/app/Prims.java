package dev.harbor.app;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Paint;
import android.graphics.drawable.BitmapDrawable;
import android.net.Uri;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Screens from the PC (PROTOCOL.md "Screens from the PC", ts logic/phoneui.ts): sections of card
 *  rows whose words, glyphs, order and taps the PC decides, drawn with the app's own cards so
 *  they look like the rest of it. A tap opens a checklist, a pick list, runs an act on the PC
 *  (after a confirmation when it asks for one), opens an address, or one of the app's own
 *  screens; the PC's answer is the screen again. A new or reworded setting is then a PC
 *  release, not a new APK. The app says what it can draw (`prims`); the PC leaves the rest out. */
final class Prims {
    private Prims() {}

    /** What this app draws, sent as `prims` (phoneui.ts PRIMS: a test keeps them equal). Its
     *  own screens go with them as "native:<name>". Since Settings › Connections came as cards:
     *  `login` and `head` rows with their buttons, a `qr` to scan, `info` and `form` taps, a row's
     *  `brand` logo, and a screen's `poll`. */
    static final String[] KNOWN = { "section", "row", "multi", "pick", "do", "url", "native", "login", "head", "qr", "info", "form" };

    /** The app's own screens a row may open (`native`); `done` asks the PC for the screen again. */
    interface Native { void open(String screen, Runnable done); }

    static JSONArray prims(String[] natives) {
        JSONArray a = new JSONArray();
        for (String k : KNOWN) a.put(k);
        for (String n : natives) a.put("native:" + n);
        return a;
    }

    /** A section's title over its card (Settings' look). */
    static TextView section(Context c, LinearLayout col, String title) {
        TextView t = Ui.bold(c, title, 14, Ui.G700);
        t.setPadding(Ui.dp(18), Ui.dp(10), Ui.dp(18), Ui.dp(8));
        col.addView(t, Ui.fill());
        return t;
    }

    /** A card of rows under it, with the gap before the next section. */
    static LinearLayout card(Context c, LinearLayout col) {
        LinearLayout k = Ui.card(c);
        col.addView(k, Ui.margins(Ui.fill(), 0, 0, 0, 14));
        return k;
    }

    /** A trailing tag on a row ("Owner"). */
    static TextView tag(Context c, String s) {
        TextView t = Ui.text(c, s, 13, Ui.G700);
        t.setPadding(Ui.dp(10), Ui.dp(3), Ui.dp(10), Ui.dp(3));
        t.setBackground(Ui.round(Ui.G100, 0, 12));
        t.setLayoutParams(Ui.margins(Ui.wrap(), 8, 0, 0, 0));
        return t;
    }

    static int tone(String t) {
        switch (t == null ? "" : t) {
            case "muted": return Ui.G700;
            case "red": return Ui.RED;
            case "amber": return Ui.AMBER;
            case "blue": return Ui.BLUE;
            default: return Ui.FG;
        }
    }

    /** The PC's glyph, when this app's copy of the icon font has it (a newer PC may use a newer one). */
    static String glyph(String g) {
        if (g == null || g.isEmpty() || Ui.icons == null) return null;
        Paint p = new Paint();
        p.setTypeface(Ui.icons);
        return p.hasGlyph(g) ? g : null;
    }

    /** One screen (`name`, "settings"), drawn into `box`. */
    static final class Screen {
        private final Base a;
        private final Hub hub;
        private final String name;
        private final LinearLayout box;
        private final String[] natives;
        private final Native nat;

        /** Which drawing a `poll` belongs to: a newer one (or none) ends it. */
        private int drawn;

        Screen(Base a, Hub hub, String name, LinearLayout box, String[] natives, Native nat) {
            this.a = a; this.hub = hub; this.name = name; this.box = box; this.natives = natives; this.nat = nat;
        }

        /** Asks the PC; `older` runs instead when the PC has no screens (or doesn't answer). */
        void load(Runnable older) {
            Ui.pool.execute(() -> {
                try {
                    JSONObject s = hub.call("POST", "/v1/ui/" + name, new JSONObject().put("prims", prims(natives)), 8000);
                    Ui.main.post(() -> { if (!a.isFinishing()) draw(s); });
                } catch (Exception e) {
                    Ui.main.post(() -> { if (!a.isFinishing() && older != null) older.run(); });
                }
            });
        }

        void reload() { load(null); }

        void draw(JSONObject s) {
            box.removeAllViews();
            JSONArray secs = s.optJSONArray("sections");
            for (int i = 0; secs != null && i < secs.length(); i++) {
                JSONObject sec = secs.optJSONObject(i);
                JSONArray rows = sec == null ? null : sec.optJSONArray("rows");
                if (rows == null || rows.length() == 0) continue;
                // (a section with no title: another card under the one before, as Connections' kinds)
                if (!sec.optString("title").isEmpty()) section(a, box, sec.optString("title"));
                LinearLayout card = card(a, box);
                boolean head = false;
                for (int j = 0; j < rows.length(); j++) {
                    JSONObject r = rows.optJSONObject(j);
                    if (r == null) continue;
                    if (card.getChildCount() > 0 && !head) card.addView(Ui.gap(a));
                    String kind = r.optString("kind", "row");
                    head = kind.equals("head");
                    card.addView(head ? head(r) : kind.equals("login") ? login(r) : kind.equals("qr") ? qr(r) : row(r), Ui.fill());
                }
            }
            String say = s.optString("say");
            if (!say.isEmpty()) Ui.toast(a, say);
            // something under way (a code to scan): asked again while this screen is in front
            int poll = s.optInt("poll", 0);
            int mine = ++drawn;
            if (poll > 0) Ui.main.postDelayed(() -> again(mine, Math.max(poll, 1000)), Math.max(poll, 1000));
        }

        private void again(int mine, int ms) {
            if (mine != drawn || a.isFinishing() || !box.isAttachedToWindow()) return;
            if (!a.front) { Ui.main.postDelayed(() -> again(mine, ms), ms); return; }
            reload();
        }

        /** The row's lead: the brand's logo, else the PC's glyph. */
        private Object lead(JSONObject r) {
            String brand = r.optString("brand");
            if (!brand.isEmpty() && BrandMark.has(brand)) return BrandMark.view(a, brand, 24, 0);
            return glyph(r.optString("glyph"));
        }

        /** A button of a login, head or qr row: plain, or red (destructive); framed when `framed`. */
        private TextView button(JSONObject b, boolean framed) {
            JSONObject tap = b.optJSONObject("tap");
            TextView t = Ui.rowButton(a, b.optString("label"), false, tap == null ? null : x -> tap(tap));
            if ("red".equals(b.optString("tone"))) Ui.danger(t);
            if (framed) {
                t.setBackground(Ui.press(0, Ui.LINE, 18));
                t.setPadding(Ui.dp(14), Ui.dp(6), Ui.dp(14), Ui.dp(6));
            }
            return t;
        }

        private static LinearLayout.LayoutParams end() {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.leftMargin = Ui.dp(6);
            lp.gravity = Gravity.CENTER_VERTICAL;
            return lp;
        }

        /** One login (Settings › Connections): the brand's logo, the login whole (it wraps, never "…"), its status
         *  under it in its tone, the buttons "below" under those, the "end" ones on the right. */
        private LinearLayout login(JSONObject r) {
            LinearLayout v = Ui.row(a);
            v.setMinimumHeight(Ui.dp(64));
            v.setPadding(Ui.dp(18), Ui.dp(12), Ui.dp(10), Ui.dp(12));
            Object lead = lead(r);
            if (lead instanceof View) v.addView((View) lead, Ui.margins(new LinearLayout.LayoutParams(Ui.dp(24), Ui.dp(24)), 0, 0, 14, 0));
            else if (lead instanceof String) v.addView(Ui.icon(a, (String) lead, 22, Ui.FG), Ui.margins(new LinearLayout.LayoutParams(Ui.dp(26), Ui.dp(26)), 0, 0, 14, 0));
            LinearLayout t = Ui.col(a);
            TextView title = Ui.text(a, r.optString("title"), 17, Ui.FG);
            title.setMaxLines(4);
            t.addView(title);
            String sub = r.optString("sub");
            if (!sub.isEmpty()) {
                String tn = r.optString("tone");
                TextView st = Ui.text(a, sub, 14, tn.isEmpty() ? Ui.G700 : tone(tn));
                st.setMaxLines(Math.max(1, r.optInt("lines", 2)));
                t.addView(st, Ui.margins(Ui.wrap(), 0, 2, 0, 0));
            }
            JSONArray bs = r.optJSONArray("buttons");
            LinearLayout below = Ui.row(a);
            for (int i = 0; bs != null && i < bs.length(); i++) {
                JSONObject b = bs.optJSONObject(i);
                if (b == null || !"below".equals(b.optString("at"))) continue;
                below.addView(button(b, true), Ui.margins(Ui.wrap(), 0, 0, 8, 0));
            }
            if (below.getChildCount() > 0) t.addView(below, Ui.margins(Ui.wrap(), 0, 10, 0, 2));
            v.addView(t, Ui.weight());
            for (int i = 0; bs != null && i < bs.length(); i++) {
                JSONObject b = bs.optJSONObject(i);
                if (b != null && !"below".equals(b.optString("at"))) v.addView(button(b, false), end());
            }
            return v;
        }

        /** A group's head inside its card ("DISCORD"), its button on the right (Add). */
        private LinearLayout head(JSONObject r) {
            LinearLayout v = Ui.row(a);
            v.setPadding(Ui.dp(18), Ui.dp(12), Ui.dp(12), Ui.dp(4));
            TextView t = Ui.text(a, r.optString("title"), Ds.T_CAPS, Ui.G600);
            t.setTypeface(Ui.semi);
            t.setLetterSpacing(0.06f);
            t.setAllCaps(true);
            v.addView(t);
            v.addView(new View(a), Ui.spacer());
            JSONArray bs = r.optJSONArray("buttons");
            for (int i = 0; bs != null && i < bs.length(); i++) {
                JSONObject b = bs.optJSONObject(i);
                if (b != null) v.addView(button(b, true), end());
            }
            return v;
        }

        /** A code to scan, its caption and its buttons, centred. */
        private LinearLayout qr(JSONObject r) {
            LinearLayout v = Ui.col(a);
            v.setGravity(Gravity.CENTER_HORIZONTAL);
            v.setPadding(Ui.dp(18), Ui.dp(14), Ui.dp(18), Ui.dp(14));
            JSONObject q = r.optJSONObject("qr");
            JSONArray rows = q == null ? null : q.optJSONArray("rows");
            if (rows != null && rows.length() > 0) {
                String[] rs = new String[rows.length()];
                for (int i = 0; i < rs.length; i++) rs[i] = rows.optString(i, "");
                int scale = QrPixels.scale(rs, Ui.dp(240));
                int side = QrPixels.modules(rs) * scale;
                BitmapDrawable d = new BitmapDrawable(a.getResources(), Bitmap.createBitmap(QrPixels.pixels(rs, scale), side, side, Bitmap.Config.ARGB_8888));
                d.setFilterBitmap(false);
                ImageView iv = new ImageView(a);
                iv.setImageDrawable(d);
                v.addView(iv, new LinearLayout.LayoutParams(side, side));
            }
            String sub = r.optString("sub");
            if (!sub.isEmpty()) {
                TextView cap = Ui.text(a, sub, 13, Ui.G700);
                cap.setGravity(Gravity.CENTER);
                v.addView(cap, Ui.margins(Ui.fill(), 0, 12, 0, 0));
            }
            JSONArray bs = r.optJSONArray("buttons");
            LinearLayout row = Ui.row(a);
            for (int i = 0; bs != null && i < bs.length(); i++) {
                JSONObject b = bs.optJSONObject(i);
                if (b != null) row.addView(button(b, true), Ui.margins(Ui.wrap(), 4, 0, 4, 0));
            }
            if (row.getChildCount() > 0) v.addView(row, Ui.margins(Ui.wrap(), 0, 12, 0, 0));
            return v;
        }

        private LinearLayout row(JSONObject r) {
            JSONObject tap = r.optJSONObject("tap");
            LinearLayout v = Ui.cardRow(a, lead(r), r.optString("title"), r.optString("sub"), tone(r.optString("tone")),
                    tap == null ? null : x -> tap(tap));
            int lines = r.optInt("lines", 1);
            if (lines > 1) Ui.wrapSub(v, lines);
            if (!r.optString("tag").isEmpty()) v.addView(tag(a, r.optString("tag")));
            if (r.optBoolean("chevron")) v.addView(Ui.chevron(a));
            return v;
        }

        private void tap(JSONObject t) {
            String act = t.optString("act");
            switch (t.optString("kind")) {
                case "multi": {
                    JSONArray items = t.optJSONArray("items");
                    int n = items == null ? 0 : items.length();
                    String[] keys = new String[n], labels = new String[n];
                    boolean[] on = new boolean[n];
                    for (int i = 0; i < n; i++) {
                        JSONObject it = items.optJSONObject(i);
                        keys[i] = it == null ? "" : it.optString("key");
                        labels[i] = it == null ? "" : it.optString("label");
                        on[i] = it != null && it.optBoolean("on");
                    }
                    Ui.dialog(a).setTitle(t.optString("title"))
                            .setMultiChoiceItems(labels, on, (d, i, x) -> on[i] = x)
                            .setNegativeButton("Cancel", null)
                            .setPositiveButton("OK", (d, w) -> {
                                JSONObject vals = new JSONObject();
                                try { for (int i = 0; i < n; i++) vals.put(keys[i], on[i]); } catch (Exception ignored) { }
                                post(act, "values", vals);
                            }).show();
                    break;
                }
                case "pick": {
                    JSONArray os = t.optJSONArray("options");
                    List<Sheet.Option> o = new ArrayList<>();
                    for (int i = 0; os != null && i < os.length(); i++) {
                        JSONObject it = os.optJSONObject(i);
                        if (it != null) o.add(new Sheet.Option(it.optString("id"), it.optString("label"), it.optString("sub"), it.optBoolean("enabled", true)));
                    }
                    Sheet.pick(a, t.optString("title"), t.optString("note"), o, t.optString("selected"), id -> post(act, "value", id));
                    break;
                }
                case "do": {
                    JSONObject c = t.optJSONObject("confirm");
                    Object value = t.opt("value");
                    if (c == null) { post(act, "value", value); break; }
                    Ui.dialog(a).setTitle(c.optString("title")).setMessage(c.optString("text"))
                            .setNegativeButton("Cancel", null)
                            .setPositiveButton(c.optString("ok", "OK"), (d, w) -> post(act, "value", value)).show();
                    break;
                }
                case "url": {
                    String url = t.optString("url");
                    try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception e) { Ui.copy(a, url); }
                    break;
                }
                case "native":
                    if (nat != null) nat.open(t.optString("screen"), this::reload);
                    break;
                case "info":
                    Ui.dialog(a).setTitle(t.optString("title")).setMessage(t.optString("text")).setPositiveButton("OK", null).show();
                    break;
                case "form": {
                    EditText e = Ui.input(a, t.optString("hint"), false);
                    if (t.optBoolean("secret")) e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
                    LinearLayout f = Ui.col(a);
                    f.addView(e, Ui.margins(Ui.fill(), 20, 8, 20, 0));
                    Ui.dialog(a).setTitle(t.optString("title")).setMessage(t.optString("text")).setView(f)
                            .setNegativeButton("Cancel", null)
                            .setPositiveButton(t.optString("ok", "OK"), (d, w) -> post(act, "value", e.getText().toString())).show();
                    break;
                }
                default:
                    break;
            }
        }

        /** Runs `act` on the PC; its answer is the screen again (a toast with its `say`). */
        private void post(String act, String key, Object value) {
            Ui.pool.execute(() -> {
                try {
                    JSONObject b = new JSONObject().put("prims", prims(natives)).put("act", act);
                    if (value != null) b.put(key, value);
                    JSONObject s = hub.call("POST", "/v1/ui/" + name + "/do", b);
                    Ui.main.post(() -> { if (!a.isFinishing()) draw(s); });
                } catch (Exception e) {
                    Ui.main.post(() -> { if (!a.isFinishing()) Ui.toast(a, Hub.why(e)); });
                }
            });
        }
    }
}
