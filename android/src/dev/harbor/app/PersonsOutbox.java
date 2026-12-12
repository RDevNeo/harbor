package dev.harbor.app;

import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Messages to people on their way (Persons): each shows in its chat at once as a bubble with a clock
 *  (PersonsChat.pendingView) and goes to the PC in the background, one chat's in the order they were
 *  written. Kept on this phone (prefs "persons-outbox") until the PC took it: leaving the chat, the app
 *  closing or the network dropping loses nothing; the next time Persons opens they go on.
 *
 *  Each carries a `client_id`: the PC runs a send once (routes.ts sendOnce), so one whose answer was
 *  lost on 3G/4G goes again by itself (a few times, then Tap to retry) without reaching the person
 *  twice. A send first tried more than 9 minutes ago (the PC remembers 10) asks before going again.
 *  Photos still uploading when Send was tapped are waited for here; one that fails puts the message
 *  back (PersonsChat: its text and files back in the composer). The PC's own refusal ("not friends…")
 *  isn't tried again by itself. All state changes on the UI thread. */
final class PersonsOutbox {
    private PersonsOutbox() { }

    /** What an open chat does when its messages on the way change; sent: one of them went (its `sentId`: the message
     *  it made, when the PC said). */
    interface Listener { void changed(JSONObject entry, boolean sent); }

    /** Tries a send whose answer didn't come makes by itself, and the pauses between them (ms). */
    static final long[] BACKOFF = { 2_000, 4_000, 8_000, 15_000, 30_000 };
    /** A repeat is the PC's business (it remembers a send's id 10 minutes) only within this. */
    static final long SAFE_REPEAT_MS = 9 * 60_000;
    /** Longest wait for photos still uploading. */
    static final long UPLOAD_WAIT_MS = 15 * 60_000;

    private static List<JSONObject> all;
    private static final Map<String, List<Attach.Up>> ups = new HashMap<>();
    private static final Map<String, Listener> listeners = new HashMap<>();
    private static final Map<String, ExecutorService> lanes = new HashMap<>();
    /** Entries being sent now (their cid). */
    private static final java.util.Set<String> flying = new java.util.HashSet<>();

    /** A chat's key: the PC entry, the person and the section. */
    static String chat(Hub h, String pid, String section) { return h.id + "|" + pid + "|" + section; }

    private static SharedPreferences prefs() { return Ui.app.getSharedPreferences("persons-outbox", 0); }

    private static List<JSONObject> all() {
        if (all != null) return all;
        all = new ArrayList<>();
        if (Ui.app == null) return all;
        try {
            JSONArray a = new JSONArray(prefs().getString("all", "[]"));
            for (int i = 0; i < a.length(); i++) if (a.optJSONObject(i) != null) all.add(a.optJSONObject(i));
        } catch (JSONException ignored) { }
        return all;
    }

    private static void save() {
        if (Ui.app == null) return;
        JSONArray a = new JSONArray();
        for (JSONObject e : all()) {
            JSONObject c;
            try { c = new JSONObject(e.toString()); } catch (JSONException x) { continue; }
            c.remove("retrying");
            a.put(c);
        }
        prefs().edit().putString("all", a.toString()).apply();
    }

    /** This chat's messages on their way, oldest first (the UI thread). */
    static List<JSONObject> of(String chat) {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject e : all()) if (chat.equals(e.optString("chat"))) out.add(e);
        return out;
    }

    static void listen(String chat, Listener l) {
        if (l == null) listeners.remove(chat);
        else listeners.put(chat, l);
    }

    /** A new message: shown at once, then sent. files: how many it has; waiting: its files still
     *  uploading (null: none, or body has them already). */
    static JSONObject add(Hub h, String chat, String path, JSONObject body, String text, int files, boolean subj, List<Attach.Up> waiting) {
        String cid = java.util.UUID.randomUUID().toString();
        JSONObject e = new JSONObject();
        try {
            body.put("client_id", cid);
            e.put("cid", cid).put("hub", h.id).put("chat", chat).put("path", path).put("body", body).put("text", text)
                    .put("files", files).put("subj", subj).put("at", System.currentTimeMillis());
            if (waiting != null && !waiting.isEmpty()) e.put("waitUps", true);
        } catch (JSONException x) {
            return e;
        }
        if (waiting != null && !waiting.isEmpty()) ups.put(cid, new ArrayList<>(waiting));
        all().add(e);
        save();
        deliver(h, e);
        return e;
    }

    /** Tap to retry: goes again (a failed upload: its files come back to the composer instead, takeBack). */
    static void retry(Hub h, JSONObject e) {
        e.remove("error");
        e.remove("unsure");
        e.remove("upload");
        // Asked for by the user (an unsure one after they checked): repeats are the PC's business again from now.
        try { e.put("tried", System.currentTimeMillis()); } catch (JSONException ignored) { }
        save();
        deliver(h, e);
    }

    /** Long press: it doesn't go. */
    static void drop(JSONObject e) {
        all().remove(e);
        ups.remove(e.optString("cid"));
        save();
    }

    /** A message whose files didn't upload: out of the outbox, with its files (null: none left in
     *  memory, e.g. the app restarted) for the composer. */
    static List<Attach.Up> takeBack(JSONObject e) {
        List<Attach.Up> u = ups.remove(e.optString("cid"));
        all().remove(e);
        save();
        return u;
    }

    /** The messages of hub h waiting to go (after the app restarted, the screen came back): they go
     *  on; one first tried too long ago asks first. */
    static void kick(Hub h) {
        if (h == null) return;
        long now = System.currentTimeMillis();
        boolean changed = false;
        for (JSONObject e : new ArrayList<>(all())) {
            if (!h.id.equals(e.optString("hub")) || flying.contains(e.optString("cid")) || e.has("error")) continue;
            if (e.optBoolean("waitUps") && !ups.containsKey(e.optString("cid"))) {
                fail(e, "Its files were still uploading when Hub closed", false, true);
                changed = true;
                continue;
            }
            long tried = e.optLong("tried");
            if (tried > 0 && now - tried > SAFE_REPEAT_MS) {
                fail(e, "Not sent", true, false);
                changed = true;
                continue;
            }
            deliver(h, e);
        }
        if (changed) save();
    }

    private static void fail(JSONObject e, String why, boolean unsure, boolean upload) {
        try {
            e.put("error", why);
            if (unsure) e.put("unsure", true);
            if (upload) e.put("upload", true);
        } catch (JSONException ignored) { }
        Listener l = listeners.get(e.optString("chat"));
        if (l != null) l.changed(e, false);
    }

    private static void deliver(Hub h, JSONObject e) {
        String cid = e.optString("cid");
        if (!flying.add(cid)) return;
        if (e.optLong("tried") == 0) {
            try { e.put("tried", System.currentTimeMillis()); } catch (JSONException ignored) { }
            save();
        }
        String chat = e.optString("chat"), path = e.optString("path");
        JSONObject body;
        try { body = new JSONObject(e.optJSONObject("body") == null ? "{}" : e.optJSONObject("body").toString()); } catch (JSONException x) { body = new JSONObject(); }
        List<Attach.Up> waiting = ups.get(cid);
        JSONObject b = body;
        lane(chat).execute(() -> {
            String err = null, upload = null, sentId = null;
            boolean unsure = false, sent = false;
            try {
                if (waiting != null) {
                    upload = Attach.waitUploads(waiting, UPLOAD_WAIT_MS);
                    if (upload == null) {
                        JSONArray files = new JSONArray();
                        for (Attach.Up u : waiting) if (u.out != null && !u.failed) files.put(u.out);
                        b.put("files", files);
                    }
                }
                if (upload == null) {
                    for (int i = 0; ; i++) {
                        try {
                            JSONObject r = h.call("POST", path, b, 90_000);
                            if (!r.optBoolean("ok", true)) {
                                err = r.optString("error", "not sent");
                                unsure = r.optBoolean("unsure");
                            } else {
                                sent = true;
                                // the message it made there, when the PC says (the chat drops its bubble once it has it)
                                JSONObject m = r.optJSONObject("message");
                                if (m != null && !m.optString("id").isEmpty()) sentId = m.optString("id");
                            }
                            break;
                        } catch (Hub.ApiError x) {
                            err = x.getMessage(); // the PC answered: not tried again by itself
                            break;
                        } catch (Exception x) {
                            // No answer (the network, the PC restarting): the same id again, the PC runs it once.
                            err = Hub.why(x);
                            if (i >= BACKOFF.length) break;
                            final int n = i;
                            Ui.main.post(() -> { try { e.put("retrying", n + 1); } catch (JSONException ignored) { } Listener l = listeners.get(chat); if (l != null) l.changed(e, false); });
                            Thread.sleep(BACKOFF[i]);
                        }
                    }
                }
            } catch (InterruptedException | JSONException x) {
                err = "Not sent";
            }
            String fe = err, fu = upload, fid = sentId;
            boolean fs = sent, fun = unsure;
            Ui.main.post(() -> {
                flying.remove(cid);
                e.remove("retrying");
                Listener l = listeners.get(chat);
                if (fs) {
                    if (fid != null) { try { e.put("sentId", fid); } catch (JSONException ignored) { } }
                    all().remove(e);
                    ups.remove(cid);
                    save();
                    if (l != null) l.changed(e, true);
                    return;
                }
                if (!all().contains(e)) return; // dropped meanwhile
                if (fu != null) fail(e, fu, false, true);
                else fail(e, fe == null ? "Not sent" : fe, fun, false);
                save();
                if (l == null && Ui.app != null) Ui.toast(Ui.app, "Not sent: " + (fu != null ? fu : fe));
            });
        });
    }

    private static ExecutorService lane(String chat) {
        synchronized (lanes) {
            ExecutorService l = lanes.get(chat);
            if (l == null) {
                ThreadPoolExecutor t = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
                t.allowCoreThreadTimeOut(true);
                l = t;
                lanes.put(chat, l);
            }
            return l;
        }
    }
}
