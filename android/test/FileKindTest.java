package dev.harbor.app;

/** What a file is and its card says (FileKind): run on the build's JVM (android/build.sh). */
public final class FileKindTest {
    static int fails;

    static void eq(Object got, Object want, String what) {
        if (!got.equals(want)) { System.out.println("FAIL " + what + ": " + got + " != " + want); fails++; }
    }

    public static void main(String[] args) {
        eq(FileKind.size(812), "812 B", "bytes");
        eq(FileKind.size(14 * 1024), "14 KB", "KB, whole");
        eq(FileKind.size((long) (3.44 * (1 << 20))), "3.4 MB", "MB, one decimal under 10");
        eq(FileKind.size(12L << 20), "12 MB", "MB, whole from 10");
        eq(FileKind.size(3L << 30), "3.0 GB", "GB");
        eq(FileKind.progress(5L << 20, 20L << 20), "Downloading 25% · 5.0 MB of 20 MB", "with a total");
        eq(FileKind.progress(2048, -1), "Downloading… 2 KB", "no total yet");
        eq(FileKind.isApk("schedule-fixer-debug.APK"), true, "an APK");
        eq(FileKind.isApk("notes.pdf"), false, "not an APK");
        eq(FileKind.of("contract.PDF", null).kind, "pdf", "a PDF, any case");
        eq(FileKind.of("comprovante", "application/pdf; x=1").ext, "PDF", "by its MIME type");
        eq(FileKind.of("a.pdf", "application/octet-stream").kind, "pdf", "its name first");
        for (String n : new String[] { "a.JPG", "b.png", "c.webp", "d.gif", "e.heic" }) eq(FileKind.of(n, null).kind, "image", n);
        eq(FileKind.of("a.mp4", null).played(), true, "the viewer plays an MP4");
        eq(FileKind.of("a.avi", null).kind + FileKind.of("a.avi", null).played(), "videofalse", "but not an AVI");
        eq(FileKind.of("README", null).kind + FileKind.of(".bashrc", null).ext, "file", "no extension");
        eq(FileKind.of("report.docx", null).tint == FileKind.of("sheet.xlsx", null).tint, false, "each type its colour");
        eq(FileKind.of("a.appimage", null).shortExt(), "APPI", "a long extension cut");
        eq(FileKind.of("a.pdf", null).meta(66_560, 2, 0), "PDF · 2 pages · 65 KB", "a PDF's line");
        eq(FileKind.of("a.pdf", null).meta(-1, 1, 0), "PDF · 1 page", "one page, no size");
        eq(FileKind.of("a.mp4", null).meta(2_621_440, 0, 42), "MP4 · 0:42 · 2.5 MB", "a video's line");
        eq(FileKind.length(3725), "1:02:05", "hours");
        int[][] one = FileKind.grid(new int[][] {{ 1080, 2340, 0 }}, 280, 320, 180, 6);
        eq(one[0][2] + "x" + one[0][3], "148x320", "one keeps its shape");
        eq(FileKind.grid(new int[][] {{ 0, 0, 1 }}, 320, 320, 180, 6)[1][1], 180, "a video of unknown size is 16:9");
        int[][] three = FileKind.grid(new int[3][3], 280, 320, 180, 6);
        eq(three[0][2] + " " + three[1][0] + " " + three[2][2] + " " + three[3][1], "137 143 280 366", "two by two, the odd one wide");
        if (fails > 0) System.exit(1);
    }
}
