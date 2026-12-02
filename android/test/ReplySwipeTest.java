package dev.harbor.app;

/** Swipe to reply on a message (ReplySwipe): when a move is the swipe, how far the bubble follows, when letting go
 *  replies and how the arrow fades in. Plain JVM, no Android: build.sh runs it before packaging. */
public class ReplySwipeTest {
    private static int failed;

    private static void same(Object got, Object want, String what) {
        if (!String.valueOf(got).equals(String.valueOf(want))) { failed++; System.err.println("FAIL " + what + ": got " + got + ", want " + want); }
    }

    public static void main(String[] args) {
        float slop = 8;
        long lp = 400;
        // Within the slop: still undecided, unless held past a long press (the menu): never a swipe then.
        same(ReplySwipe.decide(3, 2, 100, slop, lp), ReplySwipe.UNDECIDED, "a small move");
        same(ReplySwipe.decide(3, 2, 500, slop, lp), ReplySwipe.PASS, "held past a long press");
        // Clearly sideways to the right: the swipe.
        same(ReplySwipe.decide(12, 2, 80, slop, lp), ReplySwipe.SWIPE, "to the right");
        same(ReplySwipe.decide(12, -5, 80, slop, lp), ReplySwipe.SWIPE, "to the right, a little up");
        // A scroll keeps scrolling; a leftward swipe is the person's details (Base).
        same(ReplySwipe.decide(2, 12, 80, slop, lp), ReplySwipe.PASS, "a scroll down");
        same(ReplySwipe.decide(-3, -20, 80, slop, lp), ReplySwipe.PASS, "a scroll up");
        same(ReplySwipe.decide(-12, 1, 80, slop, lp), ReplySwipe.PASS, "to the left");
        same(ReplySwipe.decide(12, 12, 80, slop, lp), ReplySwipe.PASS, "as tall as wide: a scroll");
        // A diagonal waits for more.
        same(ReplySwipe.decide(12, 9, 80, slop, lp), ReplySwipe.UNDECIDED, "a diagonal");
        same(ReplySwipe.decide(30, 10, 80, slop, lp), ReplySwipe.SWIPE, "the diagonal goes sideways");
        // The bubble follows the finger to the threshold, then resists, up to its max; never left.
        float th = 64, max = 88;
        same(ReplySwipe.offset(-20, th, max), 0.0f, "never left");
        same(ReplySwipe.offset(40, th, max), 40.0f, "with the finger");
        same(ReplySwipe.offset(64, th, max), 64.0f, "at the threshold");
        same(ReplySwipe.offset(94, th, max), 74.0f, "resisting past it");
        same(ReplySwipe.offset(400, th, max), 88.0f, "held at the max");
        // Letting go replies from the threshold on.
        same(ReplySwipe.armed(63.9f, th), false, "short of it");
        same(ReplySwipe.armed(64, th), true, "at it");
        // The arrow: hidden for the first quarter, then fading in, whole at the threshold.
        same(ReplySwipe.arrow(10, th), 0.0f, "arrow hidden");
        same(ReplySwipe.arrow(40, th), 0.5f, "arrow half");
        same(ReplySwipe.arrow(64, th), 1.0f, "arrow whole");
        same(ReplySwipe.arrow(88, th), 1.0f, "arrow stays whole");
        if (failed > 0) { System.err.println(failed + " failed"); System.exit(1); }
        System.out.println("ReplySwipeTest: ok");
    }
}
