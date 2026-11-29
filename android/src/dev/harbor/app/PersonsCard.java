package dev.harbor.app;

import android.app.Activity;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/** A link's preview or a bot's embed under a Persons message, as the PC draws it (the engine's model/embeds.ts Card):
 *  the accent colour on the left, its site, author, title, text and fields beside a small picture, then the large
 *  picture (its place kept before it loads, gone when it can't be had) and the footer. All its text is plain. */
final class PersonsCard {
    private PersonsCard() { }

    static View view(Activity a, Hub hub, JSONObject c, int inner, View.OnLongClickListener menu) {
        int w = Math.min(inner, Ui.dp(320));
        int in = w - Ui.dp(4 + 12 + 12);
        LinearLayout card = Ui.row(a);
        card.setBackground(Ui.round(Ui.G200, 0, 8));
        card.setClipToOutline(true);
        card.setOnLongClickListener(menu);
        View bar = new View(a);
        bar.setBackgroundColor(PersonsUi.color(PersonsUi.s(c, "color"), Ui.G500));
        card.addView(bar, new LinearLayout.LayoutParams(Ui.dp(4), -1));
        LinearLayout body = Ui.col(a);
        body.setPadding(Ui.dp(12), Ui.dp(10), Ui.dp(12), Ui.dp(12));
        card.addView(body, new LinearLayout.LayoutParams(w - Ui.dp(4), -2));

        JSONObject thumb = PersonsUi.obj(c, "thumb");
        String url = PersonsUi.s(c, "url"), title = PersonsUi.s(c, "title");
        LinearLayout top = Ui.row(a);
        LinearLayout words = Ui.col(a);
        line(a, words, PersonsUi.s(c, "site"), 11.5f, Ui.G600, false, "", menu);
        line(a, words, PersonsUi.s(c, "author"), 13, Ui.FG, true, PersonsUi.s(c, "authorUrl"), menu);
        line(a, words, title, 14, url.isEmpty() ? Ui.FG : Ui.BLUE, true, url, menu);
        line(a, words, PersonsUi.s(c, "text"), 13, Ui.FG, false, "", menu);
        top.addView(words, Ui.weight());
        if (thumb != null) {
            ImageView iv = new ImageView(a);
            iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
            PersonsUi.image(a, hub, PersonsUi.s(thumb, "src"), iv, Ui.dp(64), () -> iv.setVisibility(View.GONE));
            top.addView(iv, Ui.margins(new LinearLayout.LayoutParams(Ui.dp(64), Ui.dp(64)), 12, 0, 0, 0));
        }
        if (words.getChildCount() > 0 || thumb != null) body.addView(top, Ui.fill());

        for (JSONObject f : PersonsHome.objs(PersonsUi.arr(c, "fields"))) {
            LinearLayout col = Ui.col(a);
            line(a, col, PersonsUi.s(f, "name"), 12.5f, Ui.FG, true, "", menu);
            line(a, col, PersonsUi.s(f, "value"), 13, Ui.FG, false, "", menu);
            body.addView(col, Ui.margins(Ui.fill(), 0, body.getChildCount() > 0 ? 8 : 0, 0, 0));
        }

        JSONObject media = PersonsUi.obj(c, "media");
        if (media != null) {
            boolean play = media.optBoolean("play");
            int mw = media.optInt("w"), mh = media.optInt("h");
            // its own ratio inside the card (16:9 when it isn't known), never larger than it is
            int pw = mw > 0 ? Math.min(in, Ui.dp(mw)) : in;
            int ph = mw > 0 && mh > 0 ? Math.round((float) pw * mh / mw) : pw * 9 / 16;
            if (ph > Ui.dp(300)) {
                pw = Math.max(Ui.dp(40), Math.round((float) pw * Ui.dp(300) / ph));
                ph = Ui.dp(300);
            }
            FrameLayout box = new FrameLayout(a);
            box.setBackground(Ui.round(Ui.G300, 0, 6));
            box.setClipToOutline(true);
            ImageView iv = new ImageView(a);
            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            box.addView(iv, new FrameLayout.LayoutParams(-1, -1));
            if (play) {
                TextView disc = Ui.icon(a, Ui.I_PLAY, 22, 0xffffffff);
                disc.setGravity(Gravity.CENTER);
                disc.setPadding(Ui.dp(3), 0, 0, 0);
                GradientDrawable round = Ui.round(0x99000000, 0, 24);
                disc.setBackground(round);
                box.addView(disc, new FrameLayout.LayoutParams(Ui.dp(48), Ui.dp(48), Gravity.CENTER));
            }
            String src = PersonsUi.s(media, "src");
            PersonsUi.image(a, hub, src, iv, Math.max(pw, ph), () -> box.setVisibility(View.GONE));
            box.setContentDescription(play ? "Play " + title + " in the browser" : title.isEmpty() ? "Picture" : title);
            box.setOnLongClickListener(menu);
            box.setOnClickListener(v -> {
                if (play) { open(a, url); return; }
                List<String[]> one = new ArrayList<>();
                one.add(new String[]{src, title});
                PersonsUi.viewer(a, hub, one, 0);
            });
            body.addView(box, Ui.margins(new LinearLayout.LayoutParams(pw, ph), 0, body.getChildCount() > 0 ? 8 : 0, 0, 0));
        }
        String footer = PersonsUi.s(c, "footer");
        if (!footer.isEmpty()) {
            LinearLayout col = Ui.col(a);
            line(a, col, footer, 11.5f, Ui.G600, false, "", menu);
            body.addView(col, Ui.margins(Ui.fill(), 0, 8, 0, 0));
        }
        return card;
    }

    /** One text of the card ("" adds nothing); with an address a tap opens it. */
    private static void line(Activity a, LinearLayout into, String s, float sp, int color, boolean bold, String url, View.OnLongClickListener menu) {
        if (s.isEmpty()) return;
        TextView t = bold ? Ui.bold(a, s, sp, color) : Ui.text(a, s, sp, color);
        if (!url.isEmpty()) t.setOnClickListener(v -> open(a, url));
        t.setOnLongClickListener(menu);
        into.addView(t, Ui.margins(Ui.fill(), 0, into.getChildCount() > 0 ? 4 : 0, 0, 0));
    }

    /** Web addresses only. */
    private static void open(Activity a, String url) {
        if (url.startsWith("https://") || url.startsWith("http://")) Ui.openUrl(a, url);
    }
}
