package dev.harbor.app;

/** An SVG path's `d`, as absolute moves, lines, cubic curves and closes (arcs and quadratics become cubics). Every
 *  command, with numbers and an arc's flags packed as SVG allows ("a1 1 0 01.5.5"). Plain Java: Android's own parser
 *  isn't public, and this one is unit tested (SvgPathTest). */
final class SvgPath {
    interface Sink {
        void move(double x, double y);
        void line(double x, double y);
        void cubic(double x1, double y1, double x2, double y2, double x, double y);
        void close();
    }

    private final String d;
    private final Sink out;
    private int i;

    private SvgPath(String d, Sink out) { this.d = d; this.out = out; }

    /** Draws `d` into `out`; throws IllegalArgumentException on a path that isn't one. */
    static void parse(String d, Sink out) { new SvgPath(d, out).run(); }

    private void skip() {
        while (i < d.length() && (d.charAt(i) == ',' || Character.isWhitespace(d.charAt(i)))) i++;
    }

    private static boolean digit(char c) { return c >= '0' && c <= '9'; }

    private double num() {
        skip();
        int s = i;
        if (i < d.length() && (d.charAt(i) == '-' || d.charAt(i) == '+')) i++;
        while (i < d.length() && digit(d.charAt(i))) i++;
        if (i < d.length() && d.charAt(i) == '.') {
            i++;
            while (i < d.length() && digit(d.charAt(i))) i++;
        }
        if (i < d.length() && (d.charAt(i) == 'e' || d.charAt(i) == 'E')) {
            i++;
            if (i < d.length() && (d.charAt(i) == '-' || d.charAt(i) == '+')) i++;
            while (i < d.length() && digit(d.charAt(i))) i++;
        }
        try {
            return Double.parseDouble(d.substring(s, i));
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("no number at " + s);
        }
    }

    /** An arc's flag: one character, whatever follows it. */
    private boolean flag() {
        skip();
        char c = i < d.length() ? d.charAt(i++) : ' ';
        if (c != '0' && c != '1') throw new IllegalArgumentException("no arc flag at " + (i - 1));
        return c == '1';
    }

    private void run() {
        double x = 0, y = 0, sx = 0, sy = 0; // the point, the subpath's start
        double cx = 0, cy = 0; // the last curve's second control point (S, T mirror it)
        char cmd = 0, prev = 0;
        for (skip(); i < d.length(); skip()) {
            char c = d.charAt(i);
            if (Character.isLetter(c)) { cmd = c; i++; }
            else if (cmd == 0 || cmd == 'Z' || cmd == 'z') throw new IllegalArgumentException("no command at " + i);
            else if (cmd == 'M') cmd = 'L';
            else if (cmd == 'm') cmd = 'l';
            boolean rel = Character.isLowerCase(cmd);
            double ox = rel ? x : 0, oy = rel ? y : 0;
            char up = Character.toUpperCase(cmd);
            if (prev == 0 && up != 'M') throw new IllegalArgumentException("a path starts with a move");
            switch (up) {
                case 'M':
                    x = sx = ox + num(); y = sy = oy + num();
                    out.move(x, y);
                    break;
                case 'L':
                    x = ox + num(); y = oy + num();
                    out.line(x, y);
                    break;
                case 'H':
                    x = ox + num();
                    out.line(x, y);
                    break;
                case 'V':
                    y = oy + num();
                    out.line(x, y);
                    break;
                case 'C':
                case 'S': {
                    double x1 = x, y1 = y;
                    if (up == 'C') { x1 = ox + num(); y1 = oy + num(); }
                    else if (prev == 'C' || prev == 'S') { x1 = 2 * x - cx; y1 = 2 * y - cy; }
                    cx = ox + num(); cy = oy + num();
                    x = ox + num(); y = oy + num();
                    out.cubic(x1, y1, cx, cy, x, y);
                    break;
                }
                case 'Q':
                case 'T': {
                    double qx = x, qy = y;
                    if (up == 'Q') { qx = ox + num(); qy = oy + num(); }
                    else if (prev == 'Q' || prev == 'T') { qx = 2 * x - cx; qy = 2 * y - cy; }
                    double x0 = x, y0 = y;
                    x = ox + num(); y = oy + num();
                    out.cubic(x0 + 2 * (qx - x0) / 3, y0 + 2 * (qy - y0) / 3, x + 2 * (qx - x) / 3, y + 2 * (qy - y) / 3, x, y);
                    cx = qx; cy = qy;
                    break;
                }
                case 'A': {
                    double rx = num(), ry = num(), turn = num();
                    boolean large = flag(), sweep = flag();
                    double x0 = x, y0 = y;
                    x = ox + num(); y = oy + num();
                    arc(x0, y0, Math.abs(rx), Math.abs(ry), Math.toRadians(turn), large, sweep, x, y);
                    break;
                }
                case 'Z':
                    out.close();
                    x = sx; y = sy;
                    break;
                default:
                    throw new IllegalArgumentException("unknown command " + cmd);
            }
            prev = up;
        }
    }

    /** SVG's endpoint arc (its implementation notes, F.6.5) as cubics of a quarter turn at most. */
    private void arc(double x0, double y0, double rx, double ry, double phi, boolean large, boolean sweep, double x, double y) {
        if (x0 == x && y0 == y) return;
        if (rx == 0 || ry == 0) { out.line(x, y); return; }
        double cos = Math.cos(phi), sin = Math.sin(phi);
        double hx = (x0 - x) / 2, hy = (y0 - y) / 2;
        double px = cos * hx + sin * hy, py = cos * hy - sin * hx;
        double grow = px * px / (rx * rx) + py * py / (ry * ry);
        if (grow > 1) { rx *= Math.sqrt(grow); ry *= Math.sqrt(grow); }
        double q = rx * rx * py * py + ry * ry * px * px;
        double k = Math.sqrt(Math.max(0, (rx * rx * ry * ry - q) / q)) * (large == sweep ? -1 : 1);
        double ccx = k * rx * py / ry, ccy = -k * ry * px / rx;
        double mx = cos * ccx - sin * ccy + (x0 + x) / 2, my = sin * ccx + cos * ccy + (y0 + y) / 2;
        double a = Math.atan2((py - ccy) / ry, (px - ccx) / rx);
        double span = Math.atan2((-py - ccy) / ry, (-px - ccx) / rx) - a;
        if (sweep && span < 0) span += 2 * Math.PI;
        if (!sweep && span > 0) span -= 2 * Math.PI;
        int n = Math.max(1, (int) Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-9));
        double step = span / n, t = 4 / 3.0 * Math.tan(step / 4);
        for (int s = 0; s < n; s++, a += step) {
            double c1 = Math.cos(a), s1 = Math.sin(a), c2 = Math.cos(a + step), s2 = Math.sin(a + step);
            double ux = rx * (c1 - t * s1), uy = ry * (s1 + t * c1), vx = rx * (c2 + t * s2), vy = ry * (s2 - t * c2);
            boolean last = s == n - 1;
            out.cubic(mx + cos * ux - sin * uy, my + sin * ux + cos * uy, mx + cos * vx - sin * vy, my + sin * vx + cos * vy,
                    last ? x : mx + cos * rx * c2 - sin * ry * s2, last ? y : my + sin * rx * c2 + cos * ry * s2);
        }
    }
}
