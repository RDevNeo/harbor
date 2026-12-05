package dev.harbor.app;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** CollectorSync's and Thumbs' plain Java (no Android, no org.json): tested on the JVM (CollectorRowsTest). */
final class CollectorRows {
    private CollectorRows() { }

    /** The rows in `order` (null: the old order), each the changed one when there is one, else the old one; null when a
     *  row of the order is in neither (the delta isn't against these rows). Plain Java: tested on the JVM. */
    static <T> List<T> merge(List<String> oldIds, List<T> oldRows, List<String> changedIds, List<T> changedRows, List<String> order) {
        Map<String, T> by = new HashMap<>();
        for (int i = 0; i < oldIds.size(); i++) by.put(oldIds.get(i), oldRows.get(i));
        for (int i = 0; i < changedIds.size(); i++) by.put(changedIds.get(i), changedRows.get(i));
        List<String> ids = order != null ? order : oldIds;
        List<T> out = new ArrayList<>(ids.size());
        for (String id : ids) {
            T r = by.get(id);
            if (r == null) return null;
            out.add(r);
        }
        return out;
    }

    /** The size (px, its longer side) a Collector picture shown w x h px is asked for: a few sizes only, so the list and
     *  the detail share one download (a lead's picture, a square, 256 up to 320 px shown; a video's thumbnail 512, as it may be upright and is cropped). */
    static int bucket(int w, int h) {
        int m = Math.max(w, h);
        if (w == h && m <= 320) return 256;
        return m <= 640 ? 512 : 1024;
    }
}
