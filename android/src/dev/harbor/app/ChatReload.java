package dev.harbor.app;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

/** A Persons chat's reads of its newest page (PersonsChat.load), one at a time, and its sent messages on their way into
 *  the chat. Plain Java, used on the UI thread only (ChatReloadTest runs it on the JVM).
 *
 *  A read asked for while one is running isn't dropped: it runs once more as soon as that one ends (any number of asks
 *  meanwhile make one more read, which sees all of them). Dropping it lost the message that asked for it: the person's
 *  row had already changed, so nothing asked again until their row changed once more (a Discord DM whose new messages
 *  never showed while the chat stayed open, or only after the user's own next send).
 *
 *  A message the PC said it sent stays drawn (✓) until a read that started after the PC's answer has come back, or one
 *  that has its id: its bubble then gives way to the chat's own copy in the same draw, with no gap between the two. */
final class ChatReload {
    private boolean running, again;
    private long started;

    /** A read may start now (true: it's counted as started; seq() is its number). False: one is running, and another
     *  runs after it (done says so). */
    boolean start() {
        if (running) {
            again = true;
            return false;
        }
        running = true;
        again = false;
        started++;
        return true;
    }

    /** The read that started last, or 0. */
    long seq() { return started; }

    boolean busy() { return running; }

    /** The running read ended (answered or not). True: it was asked for again meanwhile, so read again now. */
    boolean done() {
        running = false;
        boolean a = again;
        again = false;
        return a;
    }

    // ---- sent, not in the chat yet ----

    static final class Landing<T> {
        final T entry;
        /** The message's id on its platform, as the PC's answer to the send gave it ("" when it didn't). */
        final String id;
        /** The last read started when the PC answered: a later one has the message. */
        final long after;

        Landing(T entry, String id, long after) {
            this.entry = entry;
            this.id = id == null ? "" : id;
            this.after = after;
        }
    }

    private final List<Landing<Object>> landing = new ArrayList<>();

    /** The PC answered that `entry` went (`id`: its message there, if it said). */
    void sent(Object entry, String id) {
        landing.add(new Landing<>(entry, id, started));
    }

    /** What went and isn't in the chat yet, oldest first. */
    List<Object> landing() {
        List<Object> out = new ArrayList<>();
        for (Landing<Object> l : landing) out.add(l.entry);
        return out;
    }

    /** Read number `seq` came back with these message ids: what it has, or what went before it started, is in the chat
     *  now. True when anything left. */
    boolean landed(long seq, Set<String> ids) {
        boolean any = false;
        for (Iterator<Landing<Object>> i = landing.iterator(); i.hasNext(); ) {
            Landing<Object> l = i.next();
            if (seq > l.after || (!l.id.isEmpty() && ids.contains(l.id))) {
                i.remove();
                any = true;
            }
        }
        return any;
    }
}
