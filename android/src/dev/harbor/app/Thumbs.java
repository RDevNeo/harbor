package dev.harbor.app;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Rect;
import android.util.LruCache;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.widget.ImageView;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.ref.WeakReference;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Pictures for long lists (Collector's leads): loaded only for the views on screen, newest request first, each
 *  decoded and scaled to the size it is drawn at (centre-cropped), kept in memory (an eighth of the app's heap). The PC
 *  is asked for a few sizes only (`max=`, CollectorRows.bucket: the list and a lead's detail share one download), and
 *  what came is kept on this phone's disk as it came (its cache folder, DISK_MAX, the least recently used dropped
 *  first): a lead seen once opens with its pictures at once, also on 3G/4G and after the app was closed. A view that was
 *  recycled for another row before its picture came never gets the old one, and a request whose view moved on is
 *  dropped before it downloads. prefetch() fetches the next rows' pictures before they scroll in. */
final class Thumbs {
    private Thumbs() {}

    private static final LruCache<String, Bitmap> mem = new LruCache<String, Bitmap>((int) Math.min(Runtime.getRuntime().maxMemory() / 8, 48L << 20)) {
        @Override protected int sizeOf(String k, Bitmap b) { return b.getByteCount(); }
    };
    /** Paths that had no picture lately (404): not asked again for a while. */
    private static final Map<String, Long> none = new HashMap<>();
    private static final long NONE_MS = 5 * 60_000;
    /** The pictures kept on disk, all sizes together: a few hundred MB at most. */
    static final long DISK_MAX = 256L << 20;
    private static int writes;
    private static boolean oldGone;

    /** Four downloads at once, the newest request first (the rows just scrolled to). */
    private static final ThreadPoolExecutor io = new ThreadPoolExecutor(4, 4, 30, TimeUnit.SECONDS, new LinkedBlockingDeque<Runnable>() {
        @Override public boolean offer(Runnable r) { return offerFirst(r); }
    });
    /** Prefetches: one at a time, behind what's on screen. */
    private static final ThreadPoolExecutor ahead = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingDeque<Runnable>(200) {
        @Override public boolean offer(Runnable r) { return offerFirst(r); }
    }, (r, e) -> {
        // full: the oldest ask (the far end of the queue) goes
        ((java.util.concurrent.LinkedBlockingDeque<Runnable>) e.getQueue()).pollLast();
        e.getQueue().offer(r);
    });
    static {
        io.allowCoreThreadTimeOut(true);
        ahead.allowCoreThreadTimeOut(true);
    }
    /** Downloads under way (url → its waiters run when it's on disk): one download per picture and size. */
    private static final Map<String, Object> busy = new HashMap<>();
    /** Pictures prefetched lately (not looked at again). */
    private static final LruCache<String, Boolean> asked = new LruCache<>(2000);

    /** Round (an avatar). */
    static final ViewOutlineProvider OVAL = new ViewOutlineProvider() {
        @Override public void getOutline(View v, Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); }
    };

    /** What the PC is asked for: `path` with max= the size it is shown at. */
    static String sizedUrl(String path, int w, int h) {
        return path + (path.indexOf('?') < 0 ? "?" : "&") + "max=" + CollectorRows.bucket(w, h);
    }

    /** The picture at `path` (on the PC) into `iv`, scaled and cropped to w x h pixels; nothing while it comes (the
     *  view's own background shows). Cheap to call again with the same picture (a list's rebind). */
    static void load(Activity a, Hub hub, String path, ImageView iv, int w, int h) {
        if (path == null || path.isEmpty() || hub == null || w <= 0 || h <= 0) { iv.setTag(null); iv.setImageDrawable(null); return; }
        final String key = path + "@" + w + "x" + h;
        if (key.equals(iv.getTag()) && iv.getDrawable() != null) return;
        iv.setTag(key);
        Bitmap b = mem.get(key);
        if (b != null) { iv.setImageBitmap(b); return; }
        iv.setImageDrawable(null);
        synchronized (none) {
            Long at = none.get(path);
            if (at != null && System.currentTimeMillis() - at < NONE_MS) return;
        }
        final WeakReference<ImageView> ref = new WeakReference<>(iv);
        final String url = sizedUrl(path, w, h);
        io.execute(() -> {
            ImageView v = ref.get();
            // Scrolled away (the view shows another row now) or the screen is gone: not wanted any more.
            if (v == null || !key.equals(v.getTag()) || a.isDestroyed()) return;
            Bitmap got = mem.get(key);
            try {
                if (got == null) {
                    byte[] d = bytes(hub, path, url);
                    got = d == null ? null : scaled(d, w, h);
                }
            } catch (Exception | OutOfMemoryError ignored) { }
            if (got == null) return;
            mem.put(key, got);
            final Bitmap fin = got;
            Ui.main.post(() -> {
                ImageView v2 = ref.get();
                if (v2 != null && key.equals(v2.getTag())) v2.setImageBitmap(fin);
            });
        });
    }

    /** The picture at `path` shown w x h, onto this phone's disk before it's on screen (the rows just below it, the
     *  next lead's detail). Nothing when it's there, was asked for lately or failed lately. */
    static void prefetch(Hub hub, String path, int w, int h) {
        if (path == null || path.isEmpty() || hub == null || w <= 0 || h <= 0) return;
        final String url = sizedUrl(path, w, h);
        synchronized (asked) {
            if (asked.get(url) != null) return;
            asked.put(url, Boolean.TRUE);
        }
        ahead.execute(() -> {
            try { bytes(hub, path, url); } catch (Exception | OutOfMemoryError ignored) { }
        });
    }

    /** The picture's bytes at that size: from disk, else from the PC (then kept); null when there is none. Not on the
     *  UI thread. A second ask for one being downloaded waits for it. */
    static byte[] bytes(Hub hub, String path, String url) throws Exception {
        File dir = dir();
        File f = dir == null ? null : new File(dir, sha1(url));
        if (f != null && f.isFile()) {
            byte[] d = read(f);
            if (d != null) return d;
        }
        synchronized (none) {
            Long at = none.get(path);
            if (at != null && System.currentTimeMillis() - at < NONE_MS) return null;
        }
        Object lock;
        boolean mine;
        synchronized (busy) {
            lock = busy.get(url);
            mine = lock == null;
            if (mine) busy.put(url, lock = new Object());
        }
        if (!mine) {
            synchronized (lock) {
                if (busy.get(url) == lock) lock.wait(30_000);
            }
            return f != null && f.isFile() ? read(f) : null;
        }
        try {
            byte[] d = Images.bytes(hub, url);
            if (d != null && d.length > 0 && f != null) keep(dir, f, d);
            return d;
        } catch (Hub.ApiError e) {
            if (e.code == 404) synchronized (none) { none.put(path, System.currentTimeMillis()); }
            throw e;
        } finally {
            synchronized (busy) { busy.remove(url); }
            synchronized (lock) { lock.notifyAll(); }
        }
    }

    private static File dir() {
        if (Ui.app == null) return null;
        File d = new File(Ui.app.getCacheDir(), "collector-pics");
        if (!d.isDirectory() && !d.mkdirs()) return null;
        synchronized (Thumbs.class) {
            if (!oldGone) {
                oldGone = true;
                // (before 2026-12-05 the scaled bitmaps were kept, per size drawn: the same picture several times)
                File old = new File(Ui.app.getCacheDir(), "thumbs");
                File[] fs = old.listFiles();
                if (fs != null) for (File x : fs) x.delete();
                old.delete();
            }
        }
        return d;
    }

    private static byte[] read(File f) {
        try {
            byte[] d = java.nio.file.Files.readAllBytes(f.toPath());
            f.setLastModified(System.currentTimeMillis());
            return d.length == 0 ? null : d;
        } catch (Exception e) {
            return null;
        }
    }

    private static void keep(File dir, File f, byte[] d) {
        File tmp = new File(dir, f.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(d);
        } catch (Exception e) {
            tmp.delete();
            return;
        }
        if (!tmp.renameTo(f)) { tmp.delete(); return; }
        boolean t;
        synchronized (Thumbs.class) { t = writes++ % 50 == 0; }
        if (t) trim(dir, DISK_MAX);
    }

    /** Decoded at the smallest power-of-two step that still covers w x h, then centre-cropped to exactly w x h. */
    static Bitmap scaled(byte[] d, int w, int h) {
        if (d == null || d.length == 0) return null;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(d, 0, d.length, o);
        if (o.outWidth <= 0 || o.outHeight <= 0) return null;
        int s = 1;
        while (o.outWidth / (s * 2) >= w && o.outHeight / (s * 2) >= h) s *= 2;
        BitmapFactory.Options r = new BitmapFactory.Options();
        r.inSampleSize = s;
        Bitmap src = BitmapFactory.decodeByteArray(d, 0, d.length, r);
        if (src == null) return null;
        int sw = src.getWidth(), sh = src.getHeight();
        if (sw == w && sh == h) return src;
        // The part of the source with the target's shape, from its centre.
        float k = Math.max((float) w / sw, (float) h / sh);
        int cw = Math.round(w / k), ch = Math.round(h / k);
        int cx = (sw - cw) / 2, cy = (sh - ch) / 2;
        Bitmap out = Bitmap.createBitmap(w, h, src.hasAlpha() ? Bitmap.Config.ARGB_8888 : Bitmap.Config.RGB_565);
        new Canvas(out).drawBitmap(src, new Rect(cx, cy, cx + cw, cy + ch), new Rect(0, 0, w, h), new Paint(Paint.FILTER_BITMAP_FLAG));
        src.recycle();
        return out;
    }

    static void save(File dir, File f, Bitmap b) {
        try {
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            File tmp = new File(dir, f.getName() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { b.compress(Bitmap.CompressFormat.JPEG, 88, out); }
            if (!tmp.renameTo(f)) tmp.delete();
        } catch (Exception ignored) { }
    }

    /** A disk cache over `max` back to three quarters of it, the least recently used first. */
    static synchronized void trim(File dir, long max) {
        File[] fs = dir.listFiles();
        if (fs == null) return;
        long total = 0;
        for (File x : fs) total += x.length();
        if (total <= max) return;
        java.util.Arrays.sort(fs, (x, y) -> Long.compare(x.lastModified(), y.lastModified()));
        for (File x : fs) {
            if (total <= max * 3 / 4) break;
            total -= x.length();
            x.delete();
        }
    }

    static String sha1(String s) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-1").digest(s.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 12; i++) b.append(String.format("%02x", h[i]));
            return b.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }
}
