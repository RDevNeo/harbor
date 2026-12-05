package dev.harbor.app;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;

/** Pictures kept on this phone's disk (its cache folder: Android may clear it when space runs out)
 *  once downloaded: Persons' avatars, attachments, stickers and emoji (their URLs name what they
 *  show, a new picture comes with a new URL) and https thumbnails. On 3G/4G a chat or the people
 *  list opens with them instead of downloading them all again after the app was closed. At most
 *  MAX_BYTES, the least recently used go first. A PC's own files (/v1/image) aren't kept: a path
 *  there may be written again with another picture. */
final class Shelf {
    private Shelf() { }

    static final long MAX_BYTES = 96L << 20;
    private static int writes;

    /** Whether a picture's URL names it for good (kept here). */
    static boolean keeps(String url) {
        return url != null && (url.startsWith("/v1/persons/") || url.startsWith("https://"));
    }

    /** The size the PC is asked for (max=) for a picture shown at most px: a few sizes only, so
     *  one download serves the places that show it about that big. */
    static int bucket(int px) {
        int b = 64;
        while (b < px && b < 2048) b *= 2;
        return b;
    }

    private static File dir() {
        if (Ui.app == null) return null;
        File d = new File(Ui.app.getCacheDir(), "pictures");
        if (!d.isDirectory() && !d.mkdirs()) return null;
        return d;
    }

    private static File file(String hub, String url) {
        File d = dir();
        if (d == null) return null;
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest((hub + "\n" + url).getBytes(StandardCharsets.UTF_8));
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 16; i++) b.append(String.format(java.util.Locale.ROOT, "%02x", h[i] & 0xff));
            return new File(d, b.toString());
        } catch (Exception e) {
            return null;
        }
    }

    /** The picture's bytes, or null. Not on the UI thread. */
    static byte[] get(String hub, String url) {
        File f = file(hub, url);
        if (f == null || !f.isFile()) return null;
        try {
            byte[] d = Files.readAllBytes(f.toPath());
            f.setLastModified(System.currentTimeMillis());
            return d.length == 0 ? null : d;
        } catch (IOException e) {
            return null;
        }
    }

    /** Keeps a picture's bytes. Not on the UI thread. */
    static void put(String hub, String url, byte[] d) {
        if (d == null || d.length == 0 || d.length > 8 << 20) return;
        File f = file(hub, url);
        if (f == null) return;
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(d);
        } catch (IOException e) {
            tmp.delete();
            return;
        }
        if (!tmp.renameTo(f)) tmp.delete();
        boolean trim;
        synchronized (Shelf.class) { trim = ++writes % 25 == 1; }
        if (trim) trim(f.getParentFile());
    }

    private static void trim(File d) {
        File[] fs = d == null ? null : d.listFiles();
        if (fs == null) return;
        long total = 0;
        for (File f : fs) total += f.length();
        if (total <= MAX_BYTES) return;
        Arrays.sort(fs, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File f : fs) {
            if (total <= MAX_BYTES * 3 / 4) break;
            total -= f.length();
            f.delete();
        }
    }
}
