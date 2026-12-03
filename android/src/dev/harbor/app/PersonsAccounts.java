package dev.harbor.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** A section's accounts (the + on its heading; the PC's section menu, whose accounts.ts keeps the same rules): the ones
 *  it uses, and the ones it can use. Choosing only changes what the section uses: nothing signs in or out here. */
final class PersonsAccounts {
    private PersonsAccounts() { }

    /** The heading's +: add someone, or an account of a kind. `stores` as addContact takes them. */
    static void plus(PersonsState p, String section, List<JSONObject> stores) {
        List<Ds.Item> m = new ArrayList<>();
        if (!"stores".equals(section) || (stores != null && !stores.isEmpty()))
            m.add(Ds.item(Ui.I_PLUS, "Add contact", () -> PersonsHome.addContact(p, section, stores)));
        String[] kinds = "personal".equals(section) ? new String[]{"discord", "whatsapp", "instagram", "tiktok"} : new String[]{"discord", "gmail", "whatsapp", "instagram", "tiktok"};
        for (String k : kinds) m.add(Ds.item(Ui.I_USER, PersonsUi.kindLabel(k), () -> list(p, section, k)));
        Ds.menu(p.a, m);
    }

    private static void list(PersonsState p, String section, String kind) {
        Ui.bg(p.a, () -> p.hub.call("GET", "/v1/persons/accounts?section=" + PersonsUi.enc(section) + "&kind=" + PersonsUi.enc(kind), null), r -> {
            List<JSONObject> all = new ArrayList<>();
            JSONArray got = PersonsUi.arr(r, "accounts");
            for (int i = 0; got != null && i < got.length(); i++) if (got.optJSONObject(i) != null) all.add(got.optJSONObject(i));
            String place = PersonsUi.sectionLabel(section), title = PersonsUi.kindLabel(kind) + " in " + place;
            if (all.isEmpty()) {
                Ui.toast(p.a, "discord".equals(kind) ? "No Discord account is set up" : "tiktok".equals(kind) ? "Add TikTok on the PC first: Settings › Connections › TikTok › Add" : "instagram".equals(kind) ? "Add Instagram on the PC first: Settings › Connections › Instagram › Add" : "Sign in to " + PersonsUi.kindLabel(kind) + " on the PC first");
                return;
            }
            List<Sheet.Option> o = new ArrayList<>();
            List<Runnable> run = new ArrayList<>();
            int used = 0;
            for (JSONObject x : all) if (x.optBoolean("used")) used++;
            for (JSONObject x : all) {
                if (!x.optBoolean("used")) continue;
                o.add(new Sheet.Option(String.valueOf(run.size()), PersonsUi.s(x, "label"), state(x) + (used > 1 && x.optBoolean("default") ? " · default" : "") + " · used here", true));
                run.add(() -> actions(p, section, place, all, x));
            }
            toAdd(p, section, all, null, "", o, run);
            Sheet.pick(p.a, title, "Choose an account. It stays signed in, here and everywhere else it's used.", o, "", id -> run.get(Integer.parseInt(id)).run());
        });
    }

    private static String state(JSONObject x) {
        String note = PersonsUi.s(x, "note");
        return x.optBoolean("ready") ? "Connected" : note.isEmpty() ? "Not connected" : note;
    }

    /** The accounts the section doesn't use (one with two sign-ins, once for each); `instead`: in that one's place. */
    private static void toAdd(PersonsState p, String section, List<JSONObject> all, String instead, String before, List<Sheet.Option> o, List<Runnable> run) {
        for (JSONObject x : all) {
            if (x.optBoolean("used")) continue;
            JSONArray rt = PersonsUi.arr(x, "runtimes");
            int n = rt == null ? 0 : rt.length();
            for (int i = 0; i < Math.max(1, n); i++) {
                String label = PersonsUi.s(x, "label") + (n > 1 ? " (sign-in " + (i + 1) + ")" : "");
                JSONObject b = body(section, x);
                if (n > 1) PersonsUi.put(b, "runtime", rt.optString(i));
                if (instead != null) PersonsUi.put(b, "instead", instead);
                o.add(new Sheet.Option(String.valueOf(run.size()), before + label, state(x), true));
                run.add(() -> post(p, "use", b));
            }
        }
    }

    private static void actions(PersonsState p, String section, String place, List<JSONObject> all, JSONObject x) {
        List<Sheet.Option> o = new ArrayList<>();
        List<Runnable> run = new ArrayList<>();
        int used = 0;
        for (JSONObject y : all) if (y.optBoolean("used")) used++;
        if (x.optBoolean("canSignIn")) {
            o.add(new Sheet.Option(String.valueOf(run.size()), "Show the sign-in code", "On another screen", true));
            // (a phone can't scan its own screen: no picture is asked for here)
            run.add(() -> Ui.dialog(p.a).setTitle("Sign in to Discord")
                    .setMessage("Open this on your PC or another screen, then scan it with Discord on your phone.\n\nOn the PC: Persons › " + place + " › + › " + PersonsUi.s(x, "label") + " › Show the sign-in code.")
                    .setPositiveButton("OK", null).show());
        }
        toAdd(p, section, all, PersonsUi.s(x, "id"), "Change to ", o, run);
        if (used > 1 && !x.optBoolean("default")) {
            o.add(new Sheet.Option(String.valueOf(run.size()), "Use by default", "", true));
            run.add(() -> post(p, "default", body(section, x)));
        }
        o.add(new Sheet.Option(String.valueOf(run.size()), "Remove from " + place, "It stays signed in", true));
        run.add(() -> post(p, "unuse", body(section, x)));
        Sheet.pick(p.a, PersonsUi.s(x, "label"), state(x), o, "", id -> run.get(Integer.parseInt(id)).run());
    }

    private static JSONObject body(String section, JSONObject x) {
        return PersonsUi.put(PersonsUi.put(new JSONObject(), "section", section), "account", PersonsUi.s(x, "id"));
    }

    private static void post(PersonsState p, String act, JSONObject b) {
        Ui.bg(p.a, () -> p.hub.call("POST", "/v1/persons/accounts/" + act, b), r -> {
            if (!r.optBoolean("ok", false)) Ui.toast(p.a, r.optString("error", "Nothing was changed"));
            p.refresh();
        });
    }
}
