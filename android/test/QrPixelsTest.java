package dev.harbor.app;

/** A QR code's pixels (QrPixels). Plain JVM, no Android: build.sh runs it before packaging. */
public class QrPixelsTest {
    private static int failed;

    private static void same(Object got, Object want, String what) {
        if (String.valueOf(got).equals(String.valueOf(want))) return;
        failed++;
        System.err.println("FAIL " + what + ": got " + got + ", want " + want);
    }

    public static void main(String[] args) {
        // A 3×3 code: a quiet zone of 4 modules on each side, 2 pixels a module.
        String[] rows = { "101", "010", "001" };
        same(QrPixels.modules(rows), 11, "modules with the quiet zone");
        int[] px = QrPixels.pixels(rows, 2);
        int side = 22;
        same(px.length, side * side, "pixel count");
        java.util.function.BiFunction<Integer, Integer, Integer> at = (x, y) -> px[y * side + x];
        same(Integer.toHexString(at.apply(0, 0)), "ffffffff", "the corner is quiet");
        same(Integer.toHexString(at.apply(7, 7)), "ffffffff", "just before the code: white");
        same(Integer.toHexString(at.apply(8, 8)), "ff000000", "module (0,0) black");
        same(Integer.toHexString(at.apply(9, 9)), "ff000000", "module (0,0) is 2 px wide");
        same(Integer.toHexString(at.apply(10, 8)), "ffffffff", "module (1,0) white");
        same(Integer.toHexString(at.apply(10, 10)), "ff000000", "module (1,1) black");
        same(Integer.toHexString(at.apply(12, 12)), "ff000000", "module (2,2) black");
        same(Integer.toHexString(at.apply(14, 14)), "ffffffff", "after the code: white");
        int black = 0;
        for (int p : px) if (p == 0xff000000) black++;
        same(black, 4 * 4, "four black modules of 2×2 pixels");
        // Ragged or odd rows: anything but '1' is white, a short row pads.
        same(QrPixels.modules(new String[] { "1", "0110" }), 12, "the widest row counts");
        same(QrPixels.pixels(new String[] { "x1" }, 1)[4 * 10 + 5], 0xff000000, "only '1' is black");
        // Whole pixels a module that fit.
        same(QrPixels.scale(rows, 220), 20, "scale to fit 220 px");
        same(QrPixels.scale(rows, 5), 1, "never below one pixel");
        if (failed > 0) { System.err.println(failed + " check(s) failed"); System.exit(1); }
        System.out.println("QrPixelsTest ok");
    }
}
