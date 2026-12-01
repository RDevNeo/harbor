package dev.harbor.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.graphics.pdf.PdfRenderer;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import android.util.LruCache;
import android.view.Gravity;
import android.view.View;
import android.view.ViewTreeObserver;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A message's files and pictures, the same in every tab (DESIGN.md "Files in messages", the desktop's filecard.slint):
 *  a card per file (card: a PDF's first page, a video's or odd picture's frame, else its type's icon, colour and
 *  extension; "PDF · 2 pages · 65 KB"; a tap opens it), its pictures and videos in one grid (pictures), and the large
 *  ones a reply shows (large). A screen says how a file comes (Item), nothing else.
 *
 *  A file's preview is made here, off the main thread and one at a time, only once its card is near the screen, and
 *  kept small in the app's cache. Its place depends on the file alone, so nothing moves when it comes or can't be made.
 *  A download runs off the chat by Range over the hub's pinned connection, so a broken one goes on where it stopped
 *  and a copy of another PC's chat comes part by part; it lands in Download/Hub (MediaStore, no permission). Then an APK
 *  goes to the package installer (after "Install unknown apps" for Hub when that's off), a picture or video to
 *  Hub's viewer, anything else to the app for its type, else the share sheet. */
final class FilePreview {
    private FilePreview() { }

    private static final int TIMEOUT = 30_000;
    private static final int RETRIES = 5;
    /** Previews download files up to this by themselves; less on mobile data. */
    private static final long AUTO = 25L << 20, AUTO_METERED = 5L << 20;
    /** A video's frame that the PC must first fetch the video for. */
    private static final long POSTER_AUTO = 48L << 20;
    private static final long DISK_MAX = 60L << 20;
    private static final int PAGE_W = 800, STILL = 800;

    /** One file of a message, and how it comes. */
    static final class Item {
        final Hub hub;
        /** Its route on the PC ("": it can't be had, still being sent). */
        final String url;
        final String name, type;
        /** -1: not known. */
        long size = -1;
        int w, h;
        double secs;
        /** The route of a video's frame ("": none), and of the video for the viewer. */
        String poster = "", play = "";
        /** The route answers with all of it at once ({type, data}: Persons'), not by Range; with path=1, with its path
         *  on the PC once it's there. */
        boolean whole;
        /** Its card has Download (a file an agent attached). */
        boolean download;
        /** A link's picture: gone when it can't be had. */
        boolean embed;
        boolean gif;
        /** The number a prompt calls a picture by; 0: none. */
        int number;
        /** Opens it in place of everything below (a link to a web page). */
        Runnable open;
        /** When an embed is gone. */
        Runnable gone;

        Item(Hub hub, String url, String name, String type) {
            this.hub = hub;
            this.url = url;
            this.name = Inbox.safeName(name == null || name.isEmpty() ? "file" : name);
            this.type = type == null ? "" : type;
        }

        FileKind kind() { return FileKind.of(name, type); }

        String key() { return hub.id + "|" + url; }

        Images.Src src() { return new Images.Src(hub, play.isEmpty() ? url : play, name, play.isEmpty() ? null : poster); }

        /** Projects': a card's `files`, `sent`, `images` or `media` (PROTOCOL.md). */
        static Item of(Hub hub, JSONObject f) {
            boolean video = "video".equals(f.optString("kind"));
            Item i = new Item(hub, f.optString("url"), f.optString("name"), "");
            i.size = f.optLong("size", -1);
            i.w = f.optInt("w");
            i.h = f.optInt("h");
            i.poster = f.optString("poster");
            i.play = video ? i.url : f.optString("play");
            return i;
        }

        static List<Item> list(Hub hub, JSONArray fs) {
            List<Item> out = new ArrayList<>();
            for (int i = 0; fs != null && i < fs.length(); i++) {
                JSONObject f = fs.optJSONObject(i);
                if (f != null && !f.optString("url").isEmpty()) out.add(of(hub, f));
            }
            return out;
        }

        /** Persons': a message's file. */
        static Item person(Hub hub, JSONObject f) {
            Item i = new Item(hub, PersonsUi.s(f, "url"), PersonsUi.s(f, "name"), PersonsUi.s(f, "type"));
            i.whole = true;
            i.size = f.optLong("size") > 0 ? f.optLong("size") : -1;
            i.w = f.optInt("width");
            i.h = f.optInt("height");
            i.secs = f.optDouble("duration", 0);
            i.embed = f.optBoolean("embed");
            i.gif = f.optBoolean("gif");
            if (f.optBoolean("video")) i.poster = PersonsUi.s(f, "poster");
            return i;
        }
    }

    // ---- pictures and videos ----

    /** A view with the shape it was told, as wide as it can be (at most `maxH` high): its place before its picture comes. */
    private static final class Shaped extends FrameLayout {
        private final int maxH;
        private int w, h;

        Shaped(Context c, int w, int h, int maxH) {
            super(c);
            this.maxH = maxH;
            this.w = w;
            this.h = h;
        }

        void shape(int w, int h) {
            if (w <= 0 || h <= 0 || (long) w * this.h == (long) h * this.w) return;
            this.w = w;
            this.h = h;
            requestLayout();
        }

        @Override protected void onMeasure(int ws, int hs) {
            int room = MeasureSpec.getMode(ws) == MeasureSpec.UNSPECIFIED ? Ui.dp(320) : MeasureSpec.getSize(ws);
            double k = Math.min((double) room / w, (double) maxH / h);
            super.onMeasure(MeasureSpec.makeMeasureSpec(Math.max(1, (int) Math.round(w * k)), MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(Math.max(Ui.dp(40), (int) Math.round(h * k)), MeasureSpec.EXACTLY));
        }
    }

    /** ▶ in a dark disc. */
    static FrameLayout disc(Activity a, int size) {
        FrameLayout f = new FrameLayout(a);
        f.setBackground(Ui.round(0x99000000, 0, size / 2f));
        TextView play = Ui.icon(a, Ui.I_PLAY, size * 0.46f, 0xffffffff);
        play.setGravity(Gravity.CENTER);
        play.setPadding(Ui.dp(3), 0, 0, 0);
        f.addView(play, new FrameLayout.LayoutParams(-1, -1));
        ProgressBar spin = new ProgressBar(a);
        spin.setIndeterminateTintList(ColorStateList.valueOf(0xffffffff));
        spin.setVisibility(View.GONE);
        f.addView(spin, new FrameLayout.LayoutParams(Ui.dp(size * 0.62f), Ui.dp(size * 0.62f), Gravity.CENTER));
        return f;
    }

    private static void spin(FrameLayout disc, boolean on) {
        disc.getChildAt(0).setVisibility(on ? View.INVISIBLE : View.VISIBLE);
        disc.getChildAt(1).setVisibility(on ? View.VISIBLE : View.GONE);
    }

    private static boolean spinning(FrameLayout disc) { return disc.getChildAt(1).getVisibility() == View.VISIBLE; }

    /** Fills `box` with picture or video `f`, at most `px` on its longer side: the picture (a video's frame, ▶ and
     *  `label` in the corner); one that can't be had says so, and a tap asks again; else a tap opens it. */
    private static void tile(Activity a, FrameLayout box, Item f, boolean video, int px, String label, Runnable open) {
        box.setBackground(Ui.round(video ? 0xff181818 : Ui.G100, 0, 12));
        box.setClipToOutline(true);
        ImageView iv = new ImageView(a);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        box.addView(iv, new FrameLayout.LayoutParams(-1, -1));
        LinearLayout miss = Ui.col(a);
        miss.setGravity(Gravity.CENTER);
        miss.addView(Ui.icon(a, Ui.I_IMAGE, 20, Ui.G600));
        miss.addView(Ui.text(a, "Tap to retry", 11, Ui.G600), Ui.margins(Ui.wrap(), 0, 4, 0, 0));
        miss.setVisibility(View.GONE);
        box.addView(miss, new FrameLayout.LayoutParams(-1, -1));
        FrameLayout disc = video ? disc(a, 48) : null;
        if (disc != null) box.addView(disc, new FrameLayout.LayoutParams(Ui.dp(48), Ui.dp(48), Gravity.CENTER));
        if (!label.isEmpty()) {
            TextView t = Ui.subtitle(Ui.text(a, label, 11.5f, 0xfff0f0f0));
            t.setBackground(Ui.round(0x99000000, 0, 6));
            t.setPadding(Ui.dp(6), Ui.dp(1), Ui.dp(6), Ui.dp(2));
            box.addView(t, Ui.margins(new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.START), 6, 0, 6, 6));
        }
        if (f.number > 0) box.addView(Images.number(a, f.number), Ui.margins(new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.START), 4, 0, 0, 4));
        String said = (video ? "Video " : "") + f.name + (f.secs > 0 ? ", " + FileKind.length(f.secs) : "");
        box.setContentDescription(video ? said + ": play" : said);
        String pic = video ? f.poster : f.url;
        Runnable load = () -> Images.image(a, f.hub, pic, iv, px, b -> {
            if (box instanceof Shaped && f.w <= 0) ((Shaped) box).shape(b.getWidth(), b.getHeight());
        }, () -> {
            if (f.embed) {
                box.setVisibility(View.GONE);
                if (f.gone != null) f.gone.run();
            } else if (!video) {
                miss.setVisibility(View.VISIBLE);
                box.setContentDescription(f.name + ": didn't load, tap to retry");
            }
        });
        // A frame the PC must fetch a large video for waits until it's played.
        if (!pic.isEmpty() && (!video || !f.whole || f.size <= POSTER_AUTO)) load.run();
        box.setOnClickListener(v -> {
            if (miss.getVisibility() == View.VISIBLE) {
                miss.setVisibility(View.GONE);
                box.setContentDescription(said);
                Images.again(f.hub, pic);
                load.run();
            } else if (disc != null && f.play.isEmpty()) {
                play(a, f, disc, () -> { if (iv.getDrawable() == null && !pic.isEmpty()) load.run(); });
            } else open.run();
        });
    }

    /** A video the PC has to have first (one from WhatsApp may take a while): then it plays in the viewer. */
    private static void play(Activity a, Item f, FrameLayout disc, Runnable here) {
        if (spinning(disc)) return;
        spin(disc, true);
        Ui.pool.execute(() -> {
            String path = null, why = null;
            try {
                JSONObject r = f.hub.call("GET", f.url + (f.url.contains("?") ? "&" : "?") + "path=1", null, 180_000);
                path = PersonsUi.s(r, "path");
            } catch (Exception e) { why = Hub.why(e); }
            String got = path, err = why;
            Ui.main.post(() -> {
                if (a.isDestroyed()) return;
                spin(disc, false);
                if (got == null || got.isEmpty()) { Ui.toast(a, err != null ? err : "Couldn't download that video"); return; }
                here.run();
                String q = Uri.encode(got);
                List<Images.Src> one = new ArrayList<>();
                one.add(new Images.Src(f.hub, "/v1/media?path=" + q, f.name, "/v1/image?path=" + q + "&max=2048"));
                Images.view(a, one, 0);
            });
        });
    }

    private static boolean video(Item f) { return !f.play.isEmpty() || !f.poster.isEmpty() || f.kind().is(FileKind.VIDEO); }

    private static String corner(Item f) {
        if (!video(f)) return "";
        return f.gif ? "GIF" : f.secs > 0 ? FileKind.length(f.secs) : f.size >= 0 ? FileKind.size(f.size) : "";
    }

    /** What a tap on the `i`th picture opens. */
    interface Open { void at(int i); }

    /** A message's pictures and videos (filecards.ts `pictureGrid`), at most `max` px wide: one at its shape, more two
     *  by two. Null without any. Its layout params are its size. */
    static View pictures(Activity a, List<Item> pics, int max, Open open) {
        if (pics.isEmpty()) return null;
        int[][] dims = new int[pics.size()][];
        for (int i = 0; i < dims.length; i++) dims[i] = new int[] { pics.get(i).w, pics.get(i).h, video(pics.get(i)) ? 1 : 0 };
        int w = Math.min(max, Ui.dp(280));
        int[][] at = FileKind.grid(dims, w, Ui.dp(320), w * 9 / 14, Ui.dp(6));
        FrameLayout all = new FrameLayout(a);
        int[] box = at[dims.length];
        all.setLayoutParams(new LinearLayout.LayoutParams(box[0], box[1]));
        for (int i = 0; i < dims.length; i++) {
            Item f = pics.get(i);
            FrameLayout t = new FrameLayout(a);
            int n = i;
            tile(a, t, f, video(f), Math.max(at[i][2], at[i][3]), corner(f), () -> open.at(n));
            FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(at[i][2], at[i][3]);
            p.leftMargin = at[i][0];
            p.topMargin = at[i][1];
            all.addView(t, p);
        }
        return all;
    }

    /** A small square one (a strip's). */
    static View thumb(Activity a, Item f, int side, Runnable open) {
        FrameLayout t = new FrameLayout(a);
        tile(a, t, f, video(f), side, "", open);
        t.setLayoutParams(new LinearLayout.LayoutParams(side, side));
        return t;
    }

    /** The pictures and videos a reply shows, large, with their captions: some of card `seq`'s (`media`), browsing all of
     *  them (`all`) in the viewer. Null when there are none. */
    static View large(Activity a, Hub hub, JSONArray media, JSONArray all, int seq) {
        if (media == null || media.length() == 0) return null;
        List<Images.Src> gallery = new ArrayList<>();
        for (Item f : Item.list(hub, all)) gallery.add(f.src());
        LinearLayout col = Ui.col(a);
        for (int i = 0; i < media.length(); i++) {
            JSONObject m = media.optJSONObject(i);
            if (m == null || m.optString("url").isEmpty()) continue;
            Item f = Item.of(hub, m);
            boolean video = video(f);
            Shaped box = new Shaped(a, f.w > 0 && f.h > 0 ? f.w : 16, f.w > 0 && f.h > 0 ? f.h : video ? 9 : 10, Ui.dp(380));
            int at = 0;
            for (int k = 0; k < gallery.size(); k++) if (gallery.get(k).same(f.src())) at = k;
            int idx = at;
            tile(a, box, f, video, 1024, video ? f.name : "", () -> Images.open(a, seq, gallery, idx));
            col.addView(box, Ui.margins(Ui.fill(), 0, col.getChildCount() == 0 ? 0 : 10, 0, 0));
            String cap = m.optString("caption");
            if (!cap.isEmpty()) col.addView(Ui.text(a, cap, 13, Ui.G700), Ui.margins(Ui.fill(), 2, 4, 2, 0));
        }
        return col.getChildCount() == 0 ? null : col;
    }

    // ---- file cards ----

    /** One file's download, by its hub and URL: kept while the app runs, so a card drawn again
     *  (the chat redraws its cards often) shows where it is. */
    static final class Got {
        volatile long done, total = -1;
        volatile boolean running;
        volatile String error;
        volatile Uri saved;
        /** The card that shows it now (the last one drawn). */
        volatile Runnable shown;
        /** When the card was last told (a redraw per 64 KB would flood the UI thread). */
        long posted;
    }

    private static final Map<String, Got> all = new HashMap<>();

    private static Got got(Context c, String key) {
        synchronized (all) {
            Got g = all.get(key);
            if (g == null) {
                g = new Got();
                String u = c.getSharedPreferences("files", 0).getString(key, null);
                if (u != null) g.saved = Uri.parse(u);
                all.put(key, g);
            }
            return g;
        }
    }

    /** The cards of files, one under the other, or null when there are none. */
    static View cards(Activity a, List<Item> files) {
        LinearLayout col = Ui.col(a);
        for (Item f : files) col.addView(card(a, f), Ui.margins(Ui.fill(), 0, col.getChildCount() == 0 ? 0 : 8, 0, 0));
        return col.getChildCount() == 0 ? null : col;
    }

    /** A file's card, as wide as it's given. */
    static View card(Activity a, Item f) {
        FileKind k = f.kind();
        boolean page = k.is(FileKind.PDF), still = k.is(FileKind.IMAGE), film = k.is(FileKind.VIDEO);
        boolean small = f.size < 0 ? f.whole : f.size <= AUTO;
        boolean area = !f.url.isEmpty() && f.open == null && ((page || still) && small || film && !f.poster.isEmpty());
        Got g = got(a, f.key());
        LinearLayout card = Ui.col(a);
        card.setBackground(Ui.press(Ui.CARD, Ui.LINE, 12));
        card.setClipToOutline(true);
        FrameLayout disc = film && area ? disc(a, 40) : null;
        int[] pages = { 0 };
        LinearLayout row = Ui.row(a);
        TextView line = Ui.text(a, "", 12, Ui.G700);
        boolean apk = FileKind.isApk(f.name);
        ProgressBar bar = new ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
        TextView act = f.download ? Ui.rowButton(a, "Download", false, null) : null;
        Runnable show = () -> {
            boolean running = g.running;
            String meta = k.meta(f.size, pages[0], f.secs);
            bar.setVisibility(running ? View.VISIBLE : View.GONE);
            line.setTextColor(!running && g.error != null ? Ui.RED : Ui.G700);
            if (running) {
                bar.setIndeterminate(g.total <= 0);
                if (g.total > 0) bar.setProgress((int) (g.done * 1000 / g.total));
                line.setText(g.done > 0 ? FileKind.progress(g.done, g.total) : "Downloading…");
            } else if (g.error != null) line.setText("Couldn't download: " + g.error + (f.download ? "" : " · Tap to retry"));
            else line.setText(g.saved == null ? meta : meta.isEmpty() ? "In Download/Hub" : meta + " · In Download/Hub");
            if (act != null) act.setText(running ? "Cancel" : g.saved != null ? (apk ? "Install" : "Open") : g.error != null ? "Retry" : "Download");
        };
        if (area) {
            FrameLayout top = new FrameLayout(a);
            top.setBackgroundColor((k.tint & 0xffffff) | (Ui.dark ? 0x1a000000 : 0x0f000000));
            TextView icon = Ui.icon(a, k.icon, 28, k.tint);
            if (!film) top.addView(icon, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
            ImageView iv = page ? new Top(a) : new ImageView(a);
            if (!page) iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
            top.addView(iv, new FrameLayout.LayoutParams(-1, -1));
            if (disc != null) top.addView(disc, new FrameLayout.LayoutParams(Ui.dp(40), Ui.dp(40), Gravity.CENTER));
            card.addView(top, new LinearLayout.LayoutParams(-1, Ui.dp(page ? 140 : 160)));
            View edge = new View(a);
            edge.setBackgroundColor(Ui.LINE);
            card.addView(edge, new LinearLayout.LayoutParams(-1, Ui.dp(1)));
            if (film) Images.image(a, f.hub, f.poster, iv, Ui.dp(320), null, null);
            else preview(a, f, k, top, p -> {
                icon.setVisibility(View.GONE);
                iv.setImageBitmap(p.picture);
                top.setBackgroundColor(page ? 0xffffffff : 0xff181818);
                pages[0] = p.pages;
                show.run();
            });
        }
        row.setPadding(Ui.dp(8), Ui.dp(8), Ui.dp(10), Ui.dp(8));
        LinearLayout tile = Ui.col(a);
        tile.setGravity(Gravity.CENTER);
        tile.setBackground(Ui.round((k.tint & 0xffffff) | (Ui.dark ? 0x38000000 : 0x1f000000), 0, 8));
        tile.addView(Ui.icon(a, k.icon, 17, k.tint), Ui.wrap());
        if (!k.ext.isEmpty()) {
            TextView ext = Ui.bold(a, k.shortExt(), 9, k.tint);
            ext.setIncludeFontPadding(false);
            ext.setSingleLine(true);
            ext.setGravity(Gravity.CENTER);
            tile.addView(ext, Ui.wrap());
        }
        row.addView(tile, new LinearLayout.LayoutParams(Ui.dp(40), Ui.dp(40)));
        LinearLayout mid = Ui.col(a);
        TextView title = Ui.bold(a, f.name, 14, Ui.FG);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        mid.addView(title, Ui.fill());
        line.setSingleLine(true);
        line.setEllipsize(TextUtils.TruncateAt.END);
        mid.addView(line, Ui.margins(Ui.fill(), 0, 2, 0, 0));
        bar.setMax(1000);
        bar.setProgressTintList(ColorStateList.valueOf(Ui.FG));
        bar.setProgressBackgroundTintList(ColorStateList.valueOf(Ui.G300));
        mid.addView(bar, Ui.margins(new LinearLayout.LayoutParams(-1, Ui.dp(4)), 0, 4, 0, 0));
        LinearLayout.LayoutParams mp = Ui.weight();
        mp.setMargins(Ui.dp(10), 0, act == null ? 0 : Ui.dp(8), 0);
        row.addView(mid, mp);
        if (act != null) {
            act.setBackground(Ui.press(0, Ui.LINE, 18));
            row.addView(act, Ui.wrap());
            act.setOnClickListener(v -> {
                if (g.running) { g.running = false; return; } // the download stops at its next part
                if (g.saved != null) { open(a, g, f, apk); return; }
                start(a, f, g, apk);
            });
        }
        card.addView(row, Ui.fill());
        g.shown = show;
        show.run();
        if (!f.url.isEmpty()) card.setOnClickListener(v -> {
            if (f.open != null) { f.open.run(); return; }
            if (g.running) return;
            if (film && !f.play.isEmpty()) {
                List<Images.Src> one = new ArrayList<>();
                one.add(f.src());
                Images.view(a, one, 0);
            } else if (film && disc != null && f.whole && k.played()) play(a, f, disc, () -> { });
            else if (still) picture(a, f, g);
            else if (g.saved != null) open(a, g, f, apk);
            else start(a, f, g, true);
        });
        card.setContentDescription(f.name + ", " + line.getText() + (f.url.isEmpty() ? "" : ": open"));
        return card;
    }

    /** A page's picture, as wide as the view and from its top. */
    private static final class Top extends ImageView {
        Top(Context c) {
            super(c);
            setScaleType(ScaleType.MATRIX);
        }

        @Override protected boolean setFrame(int l, int t, int r, int b) {
            fit(r - l);
            return super.setFrame(l, t, r, b);
        }

        @Override public void setImageBitmap(Bitmap b) {
            super.setImageBitmap(b);
            fit(getWidth());
        }

        private void fit(int width) {
            if (getDrawable() == null || getDrawable().getIntrinsicWidth() <= 0 || width <= 0) return;
            float k = (float) width / getDrawable().getIntrinsicWidth();
            Matrix m = new Matrix();
            m.setScale(k, k);
            setImageMatrix(m);
        }
    }

    // ---- previews ----

    private static final class Preview {
        final Bitmap picture;
        final int pages;
        Preview(Bitmap picture, int pages) { this.picture = picture; this.pages = pages; }
    }

    private interface Ready { void on(Preview p); }

    private static final LruCache<String, Preview> made = new LruCache<String, Preview>(12 << 20) {
        @Override protected int sizeOf(String k, Preview p) { return p.picture.getByteCount(); }
    };
    /** Those that couldn't be made, and until when they aren't tried again: a file that can't be read, in this run; one
     *  that didn't come, for a minute. */
    private static final Map<String, Long> none = new java.util.concurrent.ConcurrentHashMap<>();
    /** One at a time: a file that keeps the renderer busy holds up only other previews. */
    private static final ExecutorService one = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "file previews");
        t.setPriority(Thread.MIN_PRIORITY);
        t.setDaemon(true);
        return t;
    });

    /** `f`'s preview once `near` is close to the screen; `then` on the UI thread, not called when there's none. */
    private static void preview(Activity a, Item f, FileKind k, View near, Ready then) {
        String key = f.key();
        Preview p = made.get(key);
        if (p != null) { then.on(p); return; }
        if (skipped(key)) return;
        Context c = a.getApplicationContext();
        near(near, () -> one.execute(() -> {
            if (a.isDestroyed()) return;
            Preview had = made.get(key);
            Preview got = had != null ? had : skipped(key) ? null : make(c, f, k);
            if (got == null) return;
            made.put(key, got);
            Ui.main.post(() -> { if (!a.isDestroyed()) then.on(got); });
        }));
    }

    /** Runs `then` once, when the view is on the screen or within a screen of it. */
    private static void near(View v, Runnable then) {
        v.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            private final int[] at = new int[2];
            private final ViewTreeObserver.OnPreDrawListener look = () -> {
                int screen = v.getResources().getDisplayMetrics().heightPixels;
                v.getLocationInWindow(at);
                if (v.isShown() && v.getHeight() > 0 && at[1] < 2 * screen && at[1] + v.getHeight() > -screen) {
                    stop(v);
                    v.removeOnAttachStateChangeListener(this_());
                    then.run();
                }
                return true;
            };

            private View.OnAttachStateChangeListener this_() { return this; }

            private void stop(View x) { x.getViewTreeObserver().removeOnPreDrawListener(look); }

            @Override public void onViewAttachedToWindow(View x) { x.getViewTreeObserver().addOnPreDrawListener(look); }

            @Override public void onViewDetachedFromWindow(View x) { stop(x); }
        });
    }

    private static File dir(Context c) { return new File(c.getCacheDir(), "previews"); }

    /** Kept small on disk (its picture, and its page count beside it): made once. */
    private static Preview make(Context c, Item f, FileKind k) {
        File dir = dir(c);
        String id = Thumbs.sha1(f.key());
        File pic = new File(dir, id + ".jpg"), count = new File(dir, id + ".pages"), trying = new File(dir, id + ".try");
        try {
            if (pic.isFile()) {
                Bitmap b = BitmapFactory.decodeFile(pic.getPath());
                if (b != null) {
                    pic.setLastModified(System.currentTimeMillis());
                    return new Preview(b, count.isFile() ? (int) count.length() : 0);
                }
            }
            // Its last try ended the app (the system's renderer failed on it): its icon, from then on.
            if (trying.exists()) return no(f, Long.MAX_VALUE);
            ConnectivityManager net = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            long most = net != null && net.isActiveNetworkMetered() ? AUTO_METERED : AUTO;
            // Over it on mobile data: asked for again on another network.
            if (f.size > most) return null;
            if (!dir.isDirectory() && !dir.mkdirs()) return null;
            File src = new File(dir, id + ".src");
            try {
                Got g = new Got();
                g.running = true;
                bytes(f, src, g, most);
                new FileOutputStream(trying).close();
                int[] pages = { 0 };
                Bitmap b = k.is(FileKind.PDF) ? page(src, pages) : Images.decode(c.getContentResolver(), Uri.fromFile(src), STILL);
                // One that can't be read isn't downloaded again for it: its mark stays.
                if (b == null) return no(f, Long.MAX_VALUE);
                trying.delete();
                // (the count is the file's length: nothing to parse)
                try (RandomAccessFile n = new RandomAccessFile(count, "rw")) { n.setLength(Math.min(pages[0], 1_000_000)); }
                Thumbs.save(dir, pic, b);
                Thumbs.trim(dir, DISK_MAX);
                return new Preview(b, pages[0]);
            } finally {
                src.delete();
            }
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            // Read and refused (its mark is there), or it didn't come.
            return no(f, trying.exists() ? Long.MAX_VALUE : System.currentTimeMillis() + 60_000);
        }
    }

    private static Preview no(Item f, long until) {
        if (none.size() > 1000) none.clear();
        none.put(f.key(), until);
        return null;
    }

    private static boolean skipped(String key) {
        Long until = none.get(key);
        return until != null && System.currentTimeMillis() < until;
    }

    /** A still of a video or a PDF on this phone (a composer's tile), at most `px` on its longer side; `then` on the UI
     *  thread, not called when there's none. */
    static void still(Activity a, Uri uri, boolean pdf, int px, Images.Got then) {
        one.execute(() -> {
            Bitmap b = null;
            try {
                if (pdf) {
                    try (ParcelFileDescriptor fd = a.getContentResolver().openFileDescriptor(uri, "r")) {
                        if (fd != null) b = page(fd, new int[1]);
                    }
                } else {
                    android.media.MediaMetadataRetriever r = new android.media.MediaMetadataRetriever();
                    try {
                        r.setDataSource(a, uri);
                        b = r.getFrameAtTime(0);
                    } finally {
                        r.release();
                    }
                }
                if (b == null) return;
                float k = Math.min(1f, (float) px / Math.max(b.getWidth(), b.getHeight()));
                Bitmap small = Bitmap.createScaledBitmap(b, Math.max(1, Math.round(b.getWidth() * k)), Math.max(1, Math.round(b.getHeight() * k)), true);
                Ui.main.post(() -> { if (!a.isDestroyed()) then.on(small); });
            } catch (Exception | OutOfMemoryError ignored) { }
        });
    }

    private static Bitmap page(File f, int[] pages) throws IOException {
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)) {
            return page(fd, pages);
        }
    }

    /** The top of a PDF's first page, PAGE_W wide. Null for one with a password. */
    private static Bitmap page(ParcelFileDescriptor fd, int[] pages) throws IOException {
        try (PdfRenderer pdf = new PdfRenderer(fd)) {
            if (pdf.getPageCount() <= 0) return null;
            pages[0] = pdf.getPageCount();
            try (PdfRenderer.Page p = pdf.openPage(0)) {
                int w = p.getWidth(), h = p.getHeight();
                if (w <= 0 || h <= 0) return null;
                float k = (float) PAGE_W / w;
                int tall = (int) Math.max(1, Math.min((double) h * k, PAGE_W * 0.6));
                Bitmap b = Bitmap.createBitmap(PAGE_W, tall, Bitmap.Config.ARGB_8888);
                b.eraseColor(0xffffffff);
                Matrix m = new Matrix();
                m.setScale(k, k);
                p.render(b, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                return b;
            }
        } catch (SecurityException e) {
            return null; // it has a password
        }
    }

    // ---- downloads ----

    /** All of `f` into `to`, at most `most` bytes. */
    private static void bytes(Item f, File to, Got g, long most) throws IOException {
        if (!f.whole) {
            fetch(f.hub, f.url, to, g, most);
            return;
        }
        byte[] d = Images.bytes(f.hub, f.url);
        if (d.length > most) throw new IOException("too large");
        try (FileOutputStream o = new FileOutputStream(to)) { o.write(d); }
    }

    /** A picture sent as a file: Hub's viewer, on a copy in the app's cache. */
    private static void picture(Activity a, Item f, Got g) {
        Context c = a.getApplicationContext();
        File to = new File(dir(c), Thumbs.sha1(f.key()) + "." + FileKind.extOf(f.name));
        g.running = true;
        g.error = null;
        g.done = 0;
        changed(g);
        Ui.pool.execute(() -> {
            File part = new File(to.getPath() + ".part");
            try {
                if (!to.isFile()) {
                    dir(c).mkdirs();
                    bytes(f, part, g, Long.MAX_VALUE);
                    if (!part.renameTo(to)) throw new IOException("the phone's storage refused the file");
                    Thumbs.trim(dir(c), DISK_MAX);
                }
                g.running = false;
                changed(g);
                Ui.main.post(() -> {
                    if (a.isDestroyed()) return;
                    List<Images.Src> one = new ArrayList<>();
                    one.add(new Images.Src(Uri.fromFile(to), f.name));
                    Images.view(a, one, 0);
                });
            } catch (Exception e) {
                failed(g, e);
            } finally {
                part.delete();
            }
        });
    }

    private static void failed(Got g, Exception e) {
        g.error = e instanceof Hub.ApiError || e instanceof IOException ? String.valueOf(e.getMessage()) : Hub.why(e);
        g.running = false;
        changed(g);
    }

    private static void changed(Got g) {
        Runnable r = g.shown;
        if (r != null) Ui.main.post(r);
    }

    /** Downloads `f` into Download/Hub, then opens it when `then`. */
    private static void start(Activity a, Item f, Got g, boolean then) {
        Context c = a.getApplicationContext();
        String key = f.key();
        g.running = true;
        g.error = null;
        g.done = 0;
        changed(g);
        Ui.pool.execute(() -> {
            File part = new File(c.getCacheDir(), "file-" + Thumbs.sha1(key) + ".part");
            try {
                bytes(f, part, g, Long.MAX_VALUE);
                if (!g.running) { changed(g); return; } // cancelled (finally drops the part)
                Uri u = Inbox.save(c, part, f.name, mime(f), false);
                g.saved = u;
                c.getSharedPreferences("files", 0).edit().putString(key, u.toString()).apply();
                g.running = false;
                changed(g);
                Ui.main.post(() -> {
                    Ui.toast(c, f.name + " saved to Download/Hub");
                    if (then && !a.isDestroyed()) open(a, g, f, FileKind.isApk(f.name));
                });
            } catch (Exception e) {
                failed(g, e);
            } finally {
                part.delete();
            }
        });
    }

    /** By its name, so a message can't have another type's app open it; else what came with it. */
    private static String mime(Item f) {
        return FileKind.extOf(f.name).isEmpty() && !f.type.isEmpty() ? f.type.split(";")[0].trim() : Inbox.mime(f.name, false);
    }

    /** The file into {@code to}, part after part: each answer is a Range from where the last one
     *  stopped (a copy of another PC's chat comes 8 MB at a time; a dropped connection goes on). */
    private static void fetch(Hub hub, String url, File to, Got g, long most) throws IOException {
        int fails = 0;
        byte[] buf = new byte[1 << 16];
        try (RandomAccessFile out = new RandomAccessFile(to, "rw")) {
            out.setLength(0);
            long at = 0;
            while (g.running) {
                Net.Http h = null;
                try {
                    h = hub.open("GET", url, TIMEOUT);
                    h.header("Range", "bytes=" + at + "-");
                    int code = h.code();
                    if (code == 416 && g.total == at) break;
                    if (code != 200 && code != 206) {
                        String why = code == 404 ? "it's gone, or the PC that has it is off" : "the PC answered " + code;
                        throw new Hub.ApiError(code, why);
                    }
                    if (code == 200) { at = 0; out.setLength(0); }
                    long total = code == 206 ? Blocks.total(h.range()) : h.length();
                    if (total > most) throw new Hub.ApiError(413, "too large");
                    if (total > 0) g.total = total;
                    out.seek(at);
                    InputStream in = h.in();
                    long began = at;
                    for (int n; g.running && (n = in.read(buf)) > 0; ) {
                        out.write(buf, 0, n);
                        at += n;
                        if (at > most) throw new Hub.ApiError(413, "too large");
                        g.done = at;
                        long now = System.currentTimeMillis();
                        if (now - g.posted > 100) { g.posted = now; changed(g); }
                    }
                    if (g.total > 0 && at >= g.total) break;
                    if (g.total <= 0 && code == 200) break; // all of it, length unsaid
                    if (at == began) throw new IOException("the PC stopped sending it");
                    fails = 0;
                } catch (Hub.ApiError e) {
                    throw e;
                } catch (IOException e) {
                    if (++fails >= RETRIES) throw e;
                    try { Thread.sleep(500L * fails); } catch (InterruptedException x) { throw e; }
                } finally {
                    if (h != null) h.close();
                }
            }
            if (g.running && g.total > 0 && at != g.total) throw new IOException("cut short");
        }
    }

    /** Opens what was saved: an APK in the package installer (Hub needs "Install unknown apps"
     *  first: the system's page for it opens, and Open is tapped again after), the rest in the
     *  app for its type, else the share sheet. A file deleted from Downloads meanwhile is
     *  downloaded again. */
    private static void open(Activity a, Got g, Item f, boolean apk) {
        String name = f.name;
        Uri u = g.saved;
        if (u == null) return;
        if (!exists(a, u)) {
            g.saved = null;
            a.getSharedPreferences("files", 0).edit().remove(f.key()).apply();
            changed(g);
            Ui.toast(a, name + " is no longer in Downloads: download it again");
            return;
        }
        if (apk) {
            if (!a.getPackageManager().canRequestPackageInstalls()) {
                Ui.toast(a, "Allow Hub to install apps, then tap Install again");
                try {
                    a.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName())));
                } catch (ActivityNotFoundException ignored) { }
                return;
            }
            try {
                a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                return;
            } catch (ActivityNotFoundException e) {
                // no installer that takes it: the share sheet below
            }
        } else {
            try {
                a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime(f))
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                return;
            } catch (ActivityNotFoundException e) {
                // nothing opens this type: share it
            }
        }
        Intent send = new Intent(Intent.ACTION_SEND).setType(mime(f)).putExtra(Intent.EXTRA_STREAM, u)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            a.startActivity(Intent.createChooser(send, name));
        } catch (ActivityNotFoundException e) {
            Ui.toast(a, "No app on this phone opens " + name);
        }
    }

    private static boolean exists(Context c, Uri u) {
        if (Build.VERSION.SDK_INT < 29 && "file".equals(u.getScheme())) return new File(String.valueOf(u.getPath())).exists();
        try (android.os.ParcelFileDescriptor fd = c.getContentResolver().openFileDescriptor(u, "r")) {
            return fd != null;
        } catch (Exception e) {
            return false;
        }
    }
}
