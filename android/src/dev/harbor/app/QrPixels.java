package dev.harbor.app;

/** A QR code's pixels (WhatsApp's link), kept free of Android so QrPixelsTest runs it on a plain JVM. */
final class QrPixels {
    private QrPixels() { }

    /** White modules around the QR code, as the standard asks. */
    static final int QUIET = 4;

    /** The QR's width in modules, quiet zone included (`rows`: the hub's `qr.rows`, '0'/'1'). */
    static int modules(String[] rows) {
        int n = rows.length;
        for (String r : rows) n = Math.max(n, r == null ? 0 : r.length());
        return n + 2 * QUIET;
    }

    /** The QR as ARGB pixels, `scale` pixels a module, black on white with the quiet zone: a
     *  square of side modules(rows) * scale. Anything but '1' is white. */
    static int[] pixels(String[] rows, int scale) {
        int side = modules(rows) * scale;
        int[] px = new int[side * side];
        java.util.Arrays.fill(px, 0xffffffff);
        for (int y = 0; y < rows.length; y++) {
            String r = rows[y];
            if (r == null) continue;
            for (int x = 0; x < r.length(); x++) {
                if (r.charAt(x) != '1') continue;
                int x0 = (x + QUIET) * scale, y0 = (y + QUIET) * scale;
                for (int dy = 0; dy < scale; dy++) java.util.Arrays.fill(px, (y0 + dy) * side + x0, (y0 + dy) * side + x0 + scale, 0xff000000);
            }
        }
        return px;
    }

    /** The biggest whole number of pixels a module that keeps the QR within `max` pixels (at least 1). */
    static int scale(String[] rows, int max) {
        return Math.max(1, max / modules(rows));
    }
}
