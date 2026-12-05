package dev.harbor.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/** Collector's list kept on the phone, as the PC sends it on 3G/4G (ts phoneview.ts): asked with `lean=1&have=<tag>`
 *  (the view this phone has), the PC answers {same} when nothing changed, the rows that changed (with the order when it
 *  moved, History when it changed) when it knows that view, else the whole list. The last view is kept in memory (the
 *  tab opens on it at once) and on disk (NetCache "/v1/collector": also after the app was closed), and refreshed. */
final class CollectorSync {
    private CollectorSync() { }

    static final String PATH = "/v1/collector";

    /** The last whole view per PC (the tab opens on it), and its PC. */
    private static JSONObject last;
    private static String lastHub;

    /** The query that asks for the phone's view: only what changed since `was` (null: the whole list). */
    static String query(JSONObject was) {
        String tag = was == null ? "" : was.optString("tag", "");
        return "lean=1&have=" + Collector.q(tag);
    }

    /** The view this phone had last for hub (memory, else its disk copy; not on the UI thread), or null. */
    static JSONObject had(Hub h) {
        synchronized (CollectorSync.class) {
            if (last != null && h.id.equals(lastHub)) return last;
        }
        JSONObject d = NetCache.last(h.id, PATH);
        if (d == null || !d.has("creators") || !d.has("tag")) return null;
        synchronized (CollectorSync.class) {
            if (last == null || !h.id.equals(lastHub)) { last = d; lastHub = h.id; }
            return last;
        }
    }

    /** In memory only (the UI thread may ask): null when none yet. */
    static JSONObject now(Hub h) {
        synchronized (CollectorSync.class) {
            return last != null && h != null && h.id.equals(lastHub) ? last : null;
        }
    }

    /** The PC's answer `r` to a request made with query(was): the whole view it means, or null when it isn't a view (a
     *  route that answers something else) or can't be put together from `was` (another view came meanwhile: ask again).
     *  A new one is kept (memory and disk). Not on the UI thread (it writes the disk copy). */
    static JSONObject take(Hub h, JSONObject was, JSONObject r) {
        if (r == null) return null;
        JSONObject v;
        String tag = r.optString("tag", "");
        if (r.optBoolean("same")) {
            if (was == null || tag.isEmpty() || !tag.equals(was.optString("tag"))) return null;
            return was;
        } else if (r.has("creators")) {
            v = r;
        } else if (r.has("base") && r.has("settings")) {
            if (was == null || !r.optString("base").equals(was.optString("tag"))) return null;
            v = apply(was, r);
            if (v == null) return null;
        } else {
            return r.has("settings") ? r : null;
        }
        synchronized (CollectorSync.class) { last = v; lastHub = h.id; }
        if (!tag.isEmpty()) {
            try { NetCache.put(h.id, PATH, tag, v.toString()); } catch (RuntimeException | OutOfMemoryError ignored) { }
        }
        return v;
    }

    /** `was` with delta `d` applied: a new view (`was` and its rows are left as they are), or null when d is wrong. */
    static JSONObject apply(JSONObject was, JSONObject d) {
        try {
            JSONArray old = was.optJSONArray("creators");
            List<String> oldIds = new ArrayList<>();
            List<Object> oldRows = new ArrayList<>();
            for (int i = 0; old != null && i < old.length(); i++) {
                JSONObject o = old.optJSONObject(i);
                if (o == null) continue;
                oldIds.add(o.optString("id"));
                oldRows.add(o);
            }
            JSONArray ch = d.optJSONArray("rows");
            List<String> chIds = new ArrayList<>();
            List<Object> chRows = new ArrayList<>();
            for (int i = 0; ch != null && i < ch.length(); i++) {
                JSONObject o = ch.optJSONObject(i);
                if (o == null) continue;
                chIds.add(o.optString("id"));
                chRows.add(o);
            }
            JSONArray ord = d.optJSONArray("order");
            List<String> order = null;
            if (ord != null) {
                order = new ArrayList<>();
                for (int i = 0; i < ord.length(); i++) order.add(ord.optString(i));
            }
            List<Object> rows = CollectorRows.merge(oldIds, oldRows, chIds, chRows, order);
            if (rows == null) return null;
            JSONObject v = new JSONObject();
            for (Iterator<String> k = d.keys(); k.hasNext(); ) {
                String key = k.next();
                if (!"rows".equals(key) && !"order".equals(key) && !"base".equals(key)) v.put(key, d.get(key));
            }
            if (!d.has("history") && was.has("history")) v.put("history", was.get("history"));
            v.put("creators", new JSONArray(rows));
            return v;
        } catch (Exception e) {
            return null;
        }
    }
}
