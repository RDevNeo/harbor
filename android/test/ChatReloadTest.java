package dev.harbor.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** A Persons chat's reads (ChatReload): a read asked for while one runs is never lost, and a sent message stays drawn
 *  until a read that has it. Plain JVM, no Android: build.sh runs it before packaging. */
public class ChatReloadTest {
    private static int failed;

    private static void check(boolean ok, String what) {
        if (!ok) { failed++; System.err.println("FAIL " + what); }
    }

    private static Set<String> ids(String... s) { return new HashSet<>(Arrays.asList(s)); }

    /** PersonsChat's own use of it, with a PC whose chat has `chat` when a read starts and answers when told. */
    static final class Chat {
        final ChatReload r = new ChatReload();
        final List<String> server = new ArrayList<>();
        final List<String> shown = new ArrayList<>();
        /** Reads in flight: what the PC had when each started, and its number. */
        final List<Object[]> flying = new ArrayList<>();

        void load() {
            if (!r.start()) return;
            flying.add(new Object[]{new ArrayList<>(server), r.seq()});
        }

        @SuppressWarnings("unchecked")
        void answer() {
            Object[] f = flying.remove(0);
            boolean again = r.done();
            shown.clear();
            shown.addAll((List<String>) f[0]);
            r.landed((Long) f[1], new HashSet<>(shown));
            if (again) load();
        }
    }

    public static void main(String[] args) {
        // A message comes while a read runs (the row changed, so the chat asks again): it shows, not after the next change.
        Chat c = new Chat();
        c.server.add("a");
        c.load(); // a presence change: read 1 starts, the PC has [a]
        c.server.add("b"); // their new message lands on the PC
        c.load(); // its row changed: asked again while read 1 runs
        check(c.flying.size() == 1, "one read at a time");
        c.answer(); // read 1: [a], and read 2 starts at once
        check(c.flying.size() == 1, "the read asked for meanwhile runs right after");
        c.answer();
        check(c.shown.equals(Arrays.asList("a", "b")), "the message that came during a read shows: " + c.shown);
        check(!c.r.busy() && c.flying.isEmpty(), "nothing left running");

        // Many asks during one read make one more read, not many.
        ChatReload r = new ChatReload();
        check(r.start(), "first read starts");
        check(!r.start() && !r.start() && !r.start(), "asks during a read wait");
        check(r.done(), "one more read after it");
        check(r.start(), "it starts");
        check(!r.done(), "and none after that");
        check(r.seq() == 2, "two reads in all: " + r.seq());

        // A read that fails still lets the next one start (a hung read used to keep the chat from ever reading again).
        r = new ChatReload();
        r.start();
        r.start();
        check(r.done(), "a failed read with an ask meanwhile reads again");
        check(r.start(), "the next read starts");
        r.done();

        // Sent: stays (✓) until a read that started after the PC's answer, or one that has its id.
        r = new ChatReload();
        r.start(); // read 1 runs while the send is answered
        Object e1 = "e1";
        r.sent(e1, "m1");
        check(r.landing().equals(Collections.singletonList(e1)), "drawn as sent");
        r.done();
        check(!r.landed(1, ids("x")), "a read started before it went, without it: it stays");
        check(r.landing().size() == 1, "still drawn");
        check(r.landed(1, ids("x", "m1")), "a read with its id: it goes");
        check(r.landing().isEmpty(), "gone once in the chat");

        r = new ChatReload();
        r.sent("e2", ""); // the PC didn't say which message (Gmail, an older Hub)
        r.start();
        r.done();
        check(r.landed(r.seq(), ids()) && r.landing().isEmpty(), "no id: the first read started after it went clears it");

        r = new ChatReload();
        r.start();
        r.sent("e3", "m3");
        r.sent("e4", "m4");
        r.done();
        check(r.landed(1, ids("m3")), "one of two in the chat");
        check(r.landing().equals(Collections.singletonList("e4")), "the other stays: " + r.landing());

        if (failed > 0) { System.err.println(failed + " failed"); System.exit(1); }
        System.out.println("ChatReloadTest ok");
    }
}
