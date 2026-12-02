package dev.harbor.app;

/** Swipe to reply's arithmetic (WhatsApp's; SwipeRow draws it). Plain Java, no Android: ReplySwipeTest. */
final class ReplySwipe {
    private ReplySwipe() { }

    /** What a finger is doing on a message: not decided yet, swiping it to the right (to reply), or something
     *  else that stays with whoever has it (a scroll, a leftward swipe to the person's details, a long press). */
    static final int UNDECIDED = 0, SWIPE = 1, PASS = 2;

    /** Sideways only when the move is this many times as wide as it is tall (Base's side panels ask the same). */
    static final float SIDEWAYS = 1.6f;

    /** A finger moved by (dx, dy) since it went down `held` ms ago. Within `slop` it's undecided, unless it was held
     *  past a long press (the message's menu): then it's never a swipe. Past it: to the right and clearly sideways is
     *  the swipe; mostly vertical (a scroll) or to the left is someone else's; a diagonal waits for more. */
    static int decide(float dx, float dy, long held, float slop, long longPress) {
        float ax = Math.abs(dx), ay = Math.abs(dy);
        if (ax < slop && ay < slop) return held > longPress ? PASS : UNDECIDED;
        if (dx >= slop && ax > SIDEWAYS * ay) return SWIPE;
        if (dx <= -slop || ay >= ax) return PASS;
        return UNDECIDED;
    }

    /** How far the bubble goes for a drag of dx: with the finger up to the threshold, then a third as fast (it
     *  resists), never past `max`; never to the left. */
    static float offset(float dx, float threshold, float max) {
        if (dx <= 0) return 0;
        float o = dx <= threshold ? dx : threshold + (dx - threshold) / 3f;
        return Math.min(o, max);
    }

    /** Letting go at this offset replies. */
    static boolean armed(float offset, float threshold) { return offset >= threshold; }

    /** The reply arrow's opacity at this offset: hidden for the first quarter of the way, then fading in, full at
     *  the threshold. */
    static float arrow(float offset, float threshold) {
        float f = (offset - threshold / 4f) / (threshold * 3f / 4f);
        return Math.max(0f, Math.min(1f, f));
    }
}
