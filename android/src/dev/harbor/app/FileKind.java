package dev.harbor.app;

import java.util.Locale;

/** What a file is and what its card says, apart from Android: its kind, icon and colour by its name or MIME type, its
 *  "PDF · 2 pages · 65 KB", and where a message's pictures go. The desktop's lists (ts/packages/net/src/filekind.ts,
 *  ui's filecards.ts); tested on the build's JVM (test/FileKindTest.java). */
final class FileKind {
    static final String IMAGE = "image", VIDEO = "video", AUDIO = "audio", PDF = "pdf", FILE = "file";

    private static final String PICTURES = " png jpg jpeg jfif gif webp avif tif tiff svg bmp heic heif ico jxl tga ";
    private static final String VIDEOS = " mp4 m4v mov webm mkv avi 3gp mpg mpeg mpv ogv wmv flv ts mts m2ts ";
    private static final String AUDIOS = " mp3 ogg oga opus wav m4a aac flac wma amr weba aiff ";
    /** The videos the PC serves to the viewer (media.ts VIDEO_EXTS). */
    private static final String PLAYED = " mp4 webm mov m4v 3gp mkv ";

    private static final int BLUE = 0xff3b82f6, GREEN = 0xff16a34a, ORANGE = 0xffea580c, PURPLE = 0xff8b5cf6, RED = 0xffdc2626,
            PINK = 0xffdb2777, AMBER = 0xffd97706, TEAL = 0xff0d9488, GRAY = 0xff6b7280;
    private static final String TEXT = "", CODE = "", ZIP = "", PHONE = "", PICTURE = "", CLIP = "",
            SOUND = "", INSTALL = "", OTHER = "";

    private static final Object[][] FILES = {
        {" doc docx odt rtf pages ", TEXT, BLUE},
        {" xls xlsx ods csv tsv numbers ", TEXT, GREEN},
        {" ppt pptx odp key ", TEXT, ORANGE},
        {" txt md log toml ", TEXT, GRAY},
        {" json xml yaml yml html htm css js ts py sql sh ", CODE, TEAL},
        {" zip rar 7z tar gz tgz bz2 xz zst ", ZIP, AMBER},
        {" apk aab ipa ", PHONE, GREEN},
        {" deb rpm dmg exe msi appimage pkg ", INSTALL, GRAY},
        {" psd ai fig sketch xcf ", PICTURE, PINK},
    };

    private static final String[][] MIMES = {
        {"application/pdf", "pdf"}, {"application/zip", "zip"}, {"application/x-zip-compressed", "zip"}, {"application/vnd.rar", "rar"},
        {"application/x-7z-compressed", "7z"}, {"application/msword", "doc"},
        {"application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"}, {"application/vnd.ms-excel", "xls"},
        {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"}, {"application/vnd.ms-powerpoint", "ppt"},
        {"application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"},
        {"application/vnd.android.package-archive", "apk"}, {"text/csv", "csv"}, {"text/plain", "txt"}, {"application/json", "json"},
        {"image/jpeg", "jpg"}, {"image/png", "png"}, {"image/webp", "webp"}, {"image/gif", "gif"}, {"image/heic", "heic"},
        {"image/heif", "heif"}, {"image/bmp", "bmp"}, {"video/mp4", "mp4"}, {"video/quicktime", "mov"}, {"video/webm", "webm"},
        {"audio/mpeg", "mp3"}, {"audio/ogg", "ogg"},
    };

    final String kind, icon;
    /** The extension, upper case; "" without one. */
    final String ext;
    final int tint;

    private FileKind(String kind, String ext, String icon, int tint) {
        this.kind = kind;
        this.ext = ext;
        this.icon = icon;
        this.tint = tint;
    }

    static String extOf(String name) {
        String base = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        int dot = base.lastIndexOf('.');
        return dot > 0 ? base.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
    }

    /** By its name's extension, else by its MIME type. */
    static FileKind of(String name, String mime) {
        String e = extOf(name);
        if (e.isEmpty() && mime != null) {
            String m = mime.split(";")[0].trim().toLowerCase(Locale.ROOT);
            for (String[] p : MIMES) if (p[0].equals(m)) e = p[1];
        }
        String in = " " + e + " ", ext = e.toUpperCase(Locale.ROOT);
        if (!e.isEmpty()) {
            if (PICTURES.contains(in)) return new FileKind(IMAGE, ext, PICTURE, PINK);
            if (VIDEOS.contains(in)) return new FileKind(VIDEO, ext, CLIP, PURPLE);
            if (AUDIOS.contains(in)) return new FileKind(AUDIO, ext, SOUND, ORANGE);
            if (e.equals("pdf")) return new FileKind(PDF, ext, TEXT, RED);
            for (Object[] f : FILES) if (((String) f[0]).contains(in)) return new FileKind(FILE, ext, (String) f[1], (Integer) f[2]);
        }
        return new FileKind(FILE, ext, OTHER, GRAY);
    }

    boolean is(String k) { return kind.equals(k); }

    /** Whether the viewer plays it from the PC. */
    boolean played() { return is(VIDEO) && PLAYED.contains(" " + ext.toLowerCase(Locale.ROOT) + " "); }

    /** The extension as its tile has room for it. */
    String shortExt() { return ext.length() > 5 ? ext.substring(0, 4) : ext; }

    /** "PDF · 2 pages · 65 KB", "MP4 · 0:42 · 2.5 MB": each part when known (0 pages or seconds, -1 bytes: not). */
    String meta(long size, int pages, double secs) {
        StringBuilder b = new StringBuilder(ext);
        if (secs > 0) add(b, length(secs));
        if (pages > 0) add(b, pages == 1 ? "1 page" : pages + " pages");
        if (size >= 0) add(b, size(size));
        return b.toString();
    }

    private static void add(StringBuilder b, String s) { b.append(b.length() > 0 ? " · " : "").append(s); }

    /** "980 B", "812 KB", "2.5 MB", "12 MB". */
    static String size(long n) {
        if (n < 1000) return Math.max(0, n) + " B";
        String[] units = { "KB", "MB", "GB", "TB" };
        double v = n / 1024.0;
        int u = 0;
        while (v >= 1000 && u < units.length - 1) { v /= 1024; u++; }
        return (v < 10 && u > 0 ? String.format(Locale.ROOT, "%.1f", v) : String.valueOf(Math.round(v))) + " " + units[u];
    }

    /** "0:07", "4:32", "1:02:05". */
    static String length(double secs) {
        long s = Math.max(0, Math.round(secs)), h = s / 3600, m = s % 3600 / 60;
        String ss = String.format(Locale.ROOT, "%02d", s % 60);
        return h > 0 ? h + ":" + String.format(Locale.ROOT, "%02d", m) + ":" + ss : m + ":" + ss;
    }

    /** "Downloading 34% · 4.2 MB of 12 MB". */
    static String progress(long done, long total) {
        if (total <= 0) return "Downloading… " + size(done);
        return "Downloading " + Math.min(100, done * 100 / total) + "% · " + size(done) + " of " + size(total);
    }

    static boolean isApk(String name) { return "apk".equals(extOf(name)); }

    /** A message's pictures as filecards.ts `pictureGrid` places them, in a box at most `max` wide: each one's
     *  {x, y, w, h}, then the box's {w, h}. `dims`: {w, h, 1 for a video} (0: not known). */
    static int[][] grid(int[][] dims, int max, int maxH, int cellH, int gap) {
        int n = dims.length;
        int[][] out = new int[n + 1][];
        if (n == 0) { out[0] = new int[] { 0, 0 }; return out; }
        if (n == 1) {
            int w = dims[0][0], h = dims[0][1];
            int[] box;
            if (w <= 0 || h <= 0) box = new int[] { max, dims[0][2] != 0 ? max * 9 / 16 : max * 66 / 100 };
            else {
                // Unlike the desktop's, a small one fills the width: a phone's pixels are small.
                double k = Math.min((double) max / w, (double) maxH / h);
                box = new int[] { Math.max(gap * 6, (int) Math.round(w * k)), Math.max(gap * 6, (int) Math.round(h * k)) };
            }
            out[0] = new int[] { 0, 0, box[0], box[1] };
            out[1] = box;
            return out;
        }
        int half = (max - gap) / 2;
        for (int i = 0; i < n; i++) {
            boolean alone = i == n - 1 && i % 2 == 0;
            out[i] = new int[] { alone || i % 2 == 0 ? 0 : half + gap, i / 2 * (cellH + gap), alone ? max : half, cellH };
        }
        int rows = (n + 1) / 2;
        out[n] = new int[] { max, rows * cellH + (rows - 1) * gap };
        return out;
    }
}
