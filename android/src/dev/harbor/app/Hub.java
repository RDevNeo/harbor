package dev.harbor.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** One workspace's PCs (from the account's directory, Account) and their HTTP API
 *  (android/PROTOCOL.md). Every call carries the account's Harbor token; none runs on the UI
 *  thread.
 *
 *  The PCs of a workspace share their chats (the mesh), so any of them answers: the first is
 *  this entry's own (host, fp, addrs), the others are its endpoints. Every call goes to the PC
 *  used last; when it doesn't answer, the next one that does takes over. Chats are named by
 *  their gid, the same on every PC (X-Harbor-Ids: global). */
final class Hub {
    static final int TIMEOUT = 25_000; // whole-request ceiling
    /** The events long-poll's: the PC answers within 20 s; a slow network or a busy PC may take
     *  a few more, which isn't a reason to drop the connection and call it a failure. */
    static final int POLL_TIMEOUT = 40_000;
    static final int MAX_REPLY = 16 << 20; // biggest answer read into memory (a long transcript is far below)

    final String id;
    String name, host, token;
    String ip; // a second address from a pairing link before 0.13 (its tailnet IP)
    int port;
    String pid = ""; // the first PC's id in the mesh ("ts:desk", "fp:…")
    String pcName = ""; // the first PC's name (name is the workspace's)
    String fp = ""; // the first PC's key (fingerprint): only it may answer
    final List<String> addrs = new ArrayList<>(); // every address the PC has said it has

    /** Another PC of the workspace (its token field is unused since 0.85: the account's works everywhere). */
    static final class Ep {
        String pid, name, host, ip, token, fp = "";
        int port;
        final List<String> addrs = new ArrayList<>();
        Ep(String pid, String name, String host, String ip, int port, String token) {
            this.pid = pid; this.name = name; this.host = host; this.ip = ip; this.port = port; this.token = token;
        }
        String label() { return name == null || name.isEmpty() ? (host == null || host.isEmpty() ? ip : host) : name; }
    }

    final List<Ep> eps = new ArrayList<>();
    private int seen = -1; // the saved list's generation these endpoints come from
    private static int generation;

    /** Endpoints learned by another screen's copy of this hub since this one was read. */
    private void sync() {
        if (seen == generation || Ui.app == null) return;
        Hub fresh = get(Ui.app, id);
        seen = generation;
        if (fresh == null) return;
        synchronized (eps) {
            eps.clear();
            eps.addAll(fresh.eps);
        }
        if (!fresh.pid.isEmpty()) pid = fresh.pid;
    }

    /** Per hub: which PC calls go to, and when that changes (Route). Shared by every screen. */
    private static final Map<String, Route> routes = new HashMap<>();
    private static final Map<String, Long> askedHubs = new HashMap<>();

    private Route route() {
        synchronized (routes) {
            Route r = routes.get(id);
            if (r == null) {
                r = new Route(Ui.app == null ? "" : prefs(Ui.app).getString("via-" + id, ""), System.currentTimeMillis());
                routes.put(id, r);
            }
            return r;
        }
    }

    /** PC v failed a call after it connected (it closed the connection, stopped answering).
     *  Once is a blip: calls stay with it until it fails again (Route). */
    void failed(String v, Throwable e) {
        if (e instanceof ApiError) return; // it answered
        route().failed(v == null ? via() : v, "harbor".equals(down(e)), System.currentTimeMillis());
    }

    private void good(String v) {
        answered(id);
    }

    // ---- when a PC last answered, and why it doesn't ----

    /** Per hub id: when one of its PCs last answered (kept across restarts, written at most
     *  once a minute). */
    private static final Map<String, Long> answeredAt = new HashMap<>();

    private static void answered(String id) {
        long now = System.currentTimeMillis();
        Long was;
        synchronized (answeredAt) { was = answeredAt.put(id, now); }
        if ((was == null || now - was > 60_000) && Ui.app != null) prefs(Ui.app).edit().putLong("seen-" + id, now).apply();
    }

    /** When this hub last answered (ms), 0: never seen. */
    long lastAnswer() {
        synchronized (answeredAt) {
            Long t = answeredAt.get(id);
            if (t != null) return t;
        }
        return Ui.app == null ? 0 : prefs(Ui.app).getLong("seen-" + id, 0);
    }

    /** Why nothing answered: "harbor" (the PC refused the connection: it's up, Harbor isn't
     *  running there), "pc" (no answer at all: off, asleep, another network), null: something
     *  else (an error from Harbor itself, a pairing problem). */
    static String down(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof ApiError || t instanceof Net.Refused || t instanceof Net.WrongKey) return null;
            String m = String.valueOf(t.getMessage());
            if (t instanceof ConnectException && (m.contains("ECONNREFUSED") || m.toLowerCase(java.util.Locale.ROOT).contains("refused"))) return "harbor";
            if (t instanceof ConnectException || t instanceof java.net.NoRouteToHostException || t instanceof UnknownHostException
                    || (t instanceof SocketTimeoutException && m.contains("connect"))) return "pc";
        }
        return null;
    }

    /** What to tell the user when this hub doesn't answer: Harbor not running on the PC, or the
     *  PC out of reach, with when it last answered; else why(e). */
    String whyDown(Throwable e) {
        String d = down(e);
        if (d == null) return why(e);
        long t = lastAnswer();
        String seen = t > 0 ? " Last answered " + (Ui.ago(t).equals("now") ? "just now." : Ui.ago(t) + " ago.") : "";
        String pc = labelOn(via());
        if ("harbor".equals(d)) return "Hub isn't running on " + pc + ". Start it there (it can keep running in the background)." + seen;
        return pc + " is offline or out of reach." + seen;
    }

    /** Why the PC calls went to before stopped answering, once another PC answered instead
     *  ("Hub isn't running on desk"): said with the move. Null: not known. */
    volatile String movedWhy;

    private String downNote(String v, Throwable e) {
        String n = labelOn(v);
        String d = down(e);
        return "harbor".equals(d) ? "Hub isn't running on " + n : "pc".equals(d) ? n + " is offline" : null;
    }

    /** A short title for the offline state ("Hub isn't running on desk" / "desk is offline"). */
    String downTitle(Throwable e) {
        String d = down(e), pc = labelOn(via());
        if ("harbor".equals(d)) return "Hub isn't running on " + pc;
        if ("pc".equals(d)) return pc + " is offline";
        return "Can't reach " + pc;
    }

    /** Last /v1/state per hub id, so screens open with something while they refresh. */
    static final Map<String, JSONObject> states = new HashMap<>();

    Hub(String id, String name, String host, int port, String token) {
        this.id = id; this.name = name; this.host = host; this.port = port; this.token = token;
    }

    String label() { return name == null || name.isEmpty() ? host : Account.wsLabel(name); }

    /** The PC calls go to now: "" for the paired one, else its mesh id. */
    String via() {
        Route r = route();
        String v = r.current();
        if (!v.isEmpty() && ep(v) == null) {
            r.reset("");
            saveVia("");
            v = "";
        }
        return v;
    }

    /** The name of the PC calls go to now, when it isn't the paired one ("" otherwise). */
    String viaName() {
        Ep e = ep(via());
        return e == null ? "" : e.label();
    }

    Ep ep(String pid) {
        if (pid == null || pid.isEmpty()) return null;
        for (Ep e : eps) if (pid.equals(e.pid)) return e;
        return null;
    }

    private void saveVia(String v) {
        if (Ui.app != null) prefs(Ui.app).edit().putString("via-" + id, v).apply();
    }

    // ---- storage ----

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("hubs", Context.MODE_PRIVATE); }

    // The list is kept encrypted with a key that never leaves the Android Keystore:
    // "hubs.enc" = base64(IV + AES-GCM ciphertext). Older versions kept it in plain text under
    // "hubs"; the first read moves it over. The account (Account) is sealed with the same key.
    private static final String KEY = "harbor-hubs";
    private static String plain; // decrypted list, so screens don't call the Keystore on every read

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY)) return (SecretKey) ks.getKey(KEY, null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return g.generateKey();
    }

    /** base64(IV + AES-GCM ciphertext) of text under the Keystore key (null: no Keystore). */
    static String seal(String text) {
        try {
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = ci.getIV(), ct = ci.doFinal(text.getBytes(StandardCharsets.UTF_8));
            byte[] b = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, b, 0, iv.length);
            System.arraycopy(ct, 0, b, iv.length, ct.length);
            return Base64.encodeToString(b, Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    /** What seal made (null: the key is gone, e.g. a restored phone). */
    static String unseal(String sealed) {
        try {
            byte[] b = Base64.decode(sealed, Base64.NO_WRAP);
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, b, 0, 12));
            return new String(ci.doFinal(b, 12, b.length - 12), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private static synchronized String load(Context c) {
        if (plain != null) return plain;
        if (Rig.on()) return plain = Rig.hubs();
        SharedPreferences p = prefs(c);
        String enc = p.getString("hubs.enc", null), old = p.getString("hubs", null);
        if (enc != null) {
            try {
                byte[] b = Base64.decode(enc, Base64.NO_WRAP);
                Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
                ci.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, b, 0, 12));
                plain = new String(ci.doFinal(b, 12, b.length - 12), StandardCharsets.UTF_8);
            } catch (Exception e) {
                plain = "[]"; // the key is gone (e.g. a restored phone): the directory fills it again
            }
        } else if (old != null) {
            plain = old;
            store(c, old);
        } else {
            plain = "[]";
        }
        return plain;
    }

    private static synchronized void store(Context c, String json) {
        plain = json;
        generation++;
        SharedPreferences.Editor e = prefs(c).edit();
        try {
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = ci.getIV(), ct = ci.doFinal(json.getBytes(StandardCharsets.UTF_8));
            byte[] b = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, b, 0, iv.length);
            System.arraycopy(ct, 0, b, iv.length, ct.length);
            e.putString("hubs.enc", Base64.encodeToString(b, Base64.NO_WRAP)).remove("hubs");
        } catch (Exception ex) {
            e.putString("hubs", json).remove("hubs.enc"); // no working Keystore: keep the pairings as before
        }
        e.apply();
    }

    static List<Hub> all(Context c) {
        List<Hub> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(load(c));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                Hub h = new Hub(o.getString("id"), o.optString("name"), o.getString("host"), o.getInt("port"), o.getString("token"));
                h.ip = o.optString("ip", null);
                h.pid = o.optString("pid", "");
                h.fp = o.optString("fp", "");
                h.pcName = o.optString("pc_name", "");
                strings(o.optJSONArray("addrs"), h.addrs);
                JSONArray e = o.optJSONArray("eps");
                if (e != null) for (int j = 0; j < e.length(); j++) {
                    JSONObject x = e.getJSONObject(j);
                    Ep ep = new Ep(x.getString("pid"), x.optString("name"), x.optString("host"), x.optString("ip"), x.getInt("port"), x.getString("token"));
                    ep.fp = x.optString("fp", "");
                    strings(x.optJSONArray("addrs"), ep.addrs);
                    h.eps.add(ep);
                }
                out.add(h);
            }
        } catch (JSONException ignored) { }
        return out;
    }

    private static void strings(JSONArray a, List<String> into) {
        if (a != null) for (int i = 0; i < a.length(); i++) {
            String x = a.optString(i, "");
            if (!x.isEmpty() && !into.contains(x)) into.add(x);
        }
    }

    static Hub get(Context c, String id) {
        for (Hub h : all(c)) if (h.id.equals(id)) return h;
        return null;
    }

    static void save(Context c, List<Hub> hubs) {
        JSONArray a = new JSONArray();
        try {
            for (Hub h : hubs) {
                JSONArray e = new JSONArray();
                for (Ep x : h.eps)
                    e.put(new JSONObject().put("pid", x.pid).put("name", x.name).put("host", x.host).put("ip", x.ip).put("port", x.port).put("token", x.token)
                            .put("fp", x.fp).put("addrs", new JSONArray(x.addrs)));
                a.put(new JSONObject().put("id", h.id).put("name", h.name).put("host", h.host).put("port", h.port).put("token", h.token)
                        .put("ip", h.ip).put("pid", h.pid).put("pc_name", h.pcName).put("fp", h.fp).put("addrs", new JSONArray(h.addrs)).put("eps", e));
            }
        } catch (JSONException ignored) { }
        store(c, a.toString());
    }

    /** Saves h in place of the entry with its id. */
    static void put(Context c, Hub h) {
        List<Hub> hubs = all(c);
        for (int i = 0; i < hubs.size(); i++) if (hubs.get(i).id.equals(h.id)) hubs.set(i, h);
        save(c, hubs);
    }

    static void remove(Context c, String id) {
        List<Hub> hubs = all(c);
        hubs.removeIf(h -> h.id.equals(id));
        save(c, hubs);
        states.remove(id);
        NetCache.forget(id);
        if (id.equals(last(c))) prefs(c).edit().remove("last").apply();
        Chat.forget(c, id, null);
        c.deleteSharedPreferences("newchat-" + id);
    }

    static void setLast(Context c, String id) { prefs(c).edit().putString("last", id).apply(); }
    static String last(Context c) { return prefs(c).getString("last", null); }

    // ---- HTTP ----

    static class ApiError extends IOException {
        final int code;
        /** Refused for the sign-in (missing, run out, or not this phone's): sign in again. */
        boolean signin;
        ApiError(int code, String msg) { super(msg); this.code = code; }
    }

    Net.Http open(String method, String path, int readTimeout) throws IOException { return open(method, path, readTimeout, true); }

    /** Per PC: the address that answered last, tried first. */
    private static final Map<String, String> goodAddr = new HashMap<>();

    /** Where a PC may answer: the address that did last, then the ones it says it has (its
     *  network's first, then the directory's). */
    private List<String> candidates(String v, Ep e) {
        List<String> out = new ArrayList<>();
        String last;
        synchronized (goodAddr) { last = goodAddr.get(goodKey(v)); }
        List<String> all = new ArrayList<>();
        all.add(last);
        all.addAll(e == null ? addrs : e.addrs);
        all.add(e == null ? host : e.host);
        all.add(e == null ? ip : e.ip);
        for (String a : all) if (a != null && !a.isEmpty() && !"null".equals(a) && !out.contains(a)) out.add(a);
        // On mobile data the PC's home-network addresses can't answer (and Tailscale's only with it
        // up): the public ones first, so they don't wait behind them (Addr.order).
        return Addr.order(out, Net.onMobileData(), Net.localUp());
    }

    /** goodAddr's key: per PC and per network of the phone (the home Wi-Fi's address is no use on 4G). */
    private String goodKey(String v) { return id + "/" + v + "@" + Net.network(); }

    /** No address of a PC could be reached because this phone's network has no IPv6. */
    private static final class NoV6 extends IOException {
        NoV6(IOException last) { super(last.getMessage(), last); }
    }

    /** A connection to PC v ("" = the paired one): its addresses in order, each pinned to its
     *  key. No headers yet. */
    private Net.Http connect(String v, String method, String path, int readTimeout, int connect) throws IOException {
        return connect(v, method, path, readTimeout, connect, connect);
    }

    /** As above; first: the connect timeout for the address that answered last (a lost SYN on
     *  a mobile network is resent after 1 s, then 3: 3 s gave up on the second loss). A connection
     *  kept from an earlier call to the same PC is used when there is one (Wire): no new TCP and
     *  TLS handshakes, which cost a second or more on 3G/4G. */
    private Net.Http connect(String v, String method, String path, int readTimeout, int first, int connect) throws IOException {
        Net.watch(Ui.app);
        Ep e = ep(v);
        String pin = e == null ? fp : e.fp;
        // Only ever pinned: a PC without a key in the directory isn't reached.
        // (A screenshot build's hub is plain HTTP on loopback: Rig.)
        if ((pin == null || pin.isEmpty()) && !Rig.on()) throw new IOException("This PC has no key in your account's list of PCs.");
        Wire.Opener fresh = () -> dial(v, e, pin, readTimeout, first, connect);
        Wire.Conn kept = Wire.take(pin);
        if (kept != null) {
            try {
                kept.s.setSoTimeout(readTimeout);
                return new Net.Http(kept, method, path, true, true, fresh);
            } catch (IOException x) {
                kept.close();
            }
        }
        return new Net.Http(fresh.open(), method, path, true, false, fresh);
    }

    /** A new connection to PC v: its addresses staggered, each pinned to its key. */
    private Wire.Conn dial(String v, Ep e, String pin, int readTimeout, int first, int connect) throws IOException {
        int p = e == null ? port : e.port;
        List<String> all = candidates(v, e);
        final boolean[] noV6 = { false };
        Object[] got;
        try {
            // Its addresses staggered (Race): one that doesn't answer doesn't hold up the next.
            got = Race.first(all.size(), STAGGER, Ui.pool, i -> {
                String addr = all.get(i);
                Object[] hp = Addr.hostPort(addr, p);
                try {
                    return new Object[] { Net.conn((String) hp[0], (Integer) hp[1], pin, readTimeout, i == 0 ? first : connect), addr };
                } catch (Net.Refused | Net.WrongKey x) {
                    // Refused: no other address can change it. WrongKey: another device answers
                    // there now (a stale address): nothing was sent to it.
                    throw x;
                } catch (IOException x) {
                    String m = String.valueOf(x.getMessage());
                    if (((String) hp[0]).contains(":") && (m.contains("ENETUNREACH") || m.contains("unreachable"))) {
                        synchronized (noV6) { noV6[0] = true; }
                    }
                    throw x;
                }
            }, w -> ((Wire.Conn) w[0]).close());
        } catch (Race.Lost lost) {
            IOException last = lost.errors.isEmpty() ? new IOException("no address") : lost.errors.get(lost.errors.size() - 1);
            for (IOException x : lost.errors) if (x instanceof Net.Refused) throw x;
            boolean v6;
            synchronized (noV6) { v6 = noV6[0]; }
            if (v6 && !(last instanceof Net.WrongKey)) throw new NoV6(last);
            throw last;
        }
        synchronized (goodAddr) { goodAddr.put(goodKey(v), (String) got[1]); }
        return (Wire.Conn) got[0];
    }

    /** How long an address gets to connect before the next one is tried beside it: a PC on the
     *  same network answers in a few ms, one over the internet well within this. */
    private static final long STAGGER = 700;

    /** auth false: no token (GET /app.apk needs none on the PC's network). Only ever through
     *  Net: TLS to the PC's pinned key. The PC in use first; when it can't be reached the
     *  others are tried (Route decides the order, and when the PC in use changes). Nothing was
     *  sent to a PC that couldn't be reached (or answered with another key), so this is safe
     *  for every call. The connection's pc says which PC took it. */
    Net.Http open(String method, String path, int readTimeout, boolean auth) throws IOException {
        return open(method, path, readTimeout, auth, false);
    }

    /** stick: only the PC in use, unless Route is leaving it (the events long-poll). */
    Net.Http open(String method, String path, int readTimeout, boolean auth, boolean stick) throws IOException {
        sync();
        Route r = route();
        String cur = via();
        probeHome(r);
        // The first PC is "": not again under its mesh id, should the directory list it twice.
        List<String> all = endpoints();
        all.removeIf(v -> !v.isEmpty() && v.equals(pid) && !v.equals(cur));
        List<String> order = r.order(all, stick, System.currentTimeMillis());
        // Persons, Collector, Routine: the PC with the tab's data first (Route.tabOrder).
        Route.Tab tab = Route.tabOf(path);
        String dataPc = tab == null ? null : tabPc(tab);
        if (tab != null) order = Route.tabOrder(all, dataPc, order);
        boolean dataOff = false; // the tab's PC was tried and couldn't be reached
        IOException last = null;
        boolean noV6 = false; // an IPv6 address was unreachable from this phone's network
        for (String v : order) {
            // Not another PC's empty tab, nor a change landing there: only a PC that gives the tab's data.
            if (dataOff && !reachesData(tab, v)) continue;
            boolean several = order.size() > 1 || candidates(v, ep(v)).size() > 1;
            int connect = several ? 3_000 : 8_000;
            // The PC in use, at the address that answered last: the most likely to answer, so
            // it gets the time a slow network needs.
            int first = v.equals(cur) ? Math.max(connect, 6_000) : connect;
            try {
                Net.Http c = connect(v, method, path, readTimeout, first, connect);
                if (auth) {
                    authorize(c);
                    c.header("X-Harbor-Ids", "global");
                }
                c.header("Accept", "application/json");
                c.pc = v;
                if (v.equals(cur)) movedWhy = null;
                if (r.reached(v, System.currentTimeMillis())) saveVia(v);
                return c;
            } catch (NoV6 x) {
                noV6 = true;
                last = (IOException) x.getCause();
                r.failed(v, false, System.currentTimeMillis());
                if (v.equals(dataPc)) dataOff = true;
            } catch (IOException x) {
                last = x;
                r.failed(v, "harbor".equals(down(x)), System.currentTimeMillis());
                if (v.equals(cur)) movedWhy = downNote(v, x);
                if (v.equals(dataPc)) dataOff = true;
            }
        }
        // The tab says where its data is (the PC that answered instead has none).
        if (dataOff) throw new TabOff(labelOn(dataPc) + " is off or out of reach. " + tabName(tab) + " is on it.");
        if (noV6 && !(last instanceof ApiError) && !(last instanceof Net.WrongKey) && !(last instanceof Net.Refused))
            throw new Net.Refused("Can't reach the PC. This phone's network has no IPv6, so away from home your PCs can only be reached on your home Wi-Fi (or a network with IPv6).");
        throw last != null ? last : new IOException("no address");
    }

    /** Away from the workspace's first PC: now and then (Route.probeDue) a quiet call to it in
     *  the background, never in the way of the user's; calls go back once it answers reliably. */
    private void probeHome(Route r) {
        if (!r.probeDue(System.currentTimeMillis())) return;
        Ui.pool.execute(() -> {
            boolean answered;
            try {
                Net.Http c = connect("", "GET", "/v1/app", 10_000, 6_000, 3_000);
                try {
                    authorize(c);
                    c.header("Accept", "application/json");
                    answered = c.code() > 0; // any answer: Harbor runs there and the way works
                } finally {
                    c.close();
                }
            } catch (IOException e) {
                answered = false;
            }
            if (r.probed(answered, System.currentTimeMillis())) saveVia("");
        });
    }

    /** The headers that say who calls: the account's Harbor token (every PC of the workspace
     *  checks it), the phone's name and its app's version. */
    private void authorize(Net.Http c) {
        // Hub: a paired PC (Pair, id pc:…) knows this phone by its key and gets no token; a
        // workspace's PCs (Hub's own account service, Account.on) get the account's. X-Hub says
        // it's Hub's app, so a Harbor PC reached by mistake can tell.
        String tok = Ui.app == null || id.startsWith(Pair.ID) ? "" : Account.token(Ui.app);
        if (!tok.isEmpty()) c.header("Authorization", "Bearer " + tok);
        if (Pair.ON) c.header("X-Hub", "1");
        c.header("X-Harbor-Device", deviceName());
        c.header("X-Harbor-App", String.valueOf(appCode()));
        c.header("X-Harbor-Platform", platform());
    }

    private static String platform;

    /** What this phone is, for the PCs (X-Harbor-Platform), worked out once per process:
     *  "Samsung SM-A135M, Android 12 (SDK 31), ABIs armeabi-v7a, armeabi". */
    static String platform() {
        if (platform == null) {
            String make = android.os.Build.MANUFACTURER == null || android.os.Build.MANUFACTURER.isEmpty() ? ""
                    : android.os.Build.MANUFACTURER.substring(0, 1).toUpperCase() + android.os.Build.MANUFACTURER.substring(1);
            platform = (make + " " + android.os.Build.MODEL).trim() + ", Android " + android.os.Build.VERSION.RELEASE
                    + " (SDK " + android.os.Build.VERSION.SDK_INT + "), ABIs " + String.join(", ", android.os.Build.SUPPORTED_ABIS);
        }
        return platform.replaceAll("[\\r\\n]", " ");
    }

    /** One background ping (Alive): the PC calls go to first, then the others, until one takes
     *  it; the mesh tells the rest. */
    void alive() throws IOException { alive(0); }

    /** A ping that also takes PC's notifications (Notes), waiting up to waitMs for one
     *  (Listen's instant mode, the short burst after leaving the app); 0: answer at once. */
    void alive(int waitMs) throws IOException {
        sync();
        List<String> order = new ArrayList<>();
        order.add(via());
        for (String v : endpoints()) if (!order.contains(v)) order.add(v);
        IOException last = null;
        for (String v : order) {
            try {
                Net.Http c = connect(v, "POST", "/v1/alive", 15_000 + waitMs, 5_000);
                authorize(c);
                JSONObject r = send(c, new JSONObject().put("since", Ui.app == null ? 0 : Notes.since(Ui.app, this, v)).put("wait_ms", waitMs)
                        .put("kinds", new JSONArray(java.util.Arrays.asList(Notes.KINDS))));
                if (Ui.app != null) Notes.take(Ui.app, this, v, r);
                return;
            } catch (IOException x) {
                last = x;
                if (x instanceof ApiError && ((ApiError) x).signin) break;
            } catch (JSONException x) {
                last = new IOException(x);
            }
        }
        if (last != null) throw last;
    }

    /** Sends a JSON body on c and reads the JSON answer. */
    private static JSONObject send(Net.Http c, JSONObject body) throws IOException {
        try {
            byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
            c.header("Content-Type", "application/json");
            try (OutputStream o = c.body(b.length)) { o.write(b); }
            return reply(c);
        } finally {
            c.close();
        }
    }

    /** The PCs this entry reaches: "" (the first), then the workspace's others. */
    List<String> endpoints() {
        sync();
        List<String> out = new ArrayList<>();
        out.add("");
        synchronized (eps) { for (Ep e : eps) out.add(e.pid); }
        return out;
    }

    /** The name of PC v ("" = the first one). */
    String labelOn(String v) {
        Ep e = ep(v);
        return e != null ? e.label() : pcName == null || pcName.isEmpty() ? label() : pcName;
    }

    /** A call to PC v itself ("" = the paired one), not to whichever PC calls go to now: what
     *  that PC holds for this phone (Inbox). Its addresses in the usual order, pinned the same. */
    Net.Http openOn(String v, String method, String path, int readTimeout) throws IOException {
        sync();
        Ep e = ep(v);
        if (!v.isEmpty() && e == null) throw new IOException("no such PC");
        Net.Http c;
        try {
            c = connect(v, method, path, readTimeout, 3_000);
        } catch (NoV6 x) {
            throw (IOException) x.getCause();
        }
        authorize(c);
        c.header("Accept", "application/json");
        return c;
    }

    /** A JSON call to PC v itself (see openOn). */
    JSONObject callOn(String v, String method, String path, JSONObject body) throws IOException {
        boolean w = !"GET".equals(method);
        if (w) writes.incrementAndGet();
        try {
            return callOn2(v, method, path, body);
        } finally {
            if (w) writes.decrementAndGet();
        }
    }

    private JSONObject callOn2(String v, String method, String path, JSONObject body) throws IOException {
        Net.Http c = openOn(v, method, path, TIMEOUT);
        try {
            if (body != null) {
                byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
                c.header("Content-Type", "application/json");
                try (OutputStream o = c.body(b.length)) { o.write(b); }
            }
            return reply(c);
        } finally {
            c.close();
        }
    }

    /** After a state: the workspace's PCs as this one sees them (GET /v1/hubs: addresses on
     *  the local network, fresher than the directory's), at most every 10 minutes (30 s while
     *  one it lists online is missing here). */
    void learn(JSONObject st) {
        if (st == null) return;
        // The first PC's addresses as it says them now (it answered with its pinned key).
        if (via().isEmpty() && !fp.isEmpty() && fp.equals(Addr.fp(st.optString("hub_fp")))) {
            List<String> now = new ArrayList<>();
            strings(st.optJSONArray("hub_addrs"), now);
            if (!now.isEmpty() && !now.equals(addrs)) { addrs.clear(); addrs.addAll(now); persist(); }
        }
        if (!st.optBoolean("mesh")) return;
        String here = st.optString("hub_id", "");
        if (via().isEmpty() && pid.isEmpty() && !here.isEmpty()) { pid = here; persist(); }
        JSONArray hs = st.optJSONArray("hubs");
        boolean missing = false;
        if (hs != null) for (int i = 0; i < hs.length(); i++) {
            JSONObject o = hs.optJSONObject(i);
            String p = o == null ? "" : o.optString("id");
            if (o != null && o.optBoolean("online") && !p.equals(pid) && ep(p) == null) missing = true;
        }
        long now = System.currentTimeMillis();
        synchronized (askedHubs) {
            Long t = askedHubs.get(id);
            if (t != null && now - t < (missing ? 30_000 : 600_000)) return;
            askedHubs.put(id, now);
        }
        try {
            JSONArray a = get("/v1/hubs").optJSONArray("hubs");
            if (a == null) return;
            boolean changed = false;
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                String p = o.optString("id");
                // A PC whose phone access is off would drop the phone: never fail over to it.
                if (!o.optBoolean("phones", true)) { if (eps.removeIf(e -> e.pid.equals(p))) changed = true; continue; }
                String key = Addr.fp(o.optString("fp"));
                if (key == null || p.isEmpty() || key.equals(fp) || p.equals(pid)) continue;
                List<String> where = new ArrayList<>();
                strings(o.optJSONArray("addrs"), where);
                Ep e = ep(p);
                if (e == null) {
                    e = new Ep(p, o.optString("name"), o.optString("host"), o.optString("ip"), o.optInt("port"), "");
                    e.fp = key;
                    e.addrs.addAll(where);
                    eps.add(e);
                    changed = true;
                } else if (key.equals(e.fp) && !where.equals(e.addrs) && !where.isEmpty()) {
                    e.addrs.clear();
                    e.addrs.addAll(where);
                    e.port = o.optInt("port", e.port);
                    changed = true;
                }
            }
            if (changed) persist();
        } catch (Exception ignored) { }
    }

    /** Saves this hub's endpoints (kept encrypted). */
    private void persist() {
        if (Ui.app == null) return;
        synchronized (Hub.class) {
            List<Hub> hubs = all(Ui.app);
            for (int i = 0; i < hubs.size(); i++) if (hubs.get(i).id.equals(id)) hubs.set(i, this);
            save(Ui.app, hubs);
        }
    }

    /** This app's versionCode (the PCs show it, and tell when it's out of date). */
    static long appCode() {
        return Ui.app == null ? 0 : Settings.myCode(Ui.app);
    }

    /** What the PC calls this phone (typing lines, Settings › Phones): the name the user gave
     *  it ("Galaxy A13"), else the model ("SM-A135M"). */
    static String deviceName() {
        String n = null;
        try { n = android.provider.Settings.Global.getString(Ui.app.getContentResolver(), "device_name"); } catch (Exception ignored) { }
        if (n == null || n.trim().isEmpty()) n = android.os.Build.MODEL;
        return n.replaceAll("[\\r\\n]", " ").trim();
    }

    JSONObject get(String path) throws IOException { return call("GET", path, null, TIMEOUT); }

    JSONObject call(String method, String path, JSONObject body) throws IOException { return call(method, path, body, TIMEOUT); }

    JSONObject call(String method, String path, JSONObject body, int readTimeout) throws IOException {
        try {
            return call1(method, path, body, readTimeout);
        } catch (ApiError e) {
            throw e;
        } catch (IOException e) {
            // A read is asked again (a blip on the way is the usual cause; Route sends it to
            // another PC when the one in use keeps failing); a write may have reached the PC, so not.
            if (!"GET".equals(method)) throw e;
            try { Thread.sleep(300); } catch (InterruptedException x) { throw e; }
            return call1(method, path, body, readTimeout);
        }
    }

    /** Tries a send makes before it says it failed, at least; and how long it keeps trying when the
     *  PC doesn't answer (its Hub restarting takes a few seconds: a send then waits for it rather
     *  than failing after a second). */
    static final int SEND_TRIES = 3;
    static final long SEND_PATIENCE_MS = 20_000;

    /** POST /v1/chats/{chat}/send with a body that carries its `client_id`: the PC runs a
     *  repeat of it once (ts once.ts), so a send whose answer didn't come back is simply sent
     *  again, and Route may take it to another PC of the workspace when the one in use keeps
     *  failing. The PC answers a send at once (a copy's home PC within seconds): 15 s without an
     *  answer means the way dropped it. An answer from the PC (an error) isn't tried again. */
    JSONObject send(String chat, JSONObject body) throws IOException {
        IOException last = null;
        long start = System.currentTimeMillis();
        for (int i = 0; i < SEND_TRIES || System.currentTimeMillis() - start < SEND_PATIENCE_MS; i++) {
            if (i > 0) {
                try { Thread.sleep(Math.min(400L * i, 2_500)); } catch (InterruptedException x) { break; }
            }
            try {
                return call1("POST", "/v1/chats/" + chat + "/send", body, 15_000);
            } catch (ApiError e) {
                throw e;
            } catch (IOException e) {
                last = e;
                if (e instanceof Net.WrongKey) break; // a wrong PC answered: waiting won't change it
            }
        }
        throw last != null ? last : new IOException("not sent");
    }

    // ---- one PC's tabs (Route.Tab: Persons, Collector, Routine) ----

    /** Per tab, the PC whose data this phone uses (Route.tabOrder), kept per workspace; absent until one answered. */
    private final Map<String, String> tabPcs = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.Set<String> tabRead = java.util.concurrent.ConcurrentHashMap.newKeySet();
    /** Per tab, when the other PCs were last asked for its data (otherTab). */
    private final Map<String, Long> tabLooked = new java.util.concurrent.ConcurrentHashMap<>();
    /** Per tab and PC, whether that PC gave the tab's data while its own PC was out of reach, and until when that
     *  holds (reachesData): {1 or 0, until}. */
    private final Map<String, long[]> tabReach = new java.util.concurrent.ConcurrentHashMap<>();

    /** Its key in the prefs ("persons_pc:<workspace>", as Persons' was before Collector and Routine had one). */
    private String tabKey(Route.Tab t) {
        return t.id + "_pc:" + id;
    }

    String tabPc(Route.Tab t) {
        if (!tabRead.contains(t.id) && Ui.app != null) {
            String v = prefs(Ui.app).getString(tabKey(t), null);
            if (v != null) tabPcs.put(t.id, v);
            tabRead.add(t.id);
        }
        return tabPcs.get(t.id);
    }

    /** Whether a tab's answer to `path` says the PC has its data: Persons' state by its people, a tab's light call by
     *  its count (Route.Tab field); null: this answer doesn't say (another call, a state still loading, an older Hub). */
    static Boolean hasData(Route.Tab t, String path, JSONObject r) {
        if (r == null) return null;
        String p = path.indexOf('?') < 0 ? path : path.substring(0, path.indexOf('?'));
        if (t == Route.PERSONS && p.equals("/v1/persons/state")) {
            if (r.optBoolean("loading")) return null;
            JSONArray people = r.optJSONArray("people");
            return people == null ? null : people.length() > 0;
        }
        if (p.equals(t.probePath()) && r.opt(t.field) instanceof Number) return r.optInt(t.field) > 0;
        return null;
    }

    /** A tab's answer from PC v: with data and no other PC of the workspace known for it, v is the tab's PC from now on
     *  (a PC known to have it stays, though another passing its calls on answers with the same); with none from the
     *  one kept (its data moved away or was cleared), none is known again. */
    private void sawTab(Route.Tab t, String v, Boolean has) {
        if (has == null) return;
        String was = tabPc(t);
        String next;
        if (has) {
            if (v.equals(was) || (was != null && endpoints().contains(was))) return;
            next = v;
        } else {
            if (!v.equals(was)) return;
            next = null;
        }
        if (next == null) tabPcs.remove(t.id);
        else tabPcs.put(t.id, next);
        if (Ui.app == null) return;
        SharedPreferences.Editor e = prefs(Ui.app).edit();
        if (next == null) e.remove(tabKey(t));
        else e.putString(tabKey(t), next);
        e.apply();
    }

    /** When PC v answered a tab's `path` with no data and no PC is known to have it: the answer of another PC of the
     *  workspace with data, which is the tab's PC from then on (sawTab). A PC whose tab is empty passes its calls on
     *  itself (tabrelay.ts), an older Hub doesn't. At most once a minute per tab; null: none. */
    private JSONObject otherTab(Route.Tab t, String v, String path, JSONObject r) {
        if (!Boolean.FALSE.equals(hasData(t, path, r)) || tabPc(t) != null) return null;
        long now = System.currentTimeMillis();
        Long was = tabLooked.get(t.id);
        if (was != null && now - was < 60_000) return null;
        tabLooked.put(t.id, now);
        for (String e : endpoints()) {
            if (e.equals(v) || (!e.isEmpty() && e.equals(pid))) continue;
            try {
                JSONObject s = callOn(e, "GET", path, null);
                if (Boolean.TRUE.equals(hasData(t, path, s))) {
                    sawTab(t, e, true);
                    return s;
                }
            } catch (IOException x) {
                // off, out of reach or an older Hub: the next one
            }
        }
        return null;
    }

    /** The tab's PC is out of reach: whether PC v, which answered instead, gives the tab's data (passing its calls on
     *  to that PC over the mesh, or having it itself): its light call says so. Kept 20 s. */
    private boolean reachesData(Route.Tab t, String v) {
        String k = t.id + "\n" + v;
        long now = System.currentTimeMillis();
        long[] was = tabReach.get(k);
        if (was != null && was[1] > now) return was[0] == 1;
        boolean yes;
        try {
            JSONObject r = callOn(v, "GET", t.probePath(), null);
            yes = r.optInt(t.field, 0) > 0;
        } catch (IOException e) {
            yes = false;
        }
        tabReach.put(k, new long[] { yes ? 1 : 0, now + 20_000 });
        return yes;
    }

    /** A tab's call while the PC with its data is off or out of reach, and the PC that answered instead has none: said
     *  as such (the tab shows it), not an empty tab, and nothing sent there lands on the wrong PC. */
    static final class TabOff extends IOException {
        TabOff(String msg) { super(msg); }
    }

    private static String tabName(Route.Tab t) {
        return Character.toUpperCase(t.id.charAt(0)) + t.id.substring(1);
    }

    /** Writes to a PC under way (a send, an upload, a change): a live update waits for them
     *  (Swap), so none is cut off halfway. */
    static final java.util.concurrent.atomic.AtomicInteger writes = new java.util.concurrent.atomic.AtomicInteger();

    private JSONObject call1(String method, String path, JSONObject body, int readTimeout) throws IOException {
        boolean w = !"GET".equals(method);
        if (w) writes.incrementAndGet();
        try {
            return call2(method, path, body, readTimeout);
        } finally {
            if (w) writes.decrementAndGet();
        }
    }

    private JSONObject call2(String method, String path, JSONObject body, int readTimeout) throws IOException {
        Net.Http c = open(method, path, readTimeout);
        String v = c.pc;
        try {
            if (body != null) {
                byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
                c.header("Content-Type", "application/json");
                try (OutputStream o = c.body(b.length)) { o.write(b); }
            }
            JSONObject r = "GET".equals(method) && body == null && NetCache.wanted(path) ? cached(c, path) : reply(c);
            good(v);
            Route.Tab tab = "GET".equals(method) ? Route.tabOf(path) : null;
            if (tab != null) {
                sawTab(tab, v, hasData(tab, path, r));
                JSONObject other = otherTab(tab, v, path, r);
                if (other != null) r = other;
            }
            return r;
        } catch (IOException e) {
            failed(v, e); // dropped after connecting (an ApiError is an answer)
            throw e;
        } finally {
            c.close();
        }
    }

    /** POST /v1/transcribe: a phrase or a whole dictation (WAV, 16 kHz mono) for the PC the hub
     *  picks (Voice). `cleanup=0`: the raw words, cleaned up once at the end instead; `commands=1`:
     *  the spoken commands taken out (`send` when it ended with one). →
     *  {text, raw?, host?, send?}; 409 (ApiError) while the PC's model downloads. */
    JSONObject transcribe(byte[] wav, String lang, boolean raw, int timeout) throws IOException {
        Net.Http c = open("POST", "/v1/transcribe?lang=" + URLEncoder.encode(lang == null ? "" : lang, "UTF-8") + (raw ? "&cleanup=0&commands=1" : ""), timeout);
        try {
            c.header("Content-Type", "audio/wav");
            try (OutputStream o = c.body(wav.length)) { o.write(wav); }
            return reply(c);
        } finally {
            c.close();
        }
    }

    /** Streams a file to POST /v1/upload; returns {id, path}. */
    JSONObject upload(String name, String chat, InputStream in, long len) throws IOException {
        String q = "/v1/upload?name=" + URLEncoder.encode(name, "UTF-8") + (chat == null ? "" : "&chat=" + URLEncoder.encode(chat, "UTF-8"));
        writes.incrementAndGet();
        Net.Http c;
        try {
            c = open("POST", q, 120_000);
        } catch (IOException | RuntimeException e) {
            writes.decrementAndGet();
            throw e;
        }
        try {
            c.header("Content-Type", "application/octet-stream");
            try (OutputStream o = c.body(len)) {
                byte[] buf = new byte[1 << 16];
                long left = len;
                for (int n; left > 0 && (n = in.read(buf, 0, (int) Math.min(buf.length, left))) > 0; left -= n) o.write(buf, 0, n);
                if (left > 0) throw new IOException("the file ended early");
            }
            return reply(c);
        } finally {
            c.close();
            writes.decrementAndGet();
        }
    }

    JSONObject state() throws IOException {
        JSONObject s = get("/v1/state");
        states.put(id, s);
        learn(s);
        return s;
    }

    /** GET /v1/state of PC v itself ("" the first), quickly: whether it answers and what it lets
     *  this account do (`guest`), for the PCs offered when another workspace's are off (Away). */
    JSONObject stateOn(String v) throws IOException {
        Net.Http c = openOn(v, "GET", "/v1/state", 12_000);
        try {
            c.header("X-Harbor-Ids", "global");
            return reply(c);
        } finally {
            c.close();
        }
    }

    /** Calls go to PC v from now on ("" the first): the user picked it, or it was the one that
     *  answered when the phone moved here from a workspace whose PCs are off. */
    void use(String v) {
        if (v == null || (!v.isEmpty() && ep(v) == null)) return;
        route().reset(v);
        saveVia(v);
    }

    /** A GET's answer through NetCache: the last one's ETag goes with it, a 304 is that answer
     *  again, a new one is kept for next time. */
    private JSONObject cached(Net.Http c, String path) throws IOException {
        NetCache.Hit was = NetCache.get(id, path);
        if (was != null && !was.tag.isEmpty()) c.header("If-None-Match", was.tag);
        int code = c.code();
        if (code == 304 && was != null) {
            read(c.in());
            try {
                return new JSONObject(was.body);
            } catch (JSONException e) {
                throw new IOException("bad reply from the PC");
            }
        }
        if (c.length() > MAX_REPLY) throw new IOException(TOO_BIG);
        String text = read(c.in());
        if (code >= 400) throw error(c, code, text);
        if (text.trim().isEmpty()) return new JSONObject();
        JSONObject r;
        try {
            r = new JSONObject(text);
        } catch (JSONException e) {
            throw new IOException("bad reply from the PC");
        }
        String tag = c.etag();
        if (code == 200 && (tag != null || NetCache.disk(path) != null)) NetCache.put(id, path, tag, text);
        return r;
    }

    private static JSONObject reply(Net.Http c) throws IOException {
        int code = c.code();
        if (c.length() > MAX_REPLY) throw new IOException(TOO_BIG);
        String body = read(c.in());
        if (code >= 400) throw error(c, code, body);
        if (body.trim().isEmpty()) return new JSONObject();
        try {
            return new JSONObject(body);
        } catch (JSONException e) {
            throw new IOException("bad reply from the PC");
        }
    }

    private static final String TOO_BIG = "The PC's answer is too big for the phone.";

    /** The error an answer stands for. A 401: the sign-in is missing, ran out or isn't this
     *  phone's (signin: a new token may fix it, else sign in again); a 403: this PC's workspace
     *  doesn't take this account (removed, or another workspace). */
    static ApiError error(Net.Http c, int code, String body) {
        JSONObject j = null;
        try { j = new JSONObject(body); } catch (JSONException ignored) { }
        String msg = j == null ? null : j.optString("error", null);
        ApiError e = new ApiError(code, msg != null ? msg : code == 401 ? (!Account.on() ? "This PC doesn't know this phone any more: pair it again (Hub on the PC › Settings › Phones)." : "This PC refused the sign-in or the pairing. Sign in again, or pair the phone again.") : "HTTP " + code);
        if (code == 401) {
            e.signin = true;
            if (Ui.app != null) Account.renewSoon(Ui.app);
        }
        return e;
    }

    /** Reads an error answer's body (for Base's long-poll, which reads answers itself). */
    static ApiError error(Net.Http c, int code) {
        String body = "";
        try { if (c.length() >= 0 && c.length() < 65536) body = read(c.in()); } catch (IOException ignored) { }
        return error(c, code, body);
    }

    static String read(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[1 << 14];
        try (InputStream i = in) {
            for (int n; (n = i.read(buf)) > 0; ) {
                if (b.size() + n > MAX_REPLY) throw new IOException(TOO_BIG);
                b.write(buf, 0, n);
            }
        }
        return b.toString("UTF-8");
    }

    /** A short human message for any failure. */
    static String why(Throwable e) {
        if (e instanceof ApiError || e instanceof Net.Refused || e instanceof Net.WrongKey) return e.getMessage();
        if (e instanceof UnknownHostException) return "Can't find the PC on this network.";
        if (e instanceof ConnectException || e instanceof java.net.NoRouteToHostException)
            return "The PC isn't answering. Is Hub open there, and this phone on the same network?";
        if (e instanceof javax.net.ssl.SSLException) return "Couldn't set up the encrypted connection to the PC: " + e.getMessage();
        if (e instanceof SocketTimeoutException) return "The PC took too long to answer.";
        if (e instanceof FileNotFoundException) return "Not found";
        String m = e.getMessage();
        // The PC closed the connection mid-request (Harbor quit, phone access off, network change).
        if (e instanceof java.net.SocketException || e instanceof java.io.EOFException
                || e instanceof java.net.ProtocolException || (m != null && m.contains("unexpected end of stream")))
            return "Lost the connection to the PC. Retrying…";
        return m == null || m.isEmpty() ? e.getClass().getSimpleName() : m;
    }

    // ---- small JSON helpers shared by the screens ----

    static JSONObject chat(JSONObject state, String id) {
        JSONArray a = state == null ? null : state.optJSONArray("chats");
        if (a != null) for (int i = 0; i < a.length(); i++) {
            JSONObject c = a.optJSONObject(i);
            if (c != null && (id.equals(c.optString("id")) || id.equals(c.optString("gid")))) return c;
        }
        return null;
    }

    /** Ids are numbers on the wire (projects, chats); the app keeps them as strings. */
    static Object num(String id) {
        try { return Long.parseLong(id); } catch (NumberFormatException e) { return id; }
    }

    /** queued may be a count or a flag. */
    static int queued(JSONObject chat) {
        Object v = chat.opt("queued");
        if (v instanceof Number) return ((Number) v).intValue();
        if (v instanceof Boolean) return (Boolean) v ? 1 : 0;
        return 0;
    }

    /** An option list entry that is either "id" or {id, label}. */
    static String optId(Object o) { return o instanceof JSONObject ? ((JSONObject) o).optString("id") : String.valueOf(o); }
    static String optLabel(Object o) {
        if (o instanceof JSONObject) {
            JSONObject j = (JSONObject) o;
            String l = j.optString("label", "");
            return l.isEmpty() ? j.optString("id") : l;
        }
        return String.valueOf(o);
    }

    /** Label of the entry with this id in an option list, else the id itself. */
    static String labelOf(JSONArray list, String id) {
        if (list != null) for (int i = 0; i < list.length(); i++) {
            Object o = list.opt(i);
            if (optId(o).equals(id)) return optLabel(o);
        }
        return id;
    }
}
