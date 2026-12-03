package dev.harbor.app;

import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.style.BackgroundColorSpan;
import android.text.style.ClickableSpan;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StrikethroughSpan;
import android.text.style.UnderlineSpan;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;

/** A Discord message's markdown in its bubble (the PC's persons.slint, through links.ts): the hub sends the text as
 *  drawn and its styles (`md`, the engine's model/discordmd.ts, UTF-16 indexes), so the phone only puts spans on it. */
final class PersonsMd {
    private PersonsMd() { }

    /** `styles` on `sb` (the text with each custom emoji as `:name:`); true when one is a `[text](url)` link. */
    static boolean apply(SpannableStringBuilder sb, JSONArray styles, List<PersonsEmoji.Custom> emo) {
        boolean links = false;
        if (styles == null) return false;
        int f = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE;
        for (int i = 0; i < styles.length(); i++) {
            JSONObject s = styles.optJSONObject(i);
            if (s == null) continue;
            int a = PersonsMention.shifted(emo, s.optInt("from")), z = PersonsMention.shifted(emo, s.optInt("to"));
            if (a < 0 || z <= a || z > sb.length()) continue;
            switch (s.optString("k")) {
                case "b": sb.setSpan(new Ui.Font(Ui.semi, 0), a, z, f); break;
                case "i": sb.setSpan(new Ui.Font(null, -0.2f), a, z, f); break;
                case "u": sb.setSpan(new UnderlineSpan(), a, z, f); break;
                case "s": sb.setSpan(new StrikethroughSpan(), a, z, f); break;
                case "code":
                case "pre":
                    sb.setSpan(new Ui.Font(Ui.mono, 0), a, z, f);
                    sb.setSpan(new BackgroundColorSpan(Ui.G300), a, z, f);
                    sb.setSpan(new RelativeSizeSpan(0.9f), a, z, f);
                    break;
                case "h1":
                case "h2":
                case "h3": {
                    String k = s.optString("k");
                    sb.setSpan(new Ui.Font(Ui.semi, 0), a, z, f);
                    sb.setSpan(new RelativeSizeSpan("h1".equals(k) ? 1.4f : "h2".equals(k) ? 1.25f : 1.1f), a, z, f);
                    break;
                }
                case "sub":
                    sb.setSpan(new ForegroundColorSpan(Ui.G600), a, z, f);
                    sb.setSpan(new RelativeSizeSpan(0.8f), a, z, f);
                    break;
                case "bar": sb.setSpan(new ForegroundColorSpan(Ui.G500), a, z, f); break;
                case "link": {
                    String url = s.optString("url", "");
                    if (!url.startsWith("https://") && !url.startsWith("http://")) break;
                    links = true;
                    sb.setSpan(new ClickableSpan() {
                        @Override public void onClick(View w) { Ui.openUrl(w.getContext(), url); }
                        @Override public void updateDrawState(TextPaint p) { p.setColor(Ui.BLUE); p.setUnderlineText(true); }
                    }, a, z, f);
                    break;
                }
                default: break;
            }
        }
        return links;
    }
}
