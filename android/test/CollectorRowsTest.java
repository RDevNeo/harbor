package dev.harbor.app;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Collector's list kept on the phone: a delta from the PC put together with the rows it has (CollectorRows.merge),
 *  and the picture sizes asked for (bucket). Plain JVM, no Android. */
public class CollectorRowsTest {
    private static int failed;

    private static void same(Object got, Object want, String what) {
        if (!String.valueOf(got).equals(String.valueOf(want))) { failed++; System.err.println("FAIL " + what + ": got " + got + ", want " + want); }
    }

    public static void main(String[] args) {
        List<String> ids = Arrays.asList("a", "b", "c");
        List<String> rows = Arrays.asList("A1", "B1", "C1");
        List<String> none = Collections.emptyList();
        same(CollectorRows.merge(ids, rows, none, none, null), "[A1, B1, C1]", "nothing changed");
        same(CollectorRows.merge(ids, rows, Arrays.asList("b"), Arrays.asList("B2"), null), "[A1, B2, C1]", "one row changed, same order");
        same(CollectorRows.merge(ids, rows, Arrays.asList("d"), Arrays.asList("D1"), Arrays.asList("d", "a", "b", "c")), "[D1, A1, B1, C1]", "a new lead on top");
        same(CollectorRows.merge(ids, rows, none, none, Arrays.asList("a", "c")), "[A1, C1]", "a lead removed");
        same(CollectorRows.merge(ids, rows, none, none, Arrays.asList("a", "x")), null, "a row it doesn't have: the whole list instead");
        same(CollectorRows.bucket(132, 132), 256, "a card's picture (44 dp at 3x)");
        same(CollectorRows.bucket(264, 264), 256, "the detail's picture (88 dp at 3x): the card's download");
        same(CollectorRows.bucket(300, 252), 512, "a card's thumbnail");
        same(CollectorRows.bucket(288, 384), 512, "the detail's upright thumbnail: the card's download");
        same(CollectorRows.bucket(1200, 900), 1024, "big");
        if (failed > 0) { System.err.println(failed + " failed"); System.exit(1); }
    }
}
