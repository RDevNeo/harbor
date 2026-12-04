package dev.harbor.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.widget.LinearLayout;

import java.util.HashMap;
import java.util.Map;

/** A brand's real logo, as the PC's BrandMark (brands.slint): YouTube, Instagram, TikTok, WhatsApp, Discord, Gmail,
 *  Twitch, X and SpokPay in their own colours, or in one colour (`ink`, not 0) where a row mutes it. Drawn centred in its
 *  bounds, its shape kept. Main thread only (the parsed paths are kept). */
final class BrandMark extends Drawable {
    private static final Map<String, Path> PATHS = new HashMap<>();

    private final String kind;
    private final int ink;
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int alpha = 255;

    BrandMark(String kind, int ink) {
        this.kind = kind == null ? "" : kind;
        this.ink = ink;
    }

    /** Whether the brand has a logo here. */
    static boolean has(String kind) { return BrandPaths.of(kind) != null; }

    /** The logo as a view, `size` dp, in its own colours (`ink` 0) or in `ink`. */
    static View view(Context c, String kind, float size, int ink) {
        View v = new View(c);
        v.setBackground(new BrandMark(kind, ink));
        v.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(size), Ui.dp(size)));
        return v;
    }

    /** The logo's path on its 24-unit grid, parsed once. Non-zero (SVG's default), so its holes stay holes. */
    private static Path path(String kind) {
        Path done = PATHS.get(kind);
        if (done != null) return done;
        String d = "play".equals(kind) ? "M8.5 7v10l9-5z" : BrandPaths.of(kind);
        if (d == null) return null;
        final Path out = new Path();
        out.setFillType(Path.FillType.WINDING);
        SvgPath.parse(d, new SvgPath.Sink() {
            @Override public void move(double x, double y) { out.moveTo((float) x, (float) y); }
            @Override public void line(double x, double y) { out.lineTo((float) x, (float) y); }
            @Override public void cubic(double x1, double y1, double x2, double y2, double x, double y) {
                out.cubicTo((float) x1, (float) y1, (float) x2, (float) y2, (float) x, (float) y);
            }
            @Override public void close() { out.close(); }
        });
        PATHS.put(kind, out);
        return out;
    }

    private void fill(Canvas c, Path shape, int color) {
        p.setColor(color);
        p.setAlpha((color >>> 24) * alpha / 255);
        c.drawPath(shape, p);
    }

    @Override public void draw(Canvas c) {
        Path shape = path(kind);
        if (shape == null) return;
        Rect b = getBounds();
        boolean note = ink == 0 && "tiktok".equals(kind);
        // TikTok's two offset copies need a 26-unit box, so none is cut off.
        float grid = note ? 26 : 24, size = Math.min(b.width(), b.height());
        c.save();
        c.translate(b.left + (b.width() - size) / 2f, b.top + (b.height() - size) / 2f);
        c.scale(size / grid, size / grid);
        if (ink != 0) fill(c, shape, ink);
        else if (note) {
            c.translate(1 - 0.9f, 1 - 0.9f);
            fill(c, shape, 0xff25f4ee);
            c.translate(1.8f, 1.8f);
            fill(c, shape, 0xfffe2c55);
            c.translate(-0.9f, -0.9f);
            fill(c, shape, Ui.dark ? 0xffffffff : 0xff000000);
        } else if ("instagram".equals(kind)) {
            if (p.getShader() == null) p.setShader(new LinearGradient(0, 24, 24, 0,
                    new int[]{0xfffeda75, 0xfffa7e1e, 0xffd62976, 0xff962fbf, 0xff4f5bd5}, null, Shader.TileMode.CLAMP));
            fill(c, shape, 0xff000000);
        } else {
            // white behind YouTube's play hole (a little larger, under the red, so no edge shows through)
            if ("youtube".equals(kind)) fill(c, path("play"), 0xffffffff);
            fill(c, shape, "x".equals(kind) || "spokpay".equals(kind) ? Ui.FG : CollectorCreator.brandColor(kind));
        }
        c.restore();
    }

    @Override public void setAlpha(int a) { alpha = a; invalidateSelf(); }
    @Override public void setColorFilter(ColorFilter f) { p.setColorFilter(f); invalidateSelf(); }
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
