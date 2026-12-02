package dev.harbor.app;

import android.content.Context;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.util.function.BooleanSupplier;

/** A message that swipes to the right to reply (WhatsApp's): the bubble follows the finger, a reply arrow fades in
 *  behind it at its left, a light tick says when letting go will reply (THRESHOLD), and the bubble springs back
 *  either way. Only a clearly sideways move to the right becomes the swipe (ReplySwipe.decide): a scroll, a swipe to
 *  the left (the person's details, Base) and a long press (the message's menu) stay theirs. Once it's the swipe,
 *  the transcript can't take it back to scroll, the bubble's own views get a cancel (no long press, no link tap),
 *  and Base's frame doesn't open its drawer for it (Base.SwipeClaim). */
final class SwipeRow extends FrameLayout implements Base.SwipeClaim {
    /** Past this, letting go replies; the bubble goes a little further, resisting, at most MAX. */
    static final float THRESHOLD = 64, MAX = 88;

    private final View bubble;
    private final TextView arrow;
    private final BooleanSupplier can;
    private final Runnable reply;
    private final int slop;
    private final float threshold, max;
    private float downX, downY;
    private int state = ReplySwipe.PASS;
    private boolean armed;

    /** `bubble` swipes; `can` says whether replying is possible now (else the row is a plain one), `reply` replies. */
    SwipeRow(Context c, View bubble, BooleanSupplier can, Runnable reply) {
        super(c);
        this.bubble = bubble;
        this.can = can;
        this.reply = reply;
        slop = ViewConfiguration.get(c).getScaledTouchSlop();
        threshold = Ui.dp(THRESHOLD);
        max = Ui.dp(MAX);
        // the bubble draws outside the row while it's away (the row's parent lets it too: see PersonsChat.bubble)
        setClipChildren(false);
        arrow = Ui.icon(c, Ui.I_REPLY, 16, Ui.G700);
        arrow.setBackground(Ui.round(Ui.G100, 0, 14));
        arrow.setAlpha(0f);
        // no wider than the smallest bubble, so the row is the bubble's size; moved in a little by translation
        arrow.setTranslationX(Ui.dp(4));
        addView(arrow, new FrameLayout.LayoutParams(Ui.dp(28), Ui.dp(28), Gravity.START | Gravity.CENTER_VERTICAL));
        addView(bubble, new FrameLayout.LayoutParams(-2, -2));
    }

    @Override public boolean claimsSwipe() { return can.getAsBoolean(); }

    @Override public boolean onInterceptTouchEvent(MotionEvent e) { return track(e); }

    @Override public boolean onTouchEvent(MotionEvent e) {
        track(e);
        // the row has the finger only when no view of the bubble took it, or once it's the swipe
        return true;
    }

    /** Follows the finger; true once it's the swipe (the row takes the rest of the gesture). */
    private boolean track(MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = e.getRawX();
                downY = e.getRawY();
                armed = false;
                state = can.getAsBoolean() ? ReplySwipe.UNDECIDED : ReplySwipe.PASS;
                if (state == ReplySwipe.UNDECIDED) {
                    bubble.animate().cancel();
                    arrow.animate().cancel();
                }
                return false;
            case MotionEvent.ACTION_MOVE: {
                float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                if (state == ReplySwipe.UNDECIDED) {
                    state = ReplySwipe.decide(dx, dy, e.getEventTime() - e.getDownTime(), slop, ViewConfiguration.getLongPressTimeout());
                    if (state == ReplySwipe.SWIPE) {
                        if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                        // from where it locked: the bubble doesn't jump by the slop
                        downX += slop;
                        dx -= slop;
                    }
                }
                if (state != ReplySwipe.SWIPE) return false;
                follow(dx);
                return true;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                boolean was = state == ReplySwipe.SWIPE;
                boolean go = was && armed && e.getActionMasked() == MotionEvent.ACTION_UP;
                state = ReplySwipe.PASS;
                if (was) back();
                if (go) reply.run();
                return was;
            }
            default:
                return state == ReplySwipe.SWIPE;
        }
    }

    private void follow(float dx) {
        float o = ReplySwipe.offset(dx, threshold, max);
        bubble.setTranslationX(o);
        float f = ReplySwipe.arrow(o, threshold);
        arrow.setAlpha(f);
        arrow.setScaleX(0.6f + 0.4f * f);
        arrow.setScaleY(0.6f + 0.4f * f);
        boolean now = ReplySwipe.armed(o, threshold);
        if (now && !armed) performHapticFeedback(android.os.Build.VERSION.SDK_INT >= 34
                ? HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE : HapticFeedbackConstants.CLOCK_TICK);
        armed = now;
    }

    /** The bubble springs back and the arrow fades. */
    private void back() {
        armed = false;
        bubble.animate().translationX(0).setDuration(220).setInterpolator(new DecelerateInterpolator(1.6f)).start();
        arrow.animate().alpha(0f).scaleX(0.6f).scaleY(0.6f).setDuration(160).start();
    }
}
