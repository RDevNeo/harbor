package dev.harbor.app;

import android.app.Activity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

/** The Discord app of a PC, from the phone (Settings › Apps; hub `/v1/apps/discord`, android/PROTOCOL.md): the line the
 *  desktop's card shows. Nothing signs in or out of Discord from here, and no captcha shows: that's all done in
 *  Discord itself. The accounts are in Persons, in a section's +. */
final class Discord {
    private Discord() { }

    private static Sheet sheet;
    /** Runs when the sheet closes (Settings updates its row). */
    static Runnable changed;
    /** The colour of the card's line: 2 a warning, 1 the accent, 0 the usual grey. */
    static int toneColor(int tone) {
        return tone == 2 ? Ui.AMBER : tone == 1 ? Ui.BLUE : Ui.G700;
    }

    /** The row's subtitle: `card.text`, verbatim. Hubs of 0.114 answer without `card`: who is
     *  signed in, then. */
    static String summary(JSONObject r) {
        JSONObject c = r.optJSONObject("card");
        if (c != null) return c.optString("text");
        JSONObject acc = r.optJSONObject("account");
        if (acc == null) return "Not signed in";
        String n = acc.optString("name");
        return "Signed in as " + (n.isEmpty() ? acc.optString("username") : n);
    }

    static int tone(JSONObject r) {
        JSONObject c = r.optJSONObject("card");
        return c == null ? 0 : c.optInt("tone");
    }

    /** Opens the sheet for PC `pc` of `hub` ("" = its first PC). */
    static void show(Activity a, Hub hub, String pc) {
        Ui.bg(a, () -> hub.callOn(pc, "GET", "/v1/apps/discord", null), r -> open(a, hub, pc, r));
    }

    private static void open(Activity a, Hub hub, String pc, JSONObject r) {
        if (sheet != null) sheet.dismiss();
        Sheet s = new Sheet(a, "Discord");
        sheet = s;
        LinearLayout c = s.card();
        LinearLayout state = Ui.cardRow(a, new BrandMark("discord", 0), "Discord on " + hub.labelOn(pc), summary(r), Ui.FG, null);
        TextView sub = sub(state);
        if (sub != null) sub.setTextColor(toneColor(tone(r)));
        Ui.wrapSub(state, 4);
        c.addView(state, Ui.fill());
        s.dialog.setOnDismissListener(d -> {
            if (sheet == s) sheet = null;
            if (changed != null) changed.run();
        });
        s.show();
    }

    /** A cardRow's line under its title (WhatsApp's sheet too). */
    static TextView subOf(LinearLayout row) { return sub(row); }

    /** A cardRow's line under its title. */
    private static TextView sub(LinearLayout row) {
        for (int i = 0; i < row.getChildCount(); i++) {
            View v = row.getChildAt(i);
            if (v instanceof LinearLayout && ((LinearLayout) v).getChildCount() > 1 && ((LinearLayout) v).getChildAt(1) instanceof TextView)
                return (TextView) ((LinearLayout) v).getChildAt(1);
        }
        return null;
    }
}
