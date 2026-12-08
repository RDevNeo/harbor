package dev.harbor.app;

import android.app.Activity;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/** A person's details, a drawer sliding over their chat from the right (Person Hub's PersonPanel on the phone): the
 *  big avatar and name (a tap renames), their SpokPay stores (a tap opens the site), their partnership (a reminder of the deal,
 *  set in a bottom sheet), socials with the latest uploads, notes, and Delete.
 *  Settle / Unsettle is in the person's long-press menu (PersonsHome.menu). GET/PATCH/DELETE
 *  /v1/persons/person/{id}. */
final class PersonsPanel {
    final PersonsState p;
    final Activity a;
    final String pid, section;
    final LinearLayout view;
    private final LinearLayout body;
    private JSONObject data;
    private EditText notes;
    private String savedNotes;
    private boolean closed;
    /** The SpokPay store cards: filled again on their own when SpokPay's answer comes (notes being typed stay). */
    private LinearLayout stores;
    private boolean allStores;
    private int storesAsk;
    /** More stores than this fold under "Show all N". */
    private static final int STORES_SHOWN = 4;

    PersonsPanel(PersonsState p, String pid, String section) {
        this.p = p;
        this.pid = pid;
        this.section = section;
        a = p.a;
        view = Ui.col(a);
        view.setBackgroundColor(Ui.BG);
        view.setClickable(true);
        // The chat's right-side drawer (PersonsState.side): the shared top bar, Link with… (the desktop's ⋯ › Link with…)
        // and Close on the right.
        Ds.TopBar bar = Ds.topBar(a, null, "Details");
        bar.action(Ui.I_LINK, "Link with…", v -> PersonsLink.pick(p, pid));
        bar.action(Ui.I_X, "Close", v -> p.closePanel());
        view.addView(bar.view, Ui.fill());
        ScrollView sv = new ScrollView(a);
        body = Ui.col(a);
        body.setPadding(Ui.dp(16), Ui.dp(4), Ui.dp(16), Ui.dp(32));
        sv.addView(body);
        view.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
        TextView loading = Ui.text(a, "Loading…", 14, Ui.G700);
        loading.setGravity(Gravity.CENTER);
        loading.setPadding(0, Ui.dp(40), 0, 0);
        body.addView(loading, Ui.fill());
        load();
    }

    private String path() { return "/v1/persons/person/" + PersonsUi.enc(pid); }

    private void load() {
        if (p.hub == null) return;
        Ui.pool.execute(() -> {
            JSONObject r = null;
            String err = null;
            try { r = p.hub.get(path()); } catch (Exception e) { err = Hub.why(e); }
            JSONObject fr = r;
            String fe = err;
            Ui.main.post(() -> {
                if (closed || a.isDestroyed()) return;
                if (fr == null) {
                    body.removeAllViews();
                    TextView t = Ui.text(a, fe, 14, Ui.RED);
                    t.setPadding(0, Ui.dp(32), 0, 0);
                    body.addView(t, Ui.fill());
                    body.addView(Ui.button(a, "Try again", false, v -> load()), Ui.margins(Ui.fill(), 0, 16, 0, 0));
                    return;
                }
                data = fr;
                render();
                loadStores();
            });
        });
    }

    /** The store cards as SpokPay, the store's site and Discord have them now; a late answer, or one after the page closed, is dropped. */
    private void loadStores() {
        JSONObject q = person();
        if (p.hub == null || PersonsHome.groupOf(q).isEmpty() && PersonsUi.arr(q, "spokpayStores").length() == 0 && PersonsUi.s(q, "discordServer").isEmpty()) return;
        int ask = ++storesAsk;
        Ui.pool.execute(() -> {
            JSONObject r = null;
            try { r = p.hub.get(path() + "/stores"); } catch (Exception e) { /* the cards already shown stay */ }
            JSONArray cards = r == null ? null : r.optJSONArray("storeCards");
            if (cards == null) return; // also a PC without this route
            Ui.main.post(() -> {
                if (closed || a.isDestroyed() || data == null || ask != storesAsk) return;
                PersonsUi.put(data, "storeCards", cards);
                drawStores();
            });
        });
    }

    /** Their SpokPay stores, one card each: a tap opens the store's site. Their Blox Survivors partnership and
     *  Discord server aren't stores (the desktop's splitCards): they hang under the first store's card as tabs (tab), in
     *  that order; with no store the first of them is the card and the other hangs under it. None: nothing. */
    private void drawStores() {
        if (stores == null) return;
        stores.removeAllViews();
        List<JSONObject> list = new ArrayList<>();
        JSONObject blox = null, discord = null;
        for (JSONObject s : PersonsHome.objs(PersonsUi.arr(data, "storeCards"))) {
            if ("blox".equals(PersonsUi.s(s, "kind"))) { if (blox == null) blox = s; }
            else if ("discord".equals(PersonsUi.s(s, "kind"))) { if (discord == null) discord = s; }
            else list.add(s);
        }
        List<JSONObject> tabs = new ArrayList<>();
        if (blox != null) tabs.add(blox);
        if (discord != null) tabs.add(discord);
        if (list.isEmpty() && tabs.isEmpty()) return;
        stores.addView(label(list.size() > 1 ? "Stores (" + list.size() + ")" : "Stores"));
        if (list.isEmpty()) {
            stores.addView(withTabs(tabs.get(0), tabs.subList(1, tabs.size())), Ui.margins(Ui.fill(), 0, 0, 0, 8));
            return;
        }
        boolean fold = !allStores && list.size() > STORES_SHOWN;
        List<JSONObject> shown = fold ? list.subList(0, STORES_SHOWN) : list;
        for (int i = 0; i < shown.size(); i++) {
            View v = i == 0 ? withTabs(shown.get(0), tabs) : store(shown.get(i));
            stores.addView(v, Ui.margins(Ui.fill(), 0, 0, 0, 8));
        }
        if (!fold) return;
        stores.addView(Ds.chip(a, "Show all " + list.size(), false, v -> { allStores = true; drawStores(); }), Ui.wrap());
    }

    /** A card with these tabs under it, one below the other (the desktop's StoreWithTabs). */
    private View withTabs(JSONObject s, List<JSONObject> tabs) {
        if (tabs.isEmpty()) return store(s);
        LinearLayout g = Ui.col(a);
        g.addView(store(s), Ui.fill());
        // a tab: narrower than the card (inset by its corner radius), its top on the bottom edge above it
        for (int i = 0; i < tabs.size(); i++)
            g.addView(tab(tabs.get(i), i == tabs.size() - 1), Ui.margins(new LinearLayout.LayoutParams(-1, Ui.dp(36)), 20, 0, 20, 0));
        return g;
    }

    /** Their Blox Survivors partnership or Discord server hung under the store's card like a drawer's tab (the desktop's
     *  StoreTab): the last one rounded below, no top edge of its own; its icon, its name, the link without https:// and
     *  the open icon. A tap opens it. */
    private View tab(JSONObject s, boolean last) {
        String name = PersonsUi.s(s, "name"), url = PersonsUi.s(s, "url"), kind = PersonsUi.s(s, "kind"), pic = PersonsUi.s(s, "icon");
        float r = last ? Ui.dp(12) : 0;
        android.graphics.drawable.GradientDrawable g = new android.graphics.drawable.GradientDrawable();
        g.setColor(Ui.G100);
        g.setStroke(Math.max(1, Ui.dp(1)), Ui.LINE);
        g.setCornerRadii(new float[] { 0, 0, 0, 0, r, r, r, r });
        android.graphics.drawable.LayerDrawable bg = new android.graphics.drawable.LayerDrawable(new android.graphics.drawable.Drawable[] { g });
        bg.setLayerInset(0, 0, -Ui.dp(2), 0, 0); // its top stroke falls outside: the card's edge is the seam
        android.graphics.drawable.GradientDrawable mask = new android.graphics.drawable.GradientDrawable();
        mask.setColor(0xffffffff);
        mask.setCornerRadii(new float[] { 0, 0, 0, 0, r, r, r, r });
        LinearLayout t = Ui.row(a);
        t.setGravity(Gravity.CENTER_VERTICAL);
        t.setPadding(Ui.dp(10), 0, Ui.dp(12), 0);
        t.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(Ui.dark ? 0x33ffffff : 0x1f000000), bg, mask));
        android.graphics.Bitmap icon = "blox".equals(kind) ? bloxIcon(a) : null;
        if ("discord".equals(kind)) {
            t.addView(discordLogo(pic, 22, 5), new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22)));
        } else if (icon != null) {
            ImageView iv = new ImageView(a);
            iv.setImageBitmap(icon);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            iv.setBackground(Ui.round(Ui.G200, 0, 5));
            iv.setClipToOutline(true);
            t.addView(iv, new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22)));
        } else {
            TextView ini = Ui.text(a, PersonsUi.s(s, "initials"), 9, Ui.G900);
            ini.setGravity(Gravity.CENTER);
            ini.setBackground(Ui.round(Ui.G200, 0, 5));
            t.addView(ini, new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22)));
        }
        TextView nt = Ui.text(a, name, 13, Ui.FG);
        nt.setSingleLine(true);
        nt.setEllipsize(TextUtils.TruncateAt.END);
        nt.setMaxWidth(Ui.dp(150)); // a long server name leaves room for the link
        t.addView(nt, Ui.margins(Ui.wrap(), 8, 0, 0, 0));
        TextView sub = Ui.text(a, PersonsUi.s(s, "sub"), 13, Ui.G600);
        sub.setSingleLine(true);
        sub.setEllipsize(TextUtils.TruncateAt.END);
        t.addView(sub, Ui.margins(new LinearLayout.LayoutParams(0, -2, 1), 8, 0, 8, 0));
        if (!url.isEmpty()) t.addView(copyLink(url, name, 13), Ui.margins(new LinearLayout.LayoutParams(Ui.dp(28), Ui.dp(28)), 0, 0, 2, 0));
        t.addView(Ui.icon(a, Ui.I_EXTERNAL, 13, Ui.G600), new LinearLayout.LayoutParams(Ui.dp(16), Ui.dp(16)));
        if (!url.isEmpty()) t.setOnClickListener(v -> Ui.openUrl(a, url));
        t.setContentDescription("Open " + name);
        return t;
    }

    /** The copy button beside a store card's or tab's open icon (the desktop's CopyLink): the same glyph size and colour,
     *  its own tap (the row's opens the link), a check for a moment once copied, and the usual "Copied". */
    private View copyLink(String url, String name, float size) {
        TextView b = Ui.icon(a, Ui.I_COPY, size, Ui.G600);
        b.setGravity(Gravity.CENTER);
        b.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(Ui.dark ? 0x33ffffff : 0x1f000000), null, Ui.round(0xffffffff, 0, 6)));
        b.setContentDescription("Copy the link to " + name);
        b.setOnClickListener(v -> {
            Ui.copy(a, url);
            b.setText(Ui.I_CHECK);
            b.postDelayed(() -> b.setText(Ui.I_COPY), 1500);
        });
        return b;
    }

    /** A Discord server's icon over Discord's logo, which shows until it's here (or when it has none); `size`, `radius` dp. */
    private View discordLogo(String icon, int size, int radius) {
        FrameLayout f = new FrameLayout(a);
        f.setBackground(Ui.round(Ui.G200, 0, radius));
        f.setClipToOutline(true);
        int m = Math.round(size * 0.62f);
        View mark = BrandMark.view(a, "discord", m, 0);
        f.addView(mark, new FrameLayout.LayoutParams(Ui.dp(m), Ui.dp(m), Gravity.CENTER));
        if (icon.isEmpty()) return f;
        ImageView iv = new ImageView(a);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        f.addView(iv, new FrameLayout.LayoutParams(-1, -1));
        Images.image(a, p.hub, icon, iv, Ui.dp(size), b -> mark.setVisibility(View.GONE), null);
        return f;
    }

    private static android.graphics.Bitmap bloxPx;
    private static boolean bloxRead;

    /** The Blox Survivors game's icon (assets/logos/blox-survivors.rgba, the desktop's: square RGBA); null if it can't be read. */
    static android.graphics.Bitmap bloxIcon(Activity c) {
        if (bloxRead) return bloxPx;
        bloxRead = true;
        try (java.io.InputStream in = Ui.asset(c, "logos/blox-survivors.rgba")) {
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
            byte[] d = o.toByteArray();
            int side = (int) Math.round(Math.sqrt(d.length / 4.0));
            if (side <= 0 || side * side * 4 != d.length) return null;
            int[] px = new int[side * side];
            for (int i = 0; i < px.length; i++) px[i] = (d[i * 4 + 3] & 0xff) << 24 | (d[i * 4] & 0xff) << 16 | (d[i * 4 + 1] & 0xff) << 8 | (d[i * 4 + 2] & 0xff);
            bloxPx = android.graphics.Bitmap.createBitmap(px, side, side, android.graphics.Bitmap.Config.ARGB_8888);
        } catch (Exception ignored) { }
        return bloxPx;
    }

    private View store(JSONObject s) {
        String name = PersonsUi.s(s, "name"), url = PersonsUi.s(s, "url"), state = PersonsUi.s(s, "state"), icon = PersonsUi.s(s, "icon");
        boolean discord = "discord".equals(PersonsUi.s(s, "kind"));
        FrameLayout logo = new FrameLayout(a);
        TextView ini = Ui.text(a, PersonsUi.s(s, "initials"), 13, Ui.G700);
        ini.setGravity(Gravity.CENTER);
        ini.setBackground(Ui.round(Ui.G200, 0, 8));
        logo.addView(ini, new FrameLayout.LayoutParams(-1, -1));
        android.graphics.Bitmap game = "blox".equals(PersonsUi.s(s, "kind")) ? bloxIcon(a) : null;
        if (discord) logo.addView(discordLogo(icon, 36, 8), new FrameLayout.LayoutParams(-1, -1));
        else if (game != null) {
            ImageView iv = new ImageView(a);
            iv.setImageBitmap(game);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            iv.setBackground(Ui.round(0, 0, 8));
            iv.setClipToOutline(true);
            logo.addView(iv, new FrameLayout.LayoutParams(-1, -1));
        } else if (!icon.isEmpty()) {
            ImageView iv = new ImageView(a);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            iv.setBackground(Ui.round(0, 0, 8));
            iv.setClipToOutline(true);
            logo.addView(iv, new FrameLayout.LayoutParams(-1, -1));
            Images.image(a, p.hub, icon, iv, Ui.dp(36), null);
        }
        logo.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(36), Ui.dp(36)));
        LinearLayout c = Ui.card(a);
        LinearLayout r = Ui.cardRow(a, logo, name, PersonsUi.s(s, "sub"), Ui.FG, url.isEmpty() ? null : v -> Ui.openUrl(a, url));
        r.setMinimumHeight(Ui.dp(56));
        r.setPadding(Ui.dp(14), Ui.dp(8), Ui.dp(14), Ui.dp(8));
        if (!state.isEmpty()) r.addView(Collector.badge(a, "frozen".equals(state) ? "Frozen" : "Closed", Ui.AMBER), Ui.margins(Ui.wrap(), 8, 0, 8, 0));
        if (!url.isEmpty()) r.addView(copyLink(url, name, 16), Ui.margins(new LinearLayout.LayoutParams(Ui.dp(32), Ui.dp(32)), 0, 0, 4, 0));
        r.addView(Ui.icon(a, Ui.I_EXTERNAL, 16, Ui.G600), new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22)));
        r.setContentDescription("Open " + name);
        c.addView(r, Ui.fill());
        return c;
    }

    /** A new state: the settle buttons and the name follow it (notes being typed stay). */
    void stateChanged() {
        if (data == null || p.person(pid) == null || (notes != null && notes.hasFocus())) return;
        render();
    }

    void close() {
        closed = true;
        saveNotes();
    }

    private JSONObject person() {
        JSONObject q = PersonsUi.obj(data, "person");
        return q != null ? q : new JSONObject();
    }

    private void render() {
        String keep = notes != null ? notes.getText().toString() : null;
        if (notes != null) notes.setOnFocusChangeListener(null);
        body.removeAllViews();
        JSONObject q = person(), st = p.person(pid);
        String name = PersonsUi.s(st, "name");
        if (name.isEmpty()) name = PersonsUi.s(q, "name");

        // The avatar and name.
        String big = PersonsUi.s(data, "avatarBig");
        if (big.isEmpty()) big = PersonsUi.s(st, "avatar");
        FrameLayout av = PersonsUi.avatar(a, p.hub, big, PersonsUi.s(st, "initials"), PersonsUi.color(PersonsUi.s(st, "color"), Ui.G500), 88, "");
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(Ui.dp(88), Ui.dp(88));
        ap.gravity = Gravity.CENTER_HORIZONTAL;
        ap.topMargin = Ui.dp(8);
        body.addView(av, ap);
        LinearLayout nr = Ui.row(a);
        nr.setGravity(Gravity.CENTER);
        nr.setPadding(Ui.dp(10), Ui.dp(6), Ui.dp(10), Ui.dp(6));
        nr.setBackground(Ui.press(0, 0, 14));
        TextView nt = Ui.heading(a, name, 24);
        nt.setGravity(Gravity.CENTER);
        nr.addView(nt, new LinearLayout.LayoutParams(-2, -2, 0));
        nr.addView(Ui.icon(a, Ui.I_PEN, 15, Ui.G600), Ui.margins(new LinearLayout.LayoutParams(Ui.dp(18), Ui.dp(18)), 8, 0, 0, 0));
        String fname = name;
        nr.setOnClickListener(v -> PersonsHome.rename(p, pid, fname));
        nr.setContentDescription("Rename " + name);
        LinearLayout.LayoutParams np = Ui.wrap();
        np.gravity = Gravity.CENTER_HORIZONTAL;
        np.topMargin = Ui.dp(6);
        body.addView(nr, np);
        List<String> handle = new ArrayList<>();
        if (!PersonsUi.s(q, "discordUsername").isEmpty()) handle.add("@" + PersonsUi.s(q, "discordUsername"));
        String dn = PersonsUi.s(q, "displayName");
        if (!dn.isEmpty() && !dn.equals(name)) handle.add(dn);
        if (!handle.isEmpty()) {
            TextView h = Ui.text(a, TextUtils.join(" · ", handle), 14, Ui.G700);
            h.setGravity(Gravity.CENTER);
            body.addView(h, Ui.fill());
        }

        // SpokPay › Clients or Leads, and the move to the other one
        String group = PersonsHome.groupOf(st != null ? st : q);
        if (!group.isEmpty()) {
            boolean client = "clients".equals(group);
            LinearLayout gr = Ui.row(a);
            gr.setGravity(Gravity.CENTER_VERTICAL);
            gr.setPadding(Ui.dp(6), Ui.dp(14), 0, 0);
            gr.addView(Ui.text(a, "SpokPay › " + (client ? "Clients" : "Leads"), 14, Ui.G700), Ui.weight());
            String gn = name;
            gr.addView(Ds.chip(a, client ? "Move to Leads" : "Move to Clients", false, v -> PersonsHome.setGroup(p, pid, gn, client ? "leads" : "clients")));
            body.addView(gr, Ui.fill());
        }

        stores = Ui.col(a);
        body.addView(stores, Ui.fill());
        drawStores();

        // Partnership: their deal, a reminder (nothing is computed from it); always there, Set or Edit
        drawPartnership(name);

        // Linked: people linked into this one (one chat over all their channels), only when there are some (the desktop's
        // LINKED); Link with… is always in the top bar (the desktop's ⋯), Unlink splits one back out
        List<JSONObject> linked = PersonsHome.objs(PersonsUi.arr(data, "linked"));
        if (!linked.isEmpty()) {
            LinearLayout lh = Ui.row(a);
            lh.addView(label("Linked (" + linked.size() + ")"), Ui.weight());
            TextView link = Ui.text(a, "+ Link with…", 14, Ui.FG);
            link.setPadding(Ui.dp(10), Ui.dp(6), Ui.dp(4), Ui.dp(6));
            link.setOnClickListener(v -> PersonsLink.pick(p, pid));
            lh.addView(link);
            body.addView(lh, Ui.fill());
            for (JSONObject l : linked) {
                LinearLayout r = Ui.row(a);
                r.setGravity(Gravity.CENTER_VERTICAL);
                r.setPadding(0, Ui.dp(4), 0, Ui.dp(4));
                LinearLayout t = Ui.col(a);
                t.addView(Ui.subtitle(Ui.bold(a, PersonsUi.s(l, "name"), 15, Ui.FG)));
                List<String> ids = new ArrayList<>();
                for (int i = 0; i < PersonsUi.arr(l, "ids").length(); i++) ids.add(PersonsUi.arr(l, "ids").optString(i));
                if (!ids.isEmpty()) t.addView(Ui.subtitle(Ui.text(a, TextUtils.join(" · ", ids), 12, Ui.G600)));
                r.addView(t, Ui.weight());
                String lid = PersonsUi.s(l, "id"), ln = PersonsUi.s(l, "name");
                r.addView(Ds.chip(a, "Unlink", false, v -> PersonsLink.unlink(p, pid, lid, ln, this::load)));
                body.addView(r, Ui.fill());
            }
        }

        // Socials.
        List<JSONObject> socials = PersonsHome.objs(PersonsUi.arr(data, "socials"));
        {
            // Socials (Person Hub's): always there, with Add; a long press on a profile removes it
            LinearLayout sh = Ui.row(a);
            sh.addView(label(socials.isEmpty() ? "Socials" : "Socials (" + socials.size() + ")"), Ui.weight());
            TextView add = Ui.text(a, "+ Add", 14, Ui.FG);
            add.setPadding(Ui.dp(10), Ui.dp(6), Ui.dp(4), Ui.dp(6));
            add.setOnClickListener(v -> addSocial());
            sh.addView(add);
            body.addView(sh, Ui.fill());
            if (socials.isEmpty()) body.addView(Ui.text(a, "No profiles yet: add a TikTok, Instagram or YouTube link.", 13, Ui.G700), Ui.margins(Ui.fill(), 0, 0, 0, 10));
            for (JSONObject so : socials) {
                View card = social(so);
                String u = PersonsUi.s(so, "url");
                card.setOnLongClickListener(v -> { removeSocial(u); return true; });
                body.addView(card, Ui.margins(Ui.fill(), 0, 0, 0, 10));
            }
        }

        // SpokPay, as the PC gives it.
        JSONObject sp = PersonsUi.obj(data, "spokpay");
        if (sp != null && sp.length() > 0) {
            body.addView(label("SpokPay"));
            LinearLayout c = Ui.card(a);
            c.setPadding(Ui.dp(16), Ui.dp(10), Ui.dp(16), Ui.dp(10));
            for (Iterator<String> it = sp.keys(); it.hasNext(); ) {
                String k = it.next();
                Object v = sp.opt(k);
                if (v == null || v == JSONObject.NULL || v instanceof JSONObject || v instanceof JSONArray) continue;
                c.addView(Ui.text(a, k + ": " + v, 14, Ui.G900), Ui.margins(Ui.fill(), 0, 2, 0, 2));
            }
            if (c.getChildCount() > 0) body.addView(c, Ui.fill());
        }

        // Notes.
        body.addView(label("Notes"));
        notes = Ui.input(a, "Add a note…", true);
        notes.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        notes.setMinLines(3);
        notes.setGravity(Gravity.TOP | Gravity.START);
        if (savedNotes == null) savedNotes = PersonsUi.s(q, "notes");
        notes.setText(keep != null ? keep : savedNotes);
        notes.setOnFocusChangeListener((v, has) -> { if (!has) saveNotes(); });
        body.addView(notes, Ui.fill());

        // Delete.
        TextView del = Ui.danger(Ui.button(a, "Delete person", false, v -> confirmDelete(fname)));
        body.addView(del, Ui.margins(Ui.fill(), 0, 28, 0, 0));
    }

    /** Their deal as the PC keeps it (Person.partnership), or null. */
    private Partnership deal() {
        JSONObject o = PersonsUi.obj(person(), "partnership");
        if (o == null) return null;
        return Partnership.norm(PersonsUi.s(o, "kind"), num(o, "percent"), num(o, "amount"), PersonsUi.s(o, "every"));
    }

    /** A JSON number, NaN when it isn't one (a "12" string is no percent: normPartnership's typeof check). */
    private static double num(JSONObject o, String k) {
        Object v = o.opt(k);
        return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
    }

    /** The glyph and colour of a deal's type: commission % on green, fixed calendar on blue, per video on amber. */
    private static String glyphOf(String kind) {
        return Partnership.COMMISSION.equals(kind) ? Ui.I_PERCENT : Partnership.FIXED.equals(kind) ? Ui.I_CALENDAR : Ui.I_VIDEO;
    }

    private static int inkOf(String kind) {
        return Partnership.COMMISSION.equals(kind) ? Ui.GREEN : Partnership.FIXED.equals(kind) ? Ui.BLUE : Ui.AMBER;
    }

    /** In one of the home's stores (Stores, PersonsHome): only they have a Partnership section. */
    private boolean storeMember() {
        JSONObject person = data == null ? null : data.optJSONObject("person");
        return person != null && PersonsUi.arr(person, "storeIds").length() > 0;
    }

    /** In the Neobux list: they have a Partnership section too. */
    private boolean inNeobux() {
        JSONObject person = data == null ? null : data.optJSONObject("person");
        return person != null && PersonsUi.has(PersonsUi.arr(person, "listIds"), "neobux");
    }

    /** The owner of one of the home's stores (PersonsHome): no Partnership section for them. */
    private boolean storeOwner() {
        JSONArray stores = p.st == null ? null : PersonsUi.arr(p.st, "stores");
        if (stores != null) for (int i = 0; i < stores.length(); i++) {
            JSONObject s = stores.optJSONObject(i);
            if (s != null && pid.equals(PersonsUi.s(s, "ownerId"))) return true;
        }
        return false;
    }

    /** The Partnership section (the desktop's PARTNERSHIP): with a deal, its card (the type's tinted tile, "R$ 500,00 /
     *  week" over "Fixed · weekly", a chevron) and Edit on the head; without one, a dashed "Set a deal" card. A tap on
     *  either opens the editor. */
    private void drawPartnership(String name) {
        if ((!storeMember() || storeOwner()) && !inNeobux()) return; // a store's members (not its owner) and Neobux people have a deal
        Partnership d = deal();
        LinearLayout head = Ui.row(a);
        head.addView(label("Partnership"), Ui.weight());
        if (d != null) {
            LinearLayout edit = Ui.row(a);
            edit.setPadding(Ui.dp(10), Ui.dp(6), Ui.dp(4), Ui.dp(6));
            edit.addView(Ui.icon(a, Ui.I_PEN, 14, Ui.FG), new LinearLayout.LayoutParams(Ui.dp(16), Ui.dp(16)));
            edit.addView(Ui.text(a, "Edit", 14, Ui.FG), Ui.margins(Ui.wrap(), 6, 0, 0, 0));
            edit.setContentDescription("Edit the deal");
            edit.setOnClickListener(v -> editPartnership(name));
            LinearLayout.LayoutParams ep = Ui.wrap();
            ep.gravity = Gravity.BOTTOM;
            head.addView(edit, ep);
        }
        body.addView(head, Ui.fill());

        LinearLayout c = Ui.row(a);
        c.setMinimumHeight(Ui.dp(64));
        c.setPadding(Ui.dp(12), Ui.dp(12), Ui.dp(12), Ui.dp(12));
        c.setOnClickListener(v -> editPartnership(name));
        LinearLayout t = Ui.col(a);
        if (d != null) {
            c.setBackground(Ui.press(Ui.CARD, Ui.LINE, 12));
            c.addView(Ds.tile(a, glyphOf(d.kind), inkOf(d.kind), 40, 9));
            TextView big = Ui.subtitle(Ui.bold(a, d.title(), 17, Ui.FG));
            big.setFontFeatureSettings("tnum");
            t.addView(big);
            t.addView(Ui.subtitle(Ui.text(a, d.sub(), 13, Ui.G700)), Ui.margins(Ui.wrap(), 0, 2, 0, 0));
            c.addView(t, Ui.margins(Ui.weight(), 12, 0, 0, 0));
            c.addView(Ui.chevron(a));
            c.setContentDescription(d.title() + ", " + d.sub() + ". Edit the deal");
        } else {
            c.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33ffffff), Ds.dashed(12), Ui.round(0xffffffff, 0, 12)));
            FrameLayout plus = new FrameLayout(a);
            plus.setBackground(Ds.dashed(9));
            plus.addView(Ui.icon(a, Ui.I_PLUS, 18, Ui.G900), new FrameLayout.LayoutParams(-1, -1));
            c.addView(plus, new LinearLayout.LayoutParams(Ui.dp(40), Ui.dp(40)));
            t.addView(Ui.subtitle(Ui.bold(a, "Set a deal", 15, Ui.FG)));
            t.addView(Ui.subtitle(Ui.text(a, "Commission, fixed or per video", 13, Ui.G700)), Ui.margins(Ui.wrap(), 0, 2, 0, 0));
            c.addView(t, Ui.margins(Ui.weight(), 12, 0, 0, 0));
            c.setContentDescription("Set a deal: commission, fixed or per video");
        }
        body.addView(c, Ui.fill());
    }

    /** The Partnership editor (the desktop's Partnership dialog) as a bottom sheet: the three types, the picked type's
     *  number (Commission with "%"; Amount with "R$" and Week | Month; Price per video with "R$"), Save while it's
     *  valid, Remove deal while there is one. Save and Remove PATCH person/{id} {partnership} and load the drawer again. */
    private void editPartnership(String name) {
        Partnership had = deal();
        Partnership.Form f = new Partnership.Form(had);
        Sheet s = Sheet.form(a, "Partnership", "What " + (name.isEmpty() ? "they get" : name + " gets") + " from working with you.");
        LinearLayout types = Ui.row(a);
        LinearLayout field = Ui.col(a);
        s.body.addView(types, Ui.fill());
        s.body.addView(field, Ui.fill());
        EditText in = new EditText(a);
        in.setTextColor(Ui.FG);
        in.setHintTextColor(Ui.G500);
        in.setTypeface(Ui.sans);
        in.setSingleLine(true);
        in.setFontFeatureSettings("tnum");
        // digits, a comma and a dot on the number keyboard ("1.500,50")
        in.setKeyListener(android.text.method.DigitsKeyListener.getInstance("0123456789.,"));
        in.setRawInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        TextView save = Ui.bold(a, "Save", 16, Ui.ON_INK);
        save.setGravity(Gravity.CENTER);
        save.setBackground(Ui.press(Ui.INK, 0, 12));
        Runnable valid = () -> {
            boolean ok = f.deal() != null;
            save.setEnabled(ok);
            save.setAlpha(ok ? 1f : 0.4f);
        };
        in.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence q, int st, int n, int after) { }
            @Override public void onTextChanged(CharSequence q, int st, int before, int n) { }
            @Override public void afterTextChanged(android.text.Editable e) {
                f.text(e.toString());
                valid.run();
            }
        });
        Runnable[] draw = new Runnable[1];
        draw[0] = () -> {
            types.removeAllViews();
            String[][] kinds = { { Partnership.COMMISSION, Ui.I_PERCENT, "Commission" }, { Partnership.FIXED, Ui.I_CALENDAR, "Fixed" }, { Partnership.VIDEO, Ui.I_VIDEO, "Per video" } };
            for (int i = 0; i < kinds.length; i++) {
                String k = kinds[i][0];
                types.addView(Ds.choiceCard(a, kinds[i][1], kinds[i][2], k.equals(f.kind), v -> {
                    if (k.equals(f.kind)) return;
                    f.kind = k;
                    draw[0].run();
                }), Ui.margins(new LinearLayout.LayoutParams(0, Ui.dp(76), 1), i == 0 ? 0 : 4, 0, i == kinds.length - 1 ? 0 : 4, 0));
            }
            field.removeAllViews();
            boolean pct = Partnership.COMMISSION.equals(f.kind), fixed = Partnership.FIXED.equals(f.kind);
            TextView lab = Ui.text(a, pct ? "Commission" : fixed ? "Amount" : "Price per video", 13, Ui.G700);
            field.addView(lab, Ui.margins(Ui.fill(), 2, 18, 0, 8));
            if (in.getParent() != null) ((android.view.ViewGroup) in.getParent()).removeView(in);
            String text = f.text();
            in.setText(text);
            in.setSelection(text.length());
            in.setHint(pct ? "12" : "500,00");
            in.setContentDescription(lab.getText());
            field.addView(Ds.affixField(a, pct ? null : "R$", in, pct ? "%" : null), Ui.fill());
            if (fixed) {
                field.addView(Ds.segmented(a, new String[] { "Week", "Month" }, Partnership.WEEK.equals(f.every) ? 0 : 1, i -> {
                    f.every = i == 0 ? Partnership.WEEK : Partnership.MONTH;
                    draw[0].run();
                }), Ui.margins(Ui.fill(), 0, 12, 0, 0));
            }
            valid.run();
        };
        draw[0].run();
        s.body.addView(save, Ui.margins(new LinearLayout.LayoutParams(-1, Ui.dp(50)), 0, 20, 0, 0));
        save.setOnClickListener(v -> {
            Partnership d = f.deal();
            if (d == null) return;
            JSONObject o = new JSONObject();
            PersonsUi.put(o, "kind", d.kind);
            if (Partnership.COMMISSION.equals(d.kind)) PersonsUi.put(o, "percent", d.percent);
            else PersonsUi.put(o, "amount", d.amount);
            if (Partnership.FIXED.equals(d.kind)) PersonsUi.put(o, "every", d.every);
            PersonsHome.patch(p, pid, PersonsUi.put(new JSONObject(), "partnership", o), () -> { s.dismiss(); load(); });
        });
        if (had != null) {
            TextView rm = Ui.text(a, "Remove deal", 15, Ui.RED);
            rm.setGravity(Gravity.CENTER);
            rm.setPadding(0, Ui.dp(14), 0, Ui.dp(10));
            rm.setOnClickListener(v -> PersonsHome.patch(p, pid, PersonsUi.put(new JSONObject(), "partnership", JSONObject.NULL), () -> { s.dismiss(); load(); }));
            s.body.addView(rm, Ui.margins(Ui.fill(), 0, 8, 0, 0));
        }
        s.show();
    }

    private TextView label(String s) {
        TextView t = Ui.text(a, s, 13, Ui.G700);
        t.setPadding(Ui.dp(6), Ui.dp(20), Ui.dp(6), Ui.dp(6));
        return t;
    }

    private List<String> socialUrls() {
        List<String> out = new java.util.ArrayList<>();
        JSONObject person = data == null ? null : data.optJSONObject("person");
        org.json.JSONArray arr = person == null ? null : person.optJSONArray("socials");
        if (arr != null) for (int i = 0; i < arr.length(); i++) out.add(arr.optString(i));
        return out;
    }

    private void saveSocials(List<String> urls) {
        org.json.JSONArray arr = new org.json.JSONArray();
        for (String u : urls) arr.put(u);
        PersonsHome.patch(p, pid, PersonsUi.put(new JSONObject(), "socials", arr), this::load);
    }

    private void addSocial() {
        EditText in = new EditText(a);
        in.setHint("tiktok.com/@…, instagram.com/…, youtube.com/@…");
        in.setSingleLine(true);
        new android.app.AlertDialog.Builder(a).setTitle("Add a social profile").setView(in)
                .setPositiveButton("Add", (d, w) -> {
                    String t = in.getText().toString().trim();
                    if (!t.matches("(?i).*(tiktok\\.com|instagram\\.com|youtube\\.com|youtu\\.be).*")) { Ui.toast(a, "Paste a TikTok, Instagram or YouTube profile link"); return; }
                    List<String> l = socialUrls();
                    l.add(t);
                    saveSocials(l);
                })
                .setNegativeButton("Cancel", null).show();
    }

    private void removeSocial(String url) {
        new android.app.AlertDialog.Builder(a).setTitle("Remove this profile?").setMessage(url)
                .setPositiveButton("Remove", (d, w) -> {
                    List<String> l = socialUrls();
                    l.remove(url);
                    saveSocials(l);
                })
                .setNegativeButton("Cancel", null).show();
    }

    /** A profile: platform and handle (a tap opens it), then its latest uploads. */
    private View social(JSONObject so) {
        LinearLayout c = Ui.card(a);
        String url = PersonsUi.s(so, "url"), platform = PersonsUi.s(so, "platform"), handle = PersonsUi.s(so, "handle");
        String title = platform.isEmpty() ? url : Character.toUpperCase(platform.charAt(0)) + platform.substring(1);
        String brand = platform.toLowerCase(java.util.Locale.ROOT);
        LinearLayout head = Ui.cardRow(a, BrandMark.has(brand) ? new BrandMark(brand, 0) : Ui.I_GLOBE, title, handle.isEmpty() ? url : (handle.startsWith("@") ? handle : "@" + handle), Ui.FG,
                url.isEmpty() ? null : v -> Ui.openUrl(a, url));
        head.setMinimumHeight(Ui.dp(52));
        if (!url.isEmpty()) head.addView(Ui.icon(a, Ui.I_EXTERNAL, 16, Ui.G600), new LinearLayout.LayoutParams(Ui.dp(22), Ui.dp(22)));
        c.addView(head, Ui.fill());
        for (JSONObject u : PersonsHome.objs(PersonsUi.arr(so, "uploads"))) {
            c.addView(Ui.gap(a));
            c.addView(upload(u), Ui.fill());
        }
        return c;
    }

    /** One upload: a 16:9 thumbnail, the title, "22d ago · 140K views"; a tap opens it. */
    private View upload(JSONObject u) {
        LinearLayout r = Ui.row(a);
        r.setPadding(Ui.dp(14), Ui.dp(10), Ui.dp(14), Ui.dp(10));
        String url = PersonsUi.s(u, "url");
        if (!url.isEmpty()) {
            r.setBackground(Ui.press(0, 0, 0));
            r.setOnClickListener(v -> Ui.openUrl(a, url));
        }
        ImageView iv = new ImageView(a);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        iv.setBackground(Ui.round(Ui.G200, 0, 8));
        iv.setClipToOutline(true);
        String thumb = PersonsUi.s(u, "thumb");
        if (!thumb.isEmpty()) Images.image(a, p.hub, thumb, iv, Ui.dp(120), null);
        r.addView(iv, new LinearLayout.LayoutParams(Ui.dp(112), Ui.dp(63)));
        LinearLayout t = Ui.col(a);
        String title = PersonsUi.s(u, "title");
        TextView tt = Ui.text(a, title.isEmpty() ? "Untitled" : title, 14, Ui.FG);
        tt.setMaxLines(2);
        tt.setEllipsize(TextUtils.TruncateAt.END);
        t.addView(tt);
        // the PC's line as the engine writes it ("22h ago · 3.5K views"); an older engine sent only at / views
        String line = PersonsUi.s(u, "meta");
        if (line.isEmpty()) {
            List<String> meta = new ArrayList<>();
            String ag = PersonsUi.age(PersonsUi.ms(PersonsUi.s(u, "at")));
            if (!ag.isEmpty()) meta.add(ag);
            if (u.has("views") && !u.isNull("views")) meta.add(PersonsUi.count(u.optDouble("views")) + " views");
            line = TextUtils.join(" · ", meta);
        }
        if (!line.isEmpty()) t.addView(Ui.text(a, line, 12, Ui.G600), Ui.margins(Ui.wrap(), 0, 2, 0, 0));
        r.addView(t, Ui.margins(Ui.weight(), 12, 0, 0, 0));
        return r;
    }

    private void saveNotes() {
        if (notes == null || data == null) return;
        String now = notes.getText().toString();
        if (now.equals(savedNotes == null ? "" : savedNotes)) return;
        savedNotes = now;
        PersonsHome.patch(p, pid, PersonsUi.put(new JSONObject(), "notes", now), null);
    }

    private void confirmDelete(String name) {
        Ui.dialog(a).setTitle("Delete " + name + "?")
                .setMessage("They leave Persons: their stores, lists and notes here. Their conversations stay on Discord, Gmail and WhatsApp.")
                .setPositiveButton("Delete", (d, w) -> Ui.bg(a, () -> p.hub.call("DELETE", path(), null), r -> {
                    if (!r.optBoolean("ok", true)) { Ui.toast(a, r.optString("error", "Couldn't delete them")); return; }
                    notes = null; // nothing to save for someone deleted
                    p.gone();
                    p.refresh();
                    Ui.toast(a, name + " deleted");
                }))
                .setNegativeButton("Cancel", null).show();
    }
}
