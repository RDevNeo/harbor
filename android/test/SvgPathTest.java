package dev.harbor.app;

import java.util.Locale;

/** The brands' logos: the SVG path parser (SvgPath) and every logo's path (BrandPaths). Plain JVM, no Android.
 *  With "dump" it prints each logo as absolute commands ("kind d"), to compare with the original svg. */
public class SvgPathTest {
    private static int failed;

    private static void same(Object got, Object want, String what) {
        if (!String.valueOf(got).equals(String.valueOf(want))) { failed++; System.err.println("FAIL " + what + ": got " + got + ", want " + want); }
    }

    /** What a path draws, as absolute commands; its points' bounds. */
    private static final class Rec implements SvgPath.Sink {
        final StringBuilder s = new StringBuilder();
        final int digits;
        double minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
        Rec(int digits) { this.digits = digits; }
        private void pt(double x, double y) {
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
        private String n(double v) { return String.format(Locale.ROOT, "%." + digits + "f", v == 0 ? 0.0 : v); }
        private void add(String c, double... v) {
            if (s.length() > 0) s.append(' ');
            s.append(c);
            for (int i = 0; i < v.length; i++) s.append(i == 0 ? "" : " ").append(n(v[i]));
        }
        @Override public void move(double x, double y) { add("M", x, y); pt(x, y); }
        @Override public void line(double x, double y) { add("L", x, y); pt(x, y); }
        @Override public void cubic(double a, double b, double c, double d, double x, double y) { add("C", a, b, c, d, x, y); pt(x, y); }
        @Override public void close() { add("Z"); }
    }

    private static String draw(String d) {
        Rec r = new Rec(2);
        SvgPath.parse(d, r);
        return r.s.toString();
    }

    private static void bad(String d, String what) {
        try { SvgPath.parse(d, new Rec(2)); same("parsed", "refused", what); } catch (IllegalArgumentException ok) { /* refused */ }
    }

    public static void main(String[] args) {
        if (args.length > 0 && args[0].equals("dump")) {
            for (String k : BrandPaths.KINDS) {
                Rec r = new Rec(5);
                SvgPath.parse(BrandPaths.of(k), r);
                System.out.println(k + " " + r.s);
            }
            return;
        }
        same(draw("M1 2L3,4H5V6z"), "M1.00 2.00 L3.00 4.00 L5.00 4.00 L5.00 6.00 Z", "absolute lines");
        same(draw("m1 2 2 2h2v2zl1 0"), "M1.00 2.00 L3.00 4.00 L5.00 4.00 L5.00 6.00 Z L2.00 2.00", "relative; more pairs after a move are lines; back to the start after z");
        same(draw("M0 0l1.5.5-.5-1e1"), "M0.00 0.00 L1.50 0.50 L1.00 -9.50", "packed numbers");
        same(draw("M1 1m2 2l1 1"), "M1.00 1.00 M3.00 3.00 L4.00 4.00", "a relative move after an open subpath");
        same(draw("M0 0C1 1 2 1 3 0s2-1 3 0"), "M0.00 0.00 C1.00 1.00 2.00 1.00 3.00 0.00 C4.00 -1.00 5.00 -1.00 6.00 0.00", "a smooth curve mirrors the control point");
        same(draw("M1 1S2 2 3 3"), "M1.00 1.00 C1.00 1.00 2.00 2.00 3.00 3.00", "a smooth curve with nothing to mirror");
        same(draw("M0 0Q3 3 6 0t6 0"), "M0.00 0.00 C2.00 2.00 4.00 2.00 6.00 0.00 C8.00 -2.00 10.00 -2.00 12.00 0.00", "quadratics as cubics");
        same(draw("M1 0A1 1 0 0 1 0 1"), "M1.00 0.00 C1.00 0.55 0.55 1.00 0.00 1.00", "a quarter circle");
        same(draw("M1 0A1 1 0 0 0 0 1"), "M1.00 0.00 C0.45 0.00 0.00 0.45 0.00 1.00", "the other way round");
        same(draw("M0 0a1 1 0 01.5.5"), draw("M0 0a1 1 0 0 1 0.5 0.5"), "packed flags");
        same(draw("M0 0a1 1 0 11.5.5 1 1 0 00-.5-.5"), draw("M0 0 a1 1 0 1 1 .5 .5 a1 1 0 0 0 -.5 -.5"), "packed flags, the arc repeated");
        same(draw("M0 0a1 1 0 0 1 4 0"), draw("M0 0a2 2 0 0 1 4 0"), "radii too small grow");
        same(draw("M0 0A0 1 0 0 1 2 2"), "M0.00 0.00 L2.00 2.00", "no radius is a line");
        bad("L1 1", "no move first");
        bad("M1", "a missing number");
        bad("M0 0a1 1 0 2 1 1 1", "a bad flag");
        bad("M0 0z1 1", "numbers after z");
        bad("M0 0b1 1", "an unknown command");
        // Every logo parses, stays on its 24-unit grid and has its holes' subpaths.
        int[] subpaths = {2, 5, 1, 3, 3, 1, 4, 2, 1};
        for (int i = 0; i < BrandPaths.KINDS.length; i++) {
            String k = BrandPaths.KINDS[i];
            Rec r = new Rec(2);
            SvgPath.parse(BrandPaths.of(k), r);
            same(r.minX > -0.1 && r.minY > -0.1 && r.maxX < 24.1 && r.maxY < 24.1, true, k + " on its grid");
            same(Math.max(r.maxX - r.minX, r.maxY - r.minY) > 20, true, k + " fills its grid");
            same(r.s.toString().split("M").length - 1, subpaths[i], k + "'s subpaths");
        }
        same(BrandPaths.of("email"), null, "email has no logo");
        same(BrandPaths.of(null), null, "nothing has no logo");
        if (failed > 0) { System.err.println(failed + " check(s) failed"); System.exit(1); }
        System.out.println("SvgPathTest ok");
    }
}
