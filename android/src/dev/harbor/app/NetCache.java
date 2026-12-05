package dev.harbor.app;

import android.content.Context;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/** The last answer to a GET per PC and path, with the ETag the PC gave it (http.ts Keep): the next
 *  GET says `If-None-Match` and an unchanged answer comes back as a 304 with no body (on 3G/4G
 *  `/v1/state` is 1.3 MB, 60 KB gzipped, every time the chat list is read again).
 *
 *  The lists a screen opens on (the chat list's `/v1/state`, Persons' state, a person's chat) are
 *  also kept on this phone's disk (app-private, not backed up), so after the app was closed a screen
 *  shows them at once (last()) while it asks the PC; they're replaced as soon as it answers. */
final class NetCache {
    private NetCache() { }

    static final class Hit {
        final String tag, body;
        Hit(String tag, String body) { this.tag = tag; this.body = body; }
    }

    /** Biggest answer kept, and all of them together (characters). */
    private static final int MAX_ONE = 4 << 20, MAX_ALL = 8 << 20;
    /** Persons' chats kept on disk at most. */
    private static final int MAX_CHATS_ON_DISK = 40;
    /** Collector's lead details kept on disk at most (a few KB each). */
    private static final int MAX_CREATORS_ON_DISK = 400;

    private static final LinkedHashMap<String, Hit> mem = new LinkedHashMap<>(32, 0.75f, true);
    private static long chars;

    /** A GET whose answer is worth an ETag: not the long-polls (they answer when something changed). */
    static boolean wanted(String path) {
        // (have=: Collector's list, what changed since the one the phone has: CollectorSync keeps the whole one)
        return path != null && !path.startsWith("/v1/events") && !path.contains("rev=") && !path.contains("wait") && !path.contains("have=")
                && !path.startsWith("/v1/collector/avatar")
                && !path.startsWith("/phone/") && !path.startsWith("/v1/image") && !path.startsWith("/v1/media")
                && !path.startsWith("/v1/file");
    }

    /** What's kept on disk for path: "state", "persons", "chat" (a person's newest page), "collector" (Collector's
     *  list, CollectorSync), "creator" (a lead's detail); null: memory only. */
    static String disk(String path) {
        if (path.equals("/v1/state")) return "state";
        if (path.equals("/v1/collector")) return "collector";
        if (path.startsWith("/v1/collector/creator?id=") && path.indexOf('&') < 0) return "creator";
        if (path.equals("/v1/persons/state")) return "persons";
        if (path.startsWith("/v1/persons/chat/") && path.indexOf('/', "/v1/persons/chat/".length()) < 0 && !path.contains("before=")) return "chat";
        return null;
    }

    private static String key(String hub, String path) { return hub + "\n" + path; }

    /** The last answer to path from this hub (memory, else disk), or null. */
    static Hit get(String hub, String path) {
        String k = key(hub, path);
        synchronized (NetCache.class) {
            Hit h = mem.get(k);
            if (h != null) return h;
        }
        if (disk(path) == null) return null;
        Hit h = read(file(hub, path));
        if (h != null) remember(k, h);
        return h;
    }

    /** An answer that came with an ETag (tag null: none, only the disk copy is refreshed). */
    static void put(String hub, String path, String tag, String body) {
        if (body == null || body.length() > MAX_ONE) return;
        Hit h = new Hit(tag == null ? "" : tag, body);
        remember(key(hub, path), h);
        if (disk(path) != null) write(hub, path, h);
    }

    /** The last answer to path as JSON (a screen's first draw before the PC answers), or null. */
    static JSONObject last(String hub, String path) {
        Hit h = get(hub, path);
        if (h == null) return null;
        try { return new JSONObject(h.body); } catch (Exception e) { return null; }
    }

    /** Everything of a hub (it was removed, or the account changed). */
    static void forget(String hub) {
        synchronized (NetCache.class) {
            for (Iterator<Map.Entry<String, Hit>> i = mem.entrySet().iterator(); i.hasNext(); ) {
                Map.Entry<String, Hit> e = i.next();
                if (e.getKey().startsWith(hub + "\n")) { chars -= e.getValue().body.length(); i.remove(); }
            }
        }
        File d = dir();
        File[] fs = d == null ? null : d.listFiles();
        if (fs != null) for (File f : fs) if (f.getName().startsWith(safe(hub) + "-")) f.delete();
    }

    /** Everything (signed out). */
    static void clear() {
        synchronized (NetCache.class) { mem.clear(); chars = 0; }
        File d = dir();
        File[] fs = d == null ? null : d.listFiles();
        if (fs != null) for (File f : fs) f.delete();
    }

    private static void remember(String k, Hit h) {
        synchronized (NetCache.class) {
            Hit was = mem.put(k, h);
            if (was != null) chars -= was.body.length();
            chars += h.body.length();
            for (Iterator<Map.Entry<String, Hit>> i = mem.entrySet().iterator(); chars > MAX_ALL && i.hasNext(); ) {
                Map.Entry<String, Hit> e = i.next();
                if (e.getKey().equals(k)) continue;
                chars -= e.getValue().body.length();
                i.remove();
            }
        }
    }

    // ---- disk ----

    private static File dir() {
        Context c = Ui.app;
        if (c == null) return null;
        File d = new File(c.getNoBackupFilesDir(), "netcache");
        if (!d.isDirectory() && !d.mkdirs()) return null;
        return d;
    }

    private static String safe(String s) { return s.replaceAll("[^A-Za-z0-9._-]", "_"); }

    private static File file(String hub, String path) {
        File d = dir();
        if (d == null) return null;
        String kind = disk(path);
        String name = "chat".equals(kind) || "creator".equals(kind) ? kind + "-" + sha(path) : kind;
        return new File(d, safe(hub) + "-" + name);
    }

    private static String sha(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 12; i++) b.append(String.format(java.util.Locale.ROOT, "%02x", d[i] & 0xff));
            return b.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }

    private static Hit read(File f) {
        if (f == null || !f.isFile()) return null;
        try {
            String all = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
            int nl = all.indexOf('\n');
            return nl < 0 ? null : new Hit(all.substring(0, nl), all.substring(nl + 1));
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    /** Writes waiting per file (the newest wins; one writer at a time, off the UI thread). */
    private static final Map<File, Hit> pending = new HashMap<>();

    private static void write(String hub, String path, Hit h) {
        File f = file(hub, path);
        if (f == null) return;
        boolean start;
        synchronized (pending) {
            start = pending.isEmpty();
            pending.put(f, h);
        }
        if (!start) return;
        Ui.pool.execute(() -> {
            for (;;) {
                File to;
                Hit w;
                synchronized (pending) {
                    Iterator<Map.Entry<File, Hit>> i = pending.entrySet().iterator();
                    if (!i.hasNext()) return;
                    Map.Entry<File, Hit> e = i.next();
                    to = e.getKey();
                    w = e.getValue();
                    i.remove();
                }
                File tmp = new File(to.getPath() + ".tmp");
                try (FileOutputStream o = new FileOutputStream(tmp)) {
                    o.write((w.tag.replace("\n", "") + "\n").getBytes(StandardCharsets.UTF_8));
                    o.write(w.body.getBytes(StandardCharsets.UTF_8));
                } catch (IOException e) {
                    tmp.delete();
                    continue;
                }
                if (!tmp.renameTo(to)) tmp.delete();
                if (to.getName().contains("-chat-")) trim(to.getParentFile(), "-chat-", MAX_CHATS_ON_DISK);
                if (to.getName().contains("-creator-")) trim(to.getParentFile(), "-creator-", MAX_CREATORS_ON_DISK);
            }
        });
    }

    /** Files of a kind kept on disk (persons' chats, Collector's details): the most recent `max`. */
    private static void trim(File d, String kind, int max) {
        File[] fs = d == null ? null : d.listFiles((x, n) -> n.contains(kind) && !n.endsWith(".tmp"));
        if (fs == null || fs.length <= max) return;
        java.util.Arrays.sort(fs, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        for (int i = max; i < fs.length; i++) fs[i].delete();
    }
}
