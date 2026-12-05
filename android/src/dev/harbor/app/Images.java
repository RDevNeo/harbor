package dev.harbor.app;

import android.app.Activity;
import android.app.Application;
import android.app.Dialog;
import android.content.ContentResolver;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.LruCache;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Images in a chat: thumbnails the hub serves (/v1/image?…&max=512, with the token) in the
 *  strip under a reply or a tool, like the desktop's, and every other picture from the PC (Persons' too); thumbnails of what the
 *  composer is about to send (a local file); and the full-screen viewer a tap opens (pinch or
 *  double-tap to zoom, swipe or the side buttons to the previous or next one, Back to close).
 *  Videos browse along with the images: in the viewer they play in place ({@link Video}). */
final class Images {
    /** A screen that picks what the viewer browses from card {@code seq} (a chat: all of that
     *  card's images and videos, in order), whichever of them it opened on. */
    interface Gallery { List<Src> gallery(int seq); }
    private static final LruCache<String, Bitmap> cache = new LruCache<String, Bitmap>(24 << 20) {
        @Override protected int sizeOf(String k, Bitmap b) { return b.getByteCount(); }
    };
    private static final int MAX_BYTES = 40 << 20;
    /** The viewer's size: the hub scales to this, local files are decoded to it. */
    private static final int BIG = 2048;

    /** One image: on the hub (an /v1/image URL) or on this phone (a content Uri); or a video on
     *  the hub (a /v1/media URL, with the image of its poster). */
    static final class Src {
        final Hub hub; final String url; final Uri uri; final String name; final String poster;
        Src(Hub hub, String url, String name) { this(hub, url, name, null); }
        Src(Hub hub, String url, String name, String poster) { this.hub = hub; this.url = url; this.uri = null; this.name = name; this.poster = poster; }
        Src(Uri uri, String name) { this.hub = null; this.url = null; this.uri = uri; this.name = name; this.poster = null; }
        boolean video() { return poster != null; }
        /** The image to show for it. */
        String picture() { return video() ? poster : url; }
        String key(int px) { return hub != null ? Images.key(hub, sized(picture(), px), px) : uri + "@" + px; }
        boolean same(Src o) { return hub != null ? o.hub == hub && url.equals(o.url) : uri.equals(o.uri); }
    }

    /** url with max=px added. */
    static String withMax(String url, int px) { return url + (url.indexOf('?') < 0 ? "?" : "&") + "max=" + px; }

    /** url with its max= set to px. */
    static String sized(String url, int px) { return url.replaceAll("([?&])max=\\d+", "$1max=" + px); }

    /** "#2" on a thumbnail: the image `[Image #2]` names (src/usertext.rs). */
    static TextView number(Activity a, int n) {
        TextView t = Ui.text(a, "#" + n, 11, 0xffffffff);
        t.setBackground(Ui.round(0xb4000000, 0, 6));
        t.setPadding(Ui.dp(5), Ui.dp(1), Ui.dp(5), Ui.dp(1));
        return t;
    }

    /** A sideways strip of images [{name,url}], or null when there are none. */
    static View strip(Activity a, Hub hub, JSONArray images, float size, int seq) {
        List<FilePreview.Item> all = FilePreview.Item.list(hub, images);
        if (all.isEmpty()) return null;
        List<Src> srcs = new ArrayList<>();
        for (FilePreview.Item f : all) srcs.add(f.src());
        HorizontalScrollView h = new HorizontalScrollView(a);
        h.setHorizontalScrollBarEnabled(false);
        LinearLayout row = Ui.row(a);
        for (int i = 0; i < all.size(); i++) {
            int at = i;
            View t = FilePreview.thumb(a, all.get(i), Ui.dp(size), () -> open(a, seq, srcs, at));
            if (i > 0) ((LinearLayout.LayoutParams) t.getLayoutParams()).leftMargin = Ui.dp(8);
            row.addView(t);
        }
        h.addView(row);
        return h;
    }

    /** A rounded, centre-cropped image view. */
    static ImageView tile(Context c, String name) {
        ImageView iv = new ImageView(c);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        iv.setBackground(Ui.round(Ui.G100, 0, 12));
        iv.setClipToOutline(true);
        iv.setContentDescription(name);
        return iv;
    }

    /** Pictures that weren't there lately (404): not asked for again for a while. */
    private static final Map<String, Long> none = new HashMap<>();
    private static final long NONE_MS = 5 * 60_000;

    interface Got { void on(Bitmap b); }

    private static String key(Hub hub, String url, int px) { return (hub == null ? "" : hub.id) + url + "@" + px; }

    /** The picture at `url` (on the PC, or https) into the view, at most `px` on its longer side; `then` once it's in,
     *  `failed` when it can't be had (both on the UI thread). */
    static void image(Activity a, Hub hub, String url, ImageView into, int px, Got then, Runnable failed) {
        if (url == null || url.isEmpty()) return;
        String key = key(hub, url, px);
        into.setTag(key);
        bitmap(a, hub, url, px, b -> {
            if (!key.equals(into.getTag())) return;
            if (b != null) {
                into.setImageBitmap(b);
                if (then != null) then.on(b);
            } else if (failed != null) failed.run();
        });
    }

    static void image(Activity a, Hub hub, String url, ImageView into, int px, Runnable failed) { image(a, hub, url, into, px, null, failed); }

    /** The picture at `url`, `done` on the UI thread (null: none). */
    static void bitmap(Activity a, Hub hub, String url, int px, Got done) {
        String key = key(hub, url, px);
        Bitmap b = cache.get(key);
        if (b != null) { done.on(b); return; }
        synchronized (none) {
            Long at = none.get(key(hub, url, 0));
            if (at != null && System.currentTimeMillis() - at < NONE_MS) { done.on(null); return; }
        }
        Ui.pool.execute(() -> {
            Bitmap got = fetch(hub, url, px);
            if (got != null && got.getByteCount() < cache.maxSize() / 3) cache.put(key, got);
            Ui.main.post(() -> { if (!a.isDestroyed()) done.on(got); });
        });
    }

    /** A picture that wasn't there may be asked for again (a tap on its tile). */
    static void again(Hub hub, String url) {
        synchronized (none) { none.remove(key(hub, url, 0)); }
    }

    /** A file on this phone, decoded to at most px on its longer side. */
    static void local(Activity a, Uri uri, int px, ImageView into) {
        String key = uri + "@" + px;
        Bitmap b = cache.get(key);
        if (b != null) { into.setImageBitmap(b); return; }
        into.setTag(key);
        Ui.pool.execute(() -> {
            Bitmap got = decode(a.getContentResolver(), uri, px);
            if (got == null) return;
            cache.put(key, got);
            Ui.main.post(() -> { if (key.equals(into.getTag()) && !a.isDestroyed()) into.setImageBitmap(got); });
        });
    }

    /** Images downloading at once. Each is its own connection, and a PC takes only so many from
     *  one phone (8 from the internet): a chat full of screenshots used to go past that, the PC
     *  shut the rest, and the phone took it for gone and moved to another PC. */
    private static final java.util.concurrent.Semaphore fetching = new java.util.concurrent.Semaphore(4);

    private static Bitmap fetch(Hub hub, String url, int px) {
        // A Persons picture (a chat's attachment, an avatar, a sticker) comes from the PC at the size
        // it's shown at (max=, the PC sends a JPEG/WebP that size: tens of KB, not the whole file in
        // base64), and stays on this phone's disk (Shelf), so it isn't downloaded again on 3G/4G.
        String u = url.startsWith("/v1/persons/") && px > 0 && !url.matches(".*[?&]max=\\d+.*") ? withMax(url, Shelf.bucket(px)) : url;
        boolean keep = hub != null && Shelf.keeps(url);
        if (keep) {
            byte[] d = Shelf.get(hub.id, u);
            if (d != null) {
                Bitmap b = decode(d, px);
                if (b != null) return b;
            }
        }
        try {
            fetching.acquire();
        } catch (InterruptedException e) {
            return null;
        }
        try {
            byte[] d = bytes(hub, u);
            Bitmap b = decode(d, px);
            if (keep && b != null) Shelf.put(hub.id, u, d);
            return b;
        } catch (Hub.ApiError e) {
            if (e.code == 404) synchronized (none) { none.put(key(hub, url, 0), System.currentTimeMillis()); }
            return null;
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            return null;
        } finally {
            fetching.release();
        }
    }

    static Bitmap decode(byte[] d, int px) {
        if (d == null || d.length == 0) return null;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(d, 0, d.length, o);
        int s = 1;
        while (px > 0 && Math.max(o.outWidth, o.outHeight) / (s * 2) >= px) s *= 2;
        BitmapFactory.Options r = new BitmapFactory.Options();
        r.inSampleSize = s;
        return BitmapFactory.decodeByteArray(d, 0, d.length, r);
    }

    /** The bytes at `url`: a path on the PC (its answer `{type, data: base64}`, or the raw bytes),
     *  or an https URL (socials' thumbnails). Not on the UI thread. */
    static byte[] bytes(Hub hub, String url) throws IOException {
        if (url.startsWith("https://")) return https(url);
        if (!url.startsWith("/")) throw new IOException("not a picture the phone can load");
        Net.Http c = hub.open("GET", url, 30_000);
        try {
            int code = c.code();
            byte[] body = readAll(c.in());
            if (code >= 400) throw Hub.error(c, code, new String(body, java.nio.charset.StandardCharsets.UTF_8));
            int i = 0;
            while (i < body.length && body[i] <= ' ') i++;
            if (i < body.length && body[i] == '{') {
                try {
                    JSONObject j = new JSONObject(new String(body, java.nio.charset.StandardCharsets.UTF_8));
                    String data = j.optString("data", "");
                    if (data.isEmpty()) throw new Hub.ApiError(404, "Not found");
                    return android.util.Base64.decode(data, android.util.Base64.DEFAULT);
                } catch (JSONException e) {
                    return body;
                }
            }
            return body;
        } finally {
            c.close();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[1 << 15];
        try (InputStream i = in) {
            for (int n; (n = i.read(buf)) > 0; ) {
                if (out.size() + n > MAX_BYTES) throw new IOException("too big for the phone");
                out.write(buf, 0, n);
            }
        }
        return out.toByteArray();
    }

    private static byte[] https(String url) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setConnectTimeout(15_000);
            h.setReadTimeout(20_000);
            if (h.getResponseCode() != 200) throw new Hub.ApiError(h.getResponseCode() == 404 ? 404 : h.getResponseCode(), "HTTP " + h.getResponseCode());
            byte[] d = readAll(h.getInputStream());
            if (!"https".equals(h.getURL().getProtocol())) throw new IOException("not https");
            return d;
        } finally {
            h.disconnect();
        }
    }

    /** Decodes a local image at most px on its longer side (turned upright, on Android 9+). */
    static Bitmap decode(ContentResolver cr, Uri uri, int px) {
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                return android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(cr, uri), (d, info, src) -> {
                    int w = info.getSize().getWidth(), h = info.getSize().getHeight(), m = Math.max(w, h);
                    if (m > px) d.setTargetSize(Math.max(1, w * px / m), Math.max(1, h * px / m));
                    d.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
                });
            }
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            try (InputStream in = cr.openInputStream(uri)) { BitmapFactory.decodeStream(in, null, o); }
            int s = 1;
            while (Math.max(o.outWidth, o.outHeight) / (s * 2) >= px) s *= 2;
            BitmapFactory.Options d = new BitmapFactory.Options();
            d.inSampleSize = s;
            try (InputStream in = cr.openInputStream(uri)) { return BitmapFactory.decodeStream(in, null, d); }
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    // ---- the viewer ----

    /** A tap on group[at] (images and videos of card {@code seq}): the viewer on the screen's gallery of
     *  that card when it has this one in it, else on the group. */
    static void open(Activity a, int seq, List<Src> group, int at) {
        if (a instanceof Gallery) {
            List<Src> all = ((Gallery) a).gallery(seq);
            for (int i = 0; i < all.size(); i++) {
                if (all.get(i).same(group.get(at))) { view(a, all, i); return; }
            }
        }
        view(a, group, at);
    }

    /** Full screen over everything, starting at all[at]. */
    static void view(Activity a, List<Src> all, int at) {
        // Not a fullscreen theme: that keeps the window out of a camera cutout, and the page
        // showed above it. Black bars with light icons instead.
        Dialog d = new Dialog(a, android.R.style.Theme_Black_NoTitleBar);
        android.view.Window win = d.getWindow();
        if (win != null) {
            win.setStatusBarColor(0xff000000);
            win.setNavigationBarColor(0xff000000);
            win.getDecorView().setSystemUiVisibility(0);
        }
        FrameLayout f = new FrameLayout(a);
        f.setBackgroundColor(0xff000000);
        Zoom z = new Zoom(a);
        f.addView(z, new FrameLayout.LayoutParams(-1, -1));
        boolean[] chrome = {true}; // the bar and the side buttons; a tap on the image hides them
        Runnable[] redraw = new Runnable[1];
        Video found = null;
        for (Src s : all) if (s.video() && found == null) found = new Video(a, win, on -> { chrome[0] = on; redraw[0].run(); });
        Video video = found;
        if (video != null) {
            // Over the poster, under the buttons: its touches go on to the Zoom.
            f.addView(video.picture, new FrameLayout.LayoutParams(-1, -1));
            f.addView(video.state, new FrameLayout.LayoutParams(-1, -1));
            f.addView(video.marks, new FrameLayout.LayoutParams(-1, -1));
        }
        LinearLayout bar = Ui.row(a);
        bar.setPadding(Ui.dp(6), Ui.dp(6), Ui.dp(16), Ui.dp(6));
        bar.setBackgroundColor(0x66000000);
        TextView close = Ui.iconButton(a, Ui.I_X, 0xffffffff, v -> d.dismiss());
        close.setBackground(null);
        close.setContentDescription("Close");
        bar.addView(close);
        TextView name = Ui.subtitle(Ui.text(a, "", 15, 0xffffffff));
        bar.addView(name, Ui.margins(Ui.weight(), 6, 0, 0, 0));
        TextView count = Ui.text(a, "", 14, 0xccffffff);
        bar.addView(count);
        f.addView(bar, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        int[] i = {at};
        View[] sides = new View[2];
        Runnable show = () -> {
            Src s = all.get(i[0]);
            name.setText(s.name);
            count.setText(all.size() > 1 ? (i[0] + 1) + " / " + all.size() : "");
            fade(bar, chrome[0]);
            // A side's button only while there's an image that way.
            fade(sides[0], chrome[0] && i[0] > 0);
            fade(sides[1], chrome[0] && i[0] < all.size() - 1);
            if (video != null) {
                fade(video.bar, chrome[0] && s.video());
                video.chrome(chrome[0]);
            }
        };
        redraw[0] = show;
        // Shows all[i]: a video plays when it was tapped, and waits at its start when browsed onto.
        java.util.function.Consumer<Boolean> enter = start -> {
            Src s = all.get(i[0]);
            z.fixed = s.video();
            if (video != null) {
                if (s.video()) video.show(s, start);
                else video.leave();
            }
            big(a, s, z);
        };
        Zoom.Swipe go = new Zoom.Swipe() {
            @Override public boolean can(int dir) { int n = i[0] + dir; return n >= 0 && n < all.size(); }
            @Override public void to(int dir) {
                if (!can(dir)) return;
                i[0] += dir;
                chrome[0] = true;
                show.run();
                enter.accept(false);
                z.setAlpha(0.4f);
                z.animate().alpha(1).setDuration(160).start();
            }
            @Override public void drag(float dx) { if (video != null) video.picture.setTranslationX(dx); }
        };
        for (int k = 0; k < 2; k++) {
            int dir = k == 0 ? -1 : 1;
            FrameLayout b = Ui.roundButton(a, k == 0 ? Ui.I_CHEV_LEFT : Ui.I_CHEV_RIGHT, 0x66000000, 0xffffffff, 44, v -> go.to(dir));
            b.setContentDescription(k == 0 ? "Previous image" : "Next image");
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Ui.dp(44), Ui.dp(44), (k == 0 ? Gravity.START : Gravity.END) | Gravity.CENTER_VERTICAL);
            lp.leftMargin = lp.rightMargin = Ui.dp(10);
            f.addView(b, lp);
            sides[k] = b;
        }
        if (video != null) {
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, Ui.dp(48), Gravity.BOTTOM);
            lp.leftMargin = lp.rightMargin = lp.bottomMargin = Ui.dp(10);
            f.addView(video.bar, lp);
        }
        z.onSwipe = go;
        // On a video a double tap seeks instead of zooming: 5 s back on the left half, on on the right.
        if (video != null) z.onSide = video::jump;
        z.onTap = () -> { chrome[0] = !chrome[0]; show.run(); };
        // A keyboard's ← → too (a tablet or a Chromebook).
        d.setOnKeyListener((x, code, e) -> {
            if (code == android.view.KeyEvent.KEYCODE_BACK && video != null && e.getAction() == android.view.KeyEvent.ACTION_UP && video.leaveFull()) return true;
            if (e.getAction() != android.view.KeyEvent.ACTION_DOWN) return false;
            if (code == android.view.KeyEvent.KEYCODE_DPAD_LEFT) { go.to(-1); return true; }
            if (code == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) { go.to(1); return true; }
            return false;
        });
        d.setContentView(f);
        show.run();
        if (video != null) follow(a, d, video);
        d.show();
        enter.accept(true);
    }

    /** A video follows the screen it's on: paused when it leaves, nothing of it kept in the
     *  background, gone with the viewer. */
    private static void follow(Activity a, Dialog d, Video v) {
        Application.ActivityLifecycleCallbacks life = new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityPaused(Activity x) { if (x == a) v.pause(); }
            @Override public void onActivityStopped(Activity x) { if (x == a) v.suspend(); }
            @Override public void onActivityStarted(Activity x) { if (x == a) v.resume(); }
            @Override public void onActivityDestroyed(Activity x) { if (x == a) d.dismiss(); }
            @Override public void onActivityCreated(Activity x, Bundle b) { }
            @Override public void onActivityResumed(Activity x) { }
            @Override public void onActivitySaveInstanceState(Activity x, Bundle b) { }
        };
        a.getApplication().registerActivityLifecycleCallbacks(life);
        d.setOnDismissListener(x -> {
            a.getApplication().unregisterActivityLifecycleCallbacks(life);
            v.close();
        });
    }

    /** Shows or hides a viewer's control the way the desktop's fade. */
    private static void fade(View v, boolean on) {
        // (Also what's on its way out comes back: the cancel drops the end action.)
        v.animate().cancel();
        if (on) {
            v.setVisibility(View.VISIBLE);
            v.animate().alpha(1).setDuration(180).start();
        } else if (v.getVisibility() == View.VISIBLE) {
            v.animate().alpha(0).setDuration(180).withEndAction(() -> v.setVisibility(View.GONE)).start();
        }
    }

    /** The largest copy of a picture drawn already (its tile's). */
    private static Bitmap drawn(Hub hub, String url) {
        Bitmap best = null;
        String any = key(hub, url, 0), start = any.substring(0, any.length() - 1);
        for (Map.Entry<String, Bitmap> e : cache.snapshot().entrySet())
            if (e.getKey().startsWith(start) && (best == null || e.getValue().getWidth() > best.getWidth())) best = e.getValue();
        return best;
    }

    /** The thumbnail at once (if cached), then the big copy. */
    private static void big(Activity a, Src s, Zoom into) {
        String key = s.key(BIG);
        Bitmap b = cache.get(key);
        if (b == null) b = s.hub != null ? drawn(s.hub, s.picture()) : cache.get(s.uri + "@" + Attach.THUMB);
        into.setTag(key);
        into.show(b);
        if (cache.get(key) != null) return;
        Ui.pool.execute(() -> {
            Bitmap got = s.hub != null ? fetch(s.hub, sized(s.picture(), BIG), BIG) : decode(a.getContentResolver(), s.uri, BIG);
            if (got == null) return;
            // Too big for the cache: kept only by the viewer.
            if (got.getByteCount() < cache.maxSize() / 3) cache.put(key, got);
            Ui.main.post(() -> { if (key.equals(into.getTag()) && !a.isDestroyed()) into.show(got); });
        });
    }

    /** An image that fits the screen and zooms: pinch, double-tap, drag while zoomed; a swipe
     *  sideways at fit size goes to the previous or next one; a tap shows or hides the bar. */
    static final class Zoom extends ImageView {
        /** dir -1: the previous image, 1: the next one; drag: how far the finger has it now. */
        interface Swipe { boolean can(int dir); void to(int dir); default void drag(float dx) { } }
        Swipe onSwipe;
        Runnable onTap;
        /** A double tap on a video's left (-1) or right (1) half. */
        java.util.function.IntConsumer onSide;
        /** A video's poster: it doesn't zoom. */
        boolean fixed;
        private final Matrix m = new Matrix();
        private float fit = 1; // the scale that fits the view
        private final ScaleGestureDetector pinch;
        private final GestureDetector gestures;
        private final int slop;
        // A sideways drag at fit size: the image follows the finger; let go far or fast enough
        // and the next image that way comes, else it springs back (past either end it only gives
        // a little). Two fingers or a zoomed image never swipe.
        private float downX, downY, dragX;
        private boolean dragging, multi;
        private int flung;

        Zoom(Context c) {
            super(c);
            setScaleType(ScaleType.MATRIX);
            slop = android.view.ViewConfiguration.get(c).getScaledTouchSlop();
            pinch = new ScaleGestureDetector(c, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                @Override public boolean onScale(ScaleGestureDetector g) {
                    zoomBy(g.getScaleFactor(), g.getFocusX(), g.getFocusY());
                    return true;
                }
            });
            gestures = new GestureDetector(c, new GestureDetector.SimpleOnGestureListener() {
                @Override public boolean onDown(MotionEvent e) { return true; }
                @Override public boolean onScroll(MotionEvent e1, MotionEvent e2, float dx, float dy) {
                    if (!zoomed() || pinch.isInProgress()) return false;
                    m.postTranslate(-dx, -dy);
                    apply();
                    return true;
                }
                @Override public boolean onFling(MotionEvent e1, MotionEvent e2, float vx, float vy) {
                    if (!dragging || Math.abs(vx) < 800 || Math.abs(vx) < 1.5f * Math.abs(vy)) return false;
                    flung = vx < 0 ? 1 : -1;
                    return true;
                }
                @Override public boolean onDoubleTap(MotionEvent e) {
                    if (fixed) return true;
                    if (zoomed()) fitIn(); else zoomBy(2.5f, e.getX(), e.getY());
                    return true;
                }
                // A video's: on the second tap's lift, unless it became a swipe or a pinch.
                @Override public boolean onDoubleTapEvent(MotionEvent e) {
                    if (!fixed || onSide == null || e.getActionMasked() != MotionEvent.ACTION_UP) return false;
                    if (dragging || multi || Math.hypot(e.getX() - downX, e.getY() - downY) > slop) return true;
                    onSide.accept(e.getX() < getWidth() / 2f ? -1 : 1);
                    return true;
                }
                @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                    if (onTap != null) onTap.run();
                    return true;
                }
            });
        }

        void show(Bitmap b) {
            setImageBitmap(b);
            fitIn();
        }

        private float scale() {
            float[] v = new float[9];
            m.getValues(v);
            return v[Matrix.MSCALE_X];
        }

        private boolean zoomed() { return scale() > fit * 1.02f; }

        private void zoomBy(float f, float x, float y) {
            if (fixed) return;
            float s = scale(), to = Math.max(fit, Math.min(fit * 6, s * f));
            m.postScale(to / s, to / s, x, y);
            apply();
        }

        private void fitIn() {
            Drawable d = getDrawable();
            if (d == null || getWidth() == 0) return;
            int dw = d.getIntrinsicWidth(), dh = d.getIntrinsicHeight(), w = getWidth(), h = getHeight();
            fit = Math.min((float) w / dw, (float) h / dh);
            m.reset();
            m.postScale(fit, fit);
            m.postTranslate((w - dw * fit) / 2, (h - dh * fit) / 2);
            setImageMatrix(m);
        }

        /** Keeps the image on screen: centred where it is smaller than the view, edge to edge
         *  where it is larger. */
        private void apply() {
            Drawable d = getDrawable();
            if (d == null) return;
            RectF r = new RectF(0, 0, d.getIntrinsicWidth(), d.getIntrinsicHeight());
            m.mapRect(r);
            float dx = 0, dy = 0, w = getWidth(), h = getHeight();
            if (r.width() <= w) dx = (w - r.width()) / 2 - r.left;
            else if (r.left > 0) dx = -r.left;
            else if (r.right < w) dx = w - r.right;
            if (r.height() <= h) dy = (h - r.height()) / 2 - r.top;
            else if (r.top > 0) dy = -r.top;
            else if (r.bottom < h) dy = h - r.bottom;
            m.postTranslate(dx, dy);
            setImageMatrix(m);
        }

        @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
            super.onSizeChanged(w, h, ow, oh);
            fitIn();
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            pinch.onTouchEvent(e);
            int act = e.getActionMasked();
            if (act == MotionEvent.ACTION_DOWN) {
                downX = e.getX();
                downY = e.getY();
                dragX = 0;
                dragging = multi = false;
                flung = 0;
            } else if (act == MotionEvent.ACTION_POINTER_DOWN) {
                multi = true;
                if (dragging) { dragging = false; fitIn(); }
            } else if (act == MotionEvent.ACTION_MOVE) {
                float dx = e.getX() - downX, dy = e.getY() - downY;
                if (!dragging && !multi && onSwipe != null && !zoomed() && Math.abs(dx) > slop && Math.abs(dx) > 1.5f * Math.abs(dy)) dragging = true;
                if (dragging) {
                    float to = onSwipe.can(dx < 0 ? 1 : -1) ? dx : dx / 3;
                    m.postTranslate(to - dragX, 0);
                    dragX = to;
                    setImageMatrix(m);
                    onSwipe.drag(to);
                }
            }
            // (Its fling, on the lift, comes before the lift is handled below.)
            gestures.onTouchEvent(e);
            if ((act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL) && dragging) {
                dragging = false;
                int dir = flung != 0 ? flung : Math.abs(dragX) > getWidth() * 0.2f ? (dragX < 0 ? 1 : -1) : 0;
                onSwipe.drag(0);
                if (act == MotionEvent.ACTION_UP && dir != 0 && onSwipe.can(dir)) onSwipe.to(dir);
                else fitIn();
            }
            return true;
        }
    }
}
