package dev.harbor.app;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Consecutive audios play in a row (AudioRun): the next message's audio, never past anything else. Plain JVM, no
 *  Android: build.sh runs it before packaging. */
public class AudioRunTest {
    private static int failed;

    private static void same(Object got, Object want, String what) {
        if (!String.valueOf(got).equals(String.valueOf(want))) { failed++; System.err.println("FAIL " + what + ": got " + got + ", want " + want); }
    }

    private static List<String> m(String... keys) { return Arrays.asList(keys); }

    public static void main(String[] args) {
        List<List<String>> run = Arrays.asList(m("a"), m("b"), m("c"));
        same(AudioRun.next(run, "a"), "b", "the next audio");
        same(AudioRun.next(run, "b"), "c", "and the one after");
        same(AudioRun.next(run, "c"), null, "the last ends the run");
        same(AudioRun.next(Arrays.asList(m("a"), Collections.<String>emptyList(), m("b")), "a"), null, "a text in between ends it");
        List<List<String>> two = Arrays.asList(m("a1", "a2"), m("b"));
        same(AudioRun.next(two, "a1"), "a2", "two in one message");
        same(AudioRun.next(two, "a2"), "b", "then the next message");
        same(AudioRun.next(run, "zz"), null, "an unknown key");
        if (failed > 0) { System.err.println(failed + " failed"); System.exit(1); }
        System.out.println("AudioRunTest: ok");
    }
}
