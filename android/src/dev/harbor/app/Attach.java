package dev.harbor.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.ActionMode;
import android.view.ContentInfo;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputContentInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Hub's one picker of photos and files, in every tab (DESIGN.md "Attachments"): the + button, its
 *  sheet (Camera, Photos, Files), the system's photo picker, the camera, pictures pasted in the text
 *  (Field), and the strip of what was attached: an image as a thumbnail (tap for the viewer),
 *  anything else as a chip, each made ready at once (Opts.ready: uploaded, scaled…) under a veil.
 *  What differs between screens is Opts; one() is the same picker for a single picture (an icon).
 *  In Projects an image the hub can send as one wears its number: it's `[Image #N]` in the text
 *  (src/usertext.rs). Nothing else in the app opens a picker. */
final class Attach {
    static final int PICK = 0x7a1, SHOT = 0x7a2;
    static final int THUMB = 256; // px of a composer thumbnail

    /** What a screen takes, and how a file gets ready for its message. */
    static final class Opts {
        /** Off the main thread. Its answer is the file's `out`; an `id` in it is an upload's. */
        interface Ready { JSONObject run(Up u) throws Exception; }
        final Ready ready;
        /** Images wear their number (a prompt's `[Image #N]`): never in a message to a person. */
        boolean numbered;
        /** Videos are sent as videos: Photos has them before Android 13 too, and they show a frame. */
        boolean videos;
        /** Pictures only: Photos and Files show nothing else. */
        boolean pictures;
        /** At most this many (0: any number), and what's said past it. */
        int max;
        String full = "";
        /** Why nothing can be attached now (null: it can). */
        java.util.function.Supplier<String> refuse = () -> null;

        Opts(Ready ready) { this.ready = ready; }
    }

    private final Opts o;
    private final Activity a;
    private final Hub hub;
    final HorizontalScrollView view;
    private final LinearLayout chips;
    private final List<Up> ups = new ArrayList<>();

    Hub hub() { return hub; }

    /** The files changed here (added and uploaded, or removed): the shared draft follows. */
    Runnable onChange;
    /** What's in the strip changed (a file came, before it's ready, or left). */
    Runnable onShow;
    /** An image was added here, or left (its tile's ✕, a failed upload): its number. */
    java.util.function.IntConsumer onImage, onImageGone;

    static final class Up {
        String name;
        volatile String id; volatile boolean failed; // set by its upload (another thread), read by an outbox waiting on it
        Uri uri;          // on this phone (null: already on the hub)
        String url;       // an image on the hub (a shared draft's), for its thumbnail
        View chip;        // the chip or the thumbnail tile
        TextView text;    // a chip's label
        TextView state;   // a tile's uploading / failed overlay
        TextView badge;   // a tile's number
        int number;       // its place among the message's images; 0: none
        boolean dropped;  // its upload failed: it won't be sent, so it isn't numbered
        volatile JSONObject out; // ready: what its screen sends for it (Opts.ready)
        String type;      // its MIME type, when known
        boolean file;     // picked under Files: goes as it is
        String key;       // a file fetched from the PC (fetch): where from
        ImageView pic;    // a tile's picture

        boolean ready() { return id != null || out != null; }

        boolean video() { return type != null && type.startsWith("video/") || FileKind.of(name, type).is(FileKind.VIDEO); }

        boolean pdf() { return FileKind.of(name, type).is(FileKind.PDF); }

        /** A picture that isn't sent as a file. */
        boolean photo() { return !file && (type != null ? type.startsWith("image/") : isImage(name)); }
    }

    /** Projects': uploaded to the hub, numbered. chat: the chat the files are for (null for a new one), so the hub files them there. */
    Attach(Activity a, Hub hub, String chat) {
        this(a, hub, numbered(a, hub, chat));
    }

    private static Opts numbered(Activity a, Hub hub, String chat) {
        Opts o = new Opts(u -> upload(a, hub, u, chat, 0));
        o.numbered = true;
        return o;
    }

    Attach(Activity a, Hub hub, Opts o) {
        this.a = a;
        this.hub = hub;
        this.o = o;
        view = new HorizontalScrollView(a);
        view.setHorizontalScrollBarEnabled(false);
        chips = Ui.row(a);
        chips.setPadding(Ui.dp(8), Ui.dp(6), Ui.dp(8), 0);
        view.addView(chips);
        view.setVisibility(View.GONE);
    }

    // ---- the picker ----

    /** The + that opens it, the same in every composer. */
    static FrameLayout button(Activity a, Runnable on) {
        return Ui.roundButton(a, Ui.I_PLUS, Ui.G100, Ui.FG, 44, v -> on.run());
    }

    /** The sheet with its Camera / Photos / Files tiles; a screen may add rows, then shows it. */
    Sheet sheet(String title) {
        Sheet s = new Sheet(a, title);
        LinearLayout tiles = Ui.row(a);
        tiles.addView(tile(s, new Ui.Draw(Ui.Draw.CAMERA, Ui.FG), "Camera", this::camera), tileParams(0));
        tiles.addView(tile(s, Ui.I_IMAGE, "Photos", this::photos), tileParams(10));
        tiles.addView(tile(s, Ui.I_UPLOAD, "Files", this::files), tileParams(10));
        s.body.addView(tiles, Ui.margins(Ui.fill(), 0, 0, 0, 12));
        return s;
    }

    /** Opens the sheet, or says why nothing can be attached. */
    void open(String title) {
        if (refused()) return;
        if (room() <= 0) { Ui.toast(a, o.full); return; }
        sheet(title).show();
    }

    private static LinearLayout.LayoutParams tileParams(float left) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
        p.leftMargin = Ui.dp(left);
        return p;
    }

    private View tile(Sheet s, Object glyph, String label, Runnable on) {
        LinearLayout t = Ui.col(a);
        t.setGravity(Gravity.CENTER_HORIZONTAL);
        t.setPadding(0, Ui.dp(18), 0, Ui.dp(16));
        t.setBackground(Ui.press(Ui.CARD, Ui.dark ? 0 : Ui.LINE, 20));
        t.addView(Ui.disc(a, glyph, 52));
        TextView l = Ui.text(a, label, 16, Ui.FG);
        l.setGravity(Gravity.CENTER);
        t.addView(l, Ui.margins(Ui.fill(), 0, 10, 0, 0));
        t.setOnClickListener(v -> { s.dismiss(); on.run(); });
        return t;
    }

    interface Picked { void on(Uri uri); }

    private Picked one;

    /** One picture for a caller (a project's icon, your photo): the same sheet and pickers, nothing attached. */
    static void one(Activity a, String title, Picked then) {
        Opts o = new Opts(null);
        o.pictures = true;
        o.max = 1;
        Attach at = new Attach(a, null, o);
        at.one = then;
        at.open(title);
    }

    /** How many more it takes. */
    private int room() { return o.max == 0 ? Integer.MAX_VALUE : o.max - ups.size(); }

    private boolean refused() {
        String why = closed ? "Not attached: that chat isn't open any more" : o.refuse.get();
        if (why != null) Ui.toast(a, why);
        return why != null;
    }

    private boolean closed;

    /** Its screen is gone: a pick that comes back late says so instead of getting lost. */
    void close() { closed = true; }

    private boolean asFile; // what's being picked came from Files

    /** The system photo picker (Android 13+), else any image picker. */
    void photos() {
        asFile = false;
        int n = Math.min(10, room());
        Intent i;
        if (Build.VERSION.SDK_INT >= 33) {
            i = new Intent(MediaStore.ACTION_PICK_IMAGES);
            if (o.pictures) i.setType("image/*");
            if (n > 1) i.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, n); // it refuses a 1: without it, it picks one
        } else {
            i = new Intent(Intent.ACTION_GET_CONTENT).setType(o.videos ? "*/*" : "image/*").addCategory(Intent.CATEGORY_OPENABLE)
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, n > 1);
            if (o.videos) i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
        }
        launch(i, PICK, "No app to pick files with");
    }

    void files() {
        asFile = true;
        launch(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType(o.pictures ? "image/*" : "*/*").addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, room() > 1), PICK, "No app to pick files with");
    }

    private Uri shot; // where the camera app writes the photo (CamProvider)

    /** The camera app takes a full-size photo into a file of ours (CamProvider). The app
     *  declares CAMERA (for the pairing scanner), and then Android refuses IMAGE_CAPTURE until
     *  it is granted: ask first. */
    void camera() {
        asFile = false;
        if (a.checkSelfPermission(android.Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            if (a instanceof Base) ((Base) a).picking = this;
            a.requestPermissions(new String[]{android.Manifest.permission.CAMERA}, SHOT);
            return;
        }
        try {
            shot = CamProvider.newShot(a);
            launch(new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shot)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION), SHOT, "No camera app");
        } catch (Exception e) {
            Ui.toast(a, "No camera app");
        }
    }

    /** Its answer comes back through Base (onActivityResult, onRequestPermissionsResult). */
    private void launch(Intent i, int req, String none) {
        if (a instanceof Base) ((Base) a).picking = this;
        try { a.startActivityForResult(i, req); } catch (Exception e) { Ui.toast(a, none); }
    }

    /** Base's onRequestPermissionsResult. */
    void permission(int req, int[] granted) {
        if (req != SHOT) return;
        if (granted.length > 0 && granted[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) camera();
        else Ui.toast(a, "Hub needs the camera permission to take a photo");
    }

    /** Base's onActivityResult. */
    void result(int req, int res, Intent data) {
        List<Uri> got = new ArrayList<>();
        if (req == SHOT) {
            if (res == Activity.RESULT_OK && shot != null) got.add(shot);
            shot = null;
        } else if (req == PICK && res == Activity.RESULT_OK && data != null) {
            if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) got.add(data.getClipData().getItemAt(i).getUri());
            else if (data.getData() != null) got.add(data.getData());
        }
        if (got.isEmpty()) return;
        if (one != null) { one.on(got.get(0)); return; }
        if (refused()) return;
        int over = 0;
        for (Uri u : got) {
            if (room() <= 0) over++;
            else add(u, null, asFile);
        }
        if (over > 0) Ui.toast(a, o.full + ": " + over + " not attached");
    }

    /** An image pasted or sent by the keyboard, attached like a pick. done (if any) runs once
     *  it is uploaded or failed: a keyboard's read permission can end then. */
    Up paste(Uri uri, Runnable done) {
        if (refused() || room() <= 0) {
            if (room() <= 0) Ui.toast(a, o.full);
            if (done != null) done.run();
            return null;
        }
        return add(uri, done, false);
    }

    /** A picture that's on the PC (forwarded): `get` brings it onto the phone, then it's attached as a pick.
     *  Once per key, however often it's asked. */
    void fetch(String key, String name, Ui.Job<Uri> get) {
        for (Up u : ups) if (key.equals(u.key) && !u.failed) return;
        if (refused()) return;
        if (room() <= 0) { Ui.toast(a, o.full); return; }
        Up u = new Up();
        u.key = key;
        u.name = name;
        u.type = "image/jpeg";
        chip(u);
        make(u, get, null);
    }

    /** Whether uri is an image: its type, else the clip's, else its name. */
    static boolean image(Context c, Uri uri, ClipDescription d) {
        String t = null;
        try { t = c.getContentResolver().getType(uri); } catch (Exception ignored) { }
        if (t != null) return t.startsWith("image/");
        if (d != null && d.hasMimeType("image/*")) return true;
        String s = uri.getLastPathSegment();
        return s != null && isImage(s);
    }

    /** A file already on the hub (an upload id), e.g. from a stopped turn's queue. */
    void addUploaded(String id) {
        if (id == null || id.isEmpty()) return;
        Up u = new Up();
        u.id = id;
        u.name = id.substring(id.lastIndexOf('/') + 1);
        chip(u);
    }

    /** The shared draft's files (PROTOCOL.md "Typing": [{id, name, path}]), in place of the
     *  ones here; ones being uploaded here stay. */
    void setRemote(JSONArray files, String chatId) {
        java.util.List<String> want = new ArrayList<>();
        for (int i = 0; files != null && i < files.length(); i++) {
            JSONObject f = files.optJSONObject(i);
            if (f != null && !f.optString("id").isEmpty()) want.add(f.optString("id"));
        }
        java.util.List<String> have = new ArrayList<>();
        for (Up u : ups) if (u.id != null) have.add(u.id);
        if (want.equals(have)) return;
        for (Up u : new ArrayList<>(ups)) if (u.id != null || u.failed) { ups.remove(u); chips.removeView(u.chip); }
        for (int i = 0; files != null && i < files.length(); i++) {
            JSONObject f = files.optJSONObject(i);
            if (f == null || f.optString("id").isEmpty()) continue;
            Up u = new Up();
            u.id = f.optString("id");
            u.name = f.optString("name", u.id.substring(u.id.lastIndexOf('/') + 1));
            String path = f.optString("path");
            if (!path.isEmpty() && isImage(u.name)) u.url = "/v1/image?path=" + Uri.encode(path) + "&max=512" + (chatId == null ? "" : "&chat=" + Uri.encode(chatId));
            chip(u);
        }
        show();
    }

    private void changed() { if (onChange != null) onChange.run(); }

    private void chip(Up u) {
        if ((u.uri != null || u.url != null || u.key != null) && (isImage(u.name) || u.uri != null && (u.video() || u.pdf()))) tile(u);
        else {
            u.text = Ui.text(a, "", 13, Ui.FG);
            u.text.setPadding(Ui.dp(10), Ui.dp(6), Ui.dp(10), Ui.dp(6));
            u.text.setBackground(Ui.round(Ui.G100, 0, 14));
            u.text.setOnClickListener(v -> remove(u));
            u.chip = u.text;
        }
        place(u);
    }

    private void place(Up u) {
        ups.add(u);
        renumber();
        LinearLayout.LayoutParams p = u.text != null ? Ui.wrap() : new LinearLayout.LayoutParams(Ui.dp(72), Ui.dp(72));
        p.rightMargin = Ui.dp(6);
        p.gravity = Gravity.BOTTOM;
        chips.addView(u.chip, p);
        label(u);
        show();
    }

    /** An image about to be sent: its thumbnail, a remove badge on the corner, and a veil
     *  while it uploads (or when it failed). */
    private void tile(Up u) {
        FrameLayout f = new FrameLayout(a);
        ImageView iv = Images.tile(a, u.name);
        f.addView(iv, new FrameLayout.LayoutParams(Ui.dp(64), Ui.dp(64), Gravity.BOTTOM | Gravity.START));
        u.pic = iv;
        if (u.pdf()) {
            TextView icon = Ui.icon(a, FileKind.of(u.name, u.type).icon, 22, FileKind.of(u.name, u.type).tint);
            f.addView(icon, 0, new FrameLayout.LayoutParams(Ui.dp(64), Ui.dp(64), Gravity.BOTTOM | Gravity.START));
            iv.setBackground(Ui.round((FileKind.of(u.name, u.type).tint & 0xffffff) | 0x26000000, 0, 12));
        }
        if (u.video()) f.addView(Ui.icon(a, Ui.I_PLAY, 18, 0xffffffff), new FrameLayout.LayoutParams(Ui.dp(64), Ui.dp(64), Gravity.BOTTOM | Gravity.START));
        u.state = Ui.icon(a, Ui.I_LOADER, 18, 0xffffffff);
        u.state.setBackground(Ui.round(0x73000000, 0, 12));
        f.addView(u.state, new FrameLayout.LayoutParams(Ui.dp(64), Ui.dp(64), Gravity.BOTTOM | Gravity.START));
        TextView x = Ui.icon(a, Ui.I_X, 12, Ui.ON_INK);
        x.setBackground(Ui.round(Ui.INK, Ui.CARD, 11));
        x.setContentDescription("Remove " + u.name);
        x.setOnClickListener(v -> remove(u));
        f.addView(x, new FrameLayout.LayoutParams(Ui.dp(22), Ui.dp(22), Gravity.TOP | Gravity.END));
        u.badge = Images.number(a, 0);
        f.addView(u.badge, Ui.margins(new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.START), 4, 0, 0, 4));
        View.OnClickListener open = v -> {
            if (u.video() || u.pdf()) { outside(u); return; }
            if (u.uri == null && u.url == null) return; // still coming from the PC
            List<Images.Src> all = new ArrayList<>();
            int at = 0;
            for (Up o : ups) {
                if (o.uri != null && isImage(o.name)) { if (o == u) at = all.size(); all.add(new Images.Src(o.uri, o.name)); }
                else if (o.url != null) { if (o == u) at = all.size(); all.add(new Images.Src(hub, o.url, o.name)); }
            }
            Images.view(a, all, at);
        };
        // The whole tile (including its number and the space around the picture) opens it.
        // The remove button consumes its own tap before this container sees it.
        f.setContentDescription("Open " + u.name);
        f.setOnClickListener(open);
        if (u.uri != null) picture(u);
        else if (u.url != null) Images.image(a, hub, u.url, iv, THUMB, null);
        u.chip = f;
    }

    /** The tile's picture: the image itself, a video's first frame or a PDF's first page (else its type's icon). */
    private void picture(Up u) {
        if (u.pic == null) return;
        if (!u.video() && !u.pdf()) { Images.local(a, u.uri, THUMB, u.pic); return; }
        FilePreview.still(a, u.uri, u.pdf(), THUMB, b -> u.pic.setImageBitmap(b));
    }

    /** A video or PDF tapped: the phone's own app for it. */
    private void outside(Up u) {
        try {
            a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u.uri, u.type != null ? u.type : Inbox.mime(u.name, false)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (RuntimeException e) {
            Ui.toast(a, u.video() ? "No app can play it" : "No app on this phone opens " + u.name);
        }
    }

    private void remove(Up u) {
        int n = u.number;
        ups.remove(u);
        chips.removeView(u.chip);
        renumber();
        show();
        if (n > 0 && onImageGone != null) onImageGone.accept(n);
        changed();
    }

    /** The token of image `n` was erased in the text: the image goes too. */
    void removeImage(int n) {
        for (Up u : new ArrayList<>(ups)) {
            if (u.number != n) continue;
            ups.remove(u);
            chips.removeView(u.chip);
            renumber();
            show();
            changed();
            return;
        }
    }

    /** The images `tokens` name ({start, end, N}, TagList.images), by number. */
    Map<Integer, Up> named(List<int[]> tokens) {
        Map<Integer, Up> out = new HashMap<>();
        for (int[] t : tokens) for (Up u : ups) if (u.number == t[2]) out.put(t[2], u);
        return out;
    }

    /** A token copied or cut here was pasted: its image, back if it had left. Its number now. */
    int back(Up u) {
        if (!ups.contains(u)) {
            place(u);
            changed();
        }
        return u.number;
    }

    /** The numbers in order; the hub counts the images it would send as images. */
    private void renumber() {
        int n = 0;
        for (Up u : ups) {
            u.number = o.numbered && !u.dropped && numbered(u.name) ? ++n : 0;
            if (u.badge != null) {
                u.badge.setText("#" + u.number);
                u.badge.setVisibility(u.number > 0 ? View.VISIBLE : View.GONE);
            }
            if (u.text != null) label(u);
        }
    }

    int images() {
        int n = 0;
        for (Up u : ups) if (u.number > 0) n++;
        return n;
    }

    /** Whether the hub takes a file of this name for an image (src/images.rs `is_image`). */
    static boolean numbered(String name) {
        return isImage(name) && !name.toLowerCase().endsWith(".heic");
    }

    private Up add(Uri uri, Runnable done, boolean file) {
        Up u = new Up();
        u.uri = uri;
        u.name = name(uri);
        u.file = file;
        try { u.type = a.getContentResolver().getType(uri); } catch (Exception ignored) { }
        chip(u);
        if (u.number > 0 && onImage != null) onImage.accept(u.number);
        make(u, null, done);
        return u;
    }

    /** Off the main thread: the file here first (`get`), then ready for its message. */
    private void make(Up u, Ui.Job<Uri> get, Runnable done) {
        Ui.pool.execute(() -> {
            JSONObject r = null;
            try {
                if (get != null) {
                    u.uri = get.run();
                    Ui.main.post(() -> { if (!a.isDestroyed()) picture(u); });
                }
                r = o.ready.run(u);
            } catch (Exception e) {
                String why = Hub.why(e);
                Ui.main.post(() -> Ui.toast(a, u.name + ": " + why));
            }
            JSONObject got = r;
            if (got != null) u.id = got.optString("id");
            u.out = got;
            u.failed = got == null;
            Ui.main.post(() -> {
                label(u);
                if (u.failed && u.number > 0) {
                    int n = u.number;
                    u.dropped = true;
                    renumber();
                    if (onImageGone != null) onImageGone.accept(n);
                }
                if (done != null) done.run();
                changed();
            });
        });
    }

    /** Uploads u's file to the hub (POST /v1/upload), as it is; `max`: the bytes it may have (0: any). */
    static JSONObject upload(Activity a, Hub hub, Up u, String chat, long max) throws IOException {
        long size = size(a, u.uri);
        if (size >= 0) {
            fits(size, max);
            try (InputStream in = a.getContentResolver().openInputStream(u.uri)) { return hub.upload(u.name, chat, in, size); }
        }
        // Unknown size: spool it so the upload has a Content-Length.
        File tmp = File.createTempFile("up", null, a.getCacheDir());
        try {
            try (InputStream in = a.getContentResolver().openInputStream(u.uri); OutputStream o = new FileOutputStream(tmp)) {
                byte[] buf = new byte[1 << 16];
                long all = 0;
                for (int n; (n = in.read(buf)) > 0; ) {
                    fits(all += n, max);
                    o.write(buf, 0, n);
                }
            }
            try (InputStream in = new FileInputStream(tmp)) { return hub.upload(u.name, chat, in, tmp.length()); }
        } finally {
            tmp.delete();
        }
    }

    /** A photo's name once it's a JPEG. */
    static String jpegName(String name) { return name.replaceAll("\\.[^.]*$", "") + ".jpg"; }

    private static void fits(long size, long max) throws IOException {
        if (max > 0 && size > max) throw new IOException("It's over " + (max >> 20) + " MB");
    }

    /** A photo for a person's message: at most 1600 px on its longer side, as JPEG (bodies stay small). */
    static byte[] jpeg(Activity a, Uri uri) throws IOException {
        Bitmap b = Images.decode(a.getContentResolver(), uri, 1600);
        if (b == null) throw new IOException("Couldn't read that image");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 85, out);
        return out.toByteArray();
    }

    private void label(Up u) {
        if (u.state != null) {
            u.state.setVisibility(u.failed || !u.ready() ? View.VISIBLE : View.GONE);
            u.state.setText(u.failed ? Ui.I_ALERT : Ui.I_LOADER);
            u.state.setTextColor(u.failed ? Ui.RED : 0xffffffff);
            u.state.setContentDescription(u.failed ? u.name + " failed to upload" : "Uploading " + u.name);
            return;
        }
        String state = u.failed ? "  failed" : !u.ready() ? "  …" : "";
        u.text.setText((u.number > 0 ? "#" + u.number + " " : "") + (isImage(u.name) ? "▣ " : "▤ ") + u.name + state + "  ✕");
        u.text.setTextColor(u.failed ? Ui.RED : !u.ready() ? Ui.G700 : Ui.FG);
    }

    private boolean hidden;

    /** The strip isn't shown while the composer writes to someone these files aren't for (Persons' AI). */
    void hide(boolean on) {
        hidden = on;
        view.setVisibility(hidden || ups.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void show() {
        hide(hidden);
        if (onShow != null) onShow.run();
    }

    boolean busy() {
        for (Up u : ups) if (!u.ready() && !u.failed) return true;
        return false;
    }

    /** Why a message to a person waits (null: it can go): a file still on its way, or one that failed, which is
     *  never left out without a word. */
    /** Off the UI thread: waits for files taken out of the strip while they upload (a message sent
     *  meanwhile, its outbox); null once all are up, else why not. */
    static String waitUploads(List<Up> list, long maxMs) throws InterruptedException {
        long until = System.currentTimeMillis() + maxMs;
        for (;;) {
            boolean busy = false;
            for (Up u : list) {
                if (u.failed) return u.name + " didn't upload";
                if (!u.ready()) busy = true;
            }
            if (!busy) return null;
            if (System.currentTimeMillis() > until) return "The files took too long to upload";
            Thread.sleep(300);
        }
    }

    String waits() { return waits(false); }

    /** As waits(); uploading: files still on their way may go with the message (its outbox waits for them). */
    String waits(boolean uploading) {
        if (busy() && !uploading) return "Still uploading…";
        for (Up u : ups) if (u.failed) return u.name + " wasn't attached: remove it, or add it again";
        if (room() < 0) return o.full; // put back beside newer ones
        return null;
    }

    int count() { return ups.size(); }

    /** What the files are in the message (Opts.ready's answers). */
    JSONArray outs() {
        JSONArray r = new JSONArray();
        for (Up u : ups) if (u.out != null && !u.failed) r.put(u.out);
        return r;
    }

    /** The files, taken out of the strip (a message goes), for putBack if it doesn't. */
    List<Up> take() {
        List<Up> was = new ArrayList<>(ups);
        clear();
        return was;
    }

    /** A message that didn't go: its files back, before any attached since. */
    void putBack(List<Up> was) {
        List<Up> since = take();
        for (Up u : was) place(u);
        for (Up u : since) place(u);
    }

    boolean any() { return !ups.isEmpty(); }

    JSONArray ids() {
        JSONArray a = new JSONArray();
        for (Up u : ups) if (u.id != null) a.put(u.id);
        return a;
    }

    void clear() {
        ups.clear();
        chips.removeAllViews();
        show();
    }

    /** The file's name; an image without an image extension (a pasted one is often just a
     *  number) gets one from its type, so the hub and the agent see an image. */
    private String name(Uri uri) {
        String n = null;
        try (Cursor c = a.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            int i = c == null ? -1 : c.getColumnIndex(OpenableColumns.DISPLAY_NAME); // some providers send other columns
            if (i >= 0 && c.moveToFirst() && c.getString(i) != null) n = c.getString(i);
        } catch (Exception ignored) { }
        if (n == null) {
            String s = uri.getLastPathSegment();
            n = s == null || s.isEmpty() ? "pasted" : s.substring(s.lastIndexOf('/') + 1);
        }
        String t = null;
        try { t = a.getContentResolver().getType(uri); } catch (Exception ignored) { }
        if (t != null && t.startsWith("image/") && !isImage(n)) {
            String ext = t.substring(6).toLowerCase();
            ext = ext.equals("jpeg") ? "jpg" : ext.equals("heif") ? "heic" : ext.replaceAll("[^a-z0-9].*", "");
            n = n + "." + (ext.isEmpty() ? "png" : ext);
        }
        return n;
    }

    private static long size(Activity a, Uri uri) {
        try (Cursor c = a.getContentResolver().query(uri, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            int i = c == null ? -1 : c.getColumnIndex(OpenableColumns.SIZE);
            if (i >= 0 && c.moveToFirst() && !c.isNull(i)) return c.getLong(i);
        } catch (Exception ignored) { }
        return -1;
    }

    static boolean isImage(String n) {
        String l = n.toLowerCase();
        return l.endsWith(".png") || l.endsWith(".jpg") || l.endsWith(".jpeg") || l.endsWith(".webp") || l.endsWith(".gif") || l.endsWith(".heic");
    }

    // ---- pasting images ----

    static final String[] IMAGES = {"image/*", "image/png", "image/jpeg", "image/gif", "image/webp"};

    /** A composer's text box. An image pasted (long press › Paste, the keyboard's clipboard or its
     *  image and GIF insertion) is attached instead of pasted as its address; text pastes as ever.
     *  Android 12+ hands all of these to one OnReceiveContentListener; before, paste and the
     *  keyboard's commitContent come apart. */
    static class Field extends EditText {
        final Attach attach;
        private ActionMode menu; // the floating Paste toolbar while it shows

        Field(Context c, Attach attach) {
            super(c);
            this.attach = attach;
            if (attach == null) return;
            if (Build.VERSION.SDK_INT >= 31) Receive.on(this, attach);
            // An image paste changes no text, so the toolbar would stay up: attached() closes it.
            ActionMode.Callback keep = new ActionMode.Callback() {
                @Override public boolean onCreateActionMode(ActionMode m, Menu x) { menu = m; return true; }
                @Override public boolean onPrepareActionMode(ActionMode m, Menu x) { return false; }
                @Override public boolean onActionItemClicked(ActionMode m, MenuItem i) { return false; }
                @Override public void onDestroyActionMode(ActionMode m) { if (menu == m) menu = null; }
            };
            setCustomInsertionActionModeCallback(keep);
            setCustomSelectionActionModeCallback(keep);
        }

        /** A clip this box pastes its own way (Composer: a message copied with its images); false: it isn't one. */
        boolean pasteCopy(ClipData from) { return false; }

        /** Images went to the attachments: the Paste toolbar has done its job. */
        void attached() {
            post(() -> { if (menu != null) menu.finish(); });
        }

        @Override public InputConnection onCreateInputConnection(EditorInfo out) {
            InputConnection ic = super.onCreateInputConnection(out);
            if (attach == null || Build.VERSION.SDK_INT >= 31 || ic == null) return ic;
            out.contentMimeTypes = IMAGES;
            return new InputConnectionWrapper(ic, false) {
                @Override public boolean commitContent(InputContentInfo info, int flags, android.os.Bundle opts) {
                    if ((flags & InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION) != 0) {
                        try { info.requestPermission(); } catch (Exception e) { return false; }
                    }
                    attach.paste(info.getContentUri(), info::releasePermission);
                    return true;
                }
            };
        }

        @Override public boolean onTextContextMenuItem(int id) {
            if (attach != null && Build.VERSION.SDK_INT < 31 && (id == android.R.id.paste || id == android.R.id.pasteAsPlainText) && pasteImages()) return true;
            return super.onTextContextMenuItem(id);
        }

        /** Attaches the clipboard's images and types its text; false when it holds no image. */
        private boolean pasteImages() {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = cm == null ? null : cm.getPrimaryClip();
            if (clip == null) return false;
            if (pasteCopy(clip)) return true;
            List<Uri> images = new ArrayList<>();
            StringBuilder text = new StringBuilder();
            for (int i = 0; i < clip.getItemCount(); i++) {
                ClipData.Item it = clip.getItemAt(i);
                boolean image = it.getUri() != null && image(getContext(), it.getUri(), clip.getDescription());
                if (image) images.add(it.getUri());
                // An item can hold an image and its text both (a message copied with its image).
                if (it.getText() != null) text.append(it.getText());
            }
            if (images.isEmpty()) return false;
            for (Uri u : images) attach.paste(u, null);
            attached();
            if (text.length() > 0) {
                int a = Math.max(0, getSelectionStart()), b = Math.max(0, getSelectionEnd());
                getText().replace(Math.min(a, b), Math.max(a, b), text);
            }
            return true;
        }
    }

    /** Android 12+: paste, drag and drop and the keyboard all arrive here; what isn't an image
     *  goes on to the text box as usual. */
    private static final class Receive {
        static void on(Field e, Attach attach) {
            e.setOnReceiveContentListener(IMAGES, (v, payload) -> {
                ClipData all = payload.getClip();
                if (e.pasteCopy(all)) return null;
                ClipData rest = null;
                boolean took = false;
                for (int i = 0; i < all.getItemCount(); i++) {
                    ClipData.Item it = all.getItemAt(i);
                    ClipData.Item left = it;
                    if (it.getUri() != null && image(v.getContext(), it.getUri(), all.getDescription())) {
                        attach.paste(it.getUri(), null);
                        took = true;
                        // An item can hold an image and its text both (a message copied with its image): the text goes on.
                        left = it.getText() != null && it.getText().length() > 0 ? new ClipData.Item(it.getText()) : null;
                    }
                    if (left == null) continue;
                    if (rest == null) rest = new ClipData(all.getDescription(), left);
                    else rest.addItem(left);
                }
                if (took) e.attached();
                return rest == null ? null : new ContentInfo.Builder(payload).setClip(rest).build();
            });
        }
    }
}
