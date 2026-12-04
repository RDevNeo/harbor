package dev.harbor.app;

import java.util.List;

/** Collector's way through a list from a lead's detail (pure, no Android: LeadNavTest). The PC's nextLead, stepLead and
 *  leadAfterSend (ts/packages/ui/src/tabs/collector/ui.ts). */
final class LeadNav {
    private LeadNav() { }

    /** The lead after `current` in `queue` that is still in `live` (the review bar's next); null at the end. */
    static String nextLead(List<String> queue, String current, List<String> live) {
        int at = queue.indexOf(current);
        if (at < 0) return null;
        for (int i = at + 1; i < queue.size(); i++) if (!queue.get(i).equals(current) && live.contains(queue.get(i))) return queue.get(i);
        return null;
    }

    /** Previous (-1) / next (+1) in the list as it was opened (leads that left it too); null at either end. */
    static String step(List<String> queue, String current, int dir) {
        int at = queue.indexOf(current);
        if (at < 0 || dir == 0) return null;
        int to = at + (dir < 0 ? -1 : 1);
        return to < 0 || to >= queue.size() ? null : queue.get(to);
    }

    /** The detail's "N of M" ({n, m}): where `current` is among the leads of its list still in it (plus `current`
     *  itself when it left, opened again with ← / →), so the count follows the list as leads leave it and the next lead
     *  keeps its number; the whole list while it isn't read yet (empty `live`). Null when not from a list, or alone. */
    static int[] position(List<String> queue, String current, List<String> live) {
        if (!queue.contains(current)) return null;
        java.util.Set<String> now = new java.util.HashSet<>(live);
        List<String> left = new java.util.ArrayList<>();
        for (String x : queue) if (now.isEmpty() || x.equals(current) || now.contains(x)) left.add(x);
        return left.size() > 1 ? new int[] { left.indexOf(current) + 1, left.size() } : null;
    }

    /** How long a lead's detail is up before the review bar acts on it (the PC's REVIEW_SETTLE_MS): a tap that comes
     *  sooner (a double tap whose second half lands on the next lead) wasn't meant for a lead not seen yet. */
    static final long SETTLE_MS = 400;

    static boolean settled(long shownAt, long now) { return now - shownAt >= SETTLE_MS; }

    /** After a send from a lead's detail: the next lead of its list still in it (the one right after, never one further,
     *  though the lead sent to may have just left the list for Sent), "" at the end (back to the list), null when the
     *  detail wasn't opened from a list (it stays). */
    static String afterSend(List<String> queue, String current, List<String> live) {
        if (!queue.contains(current)) return null;
        String n = nextLead(queue, current, live);
        return n == null ? "" : n;
    }
}
