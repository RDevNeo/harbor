package dev.harbor.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The chat list's filter by account workspace, the desktop's rule (logic/sidebar.ts
 *  `inWorkspaces`): a chat is in the workspace Move to workspace… put it in (its `workspace`, from
 *  the hub: its own, its lead's or its project's), else in its home PC's, by the directory's PC →
 *  workspace, so a PC in none shows only under All. A project is in the workspace it was moved to,
 *  else its PC's (the answering PC's, or the one its folder is on: `/v1/state`'s `here` and `pc`);
 *  it also stays in another one while one of its unsettled chats is there.
 *  Plain JVM, no Android: build.sh runs WsFilterTest before packaging. */
final class WsFilter {
    private final Set<String> ws;
    private final String hub, here;
    private final Map<String, String> pcs;
    private final Set<String> projects = new HashSet<>();

    /** `ws` are the workspaces shown (none: all), `hub` the answering PC, `here` its workspace. */
    WsFilter(Collection<String> ws, String hub, String here, Map<String, String> pcs) {
        this.ws = new HashSet<>(ws); this.hub = hub; this.here = here; this.pcs = pcs;
    }

    /** What's picked of `stored` (ids joined by commas) among `all`, the workspaces there are:
     *  ids that are gone drop out, none is All (empty), every one isn't. */
    static List<String> picked(String stored, Collection<String> all) {
        List<String> on = new ArrayList<>(all);
        on.retainAll(Arrays.asList(stored.split(",")));
        return on;
    }

    /** `stored` with workspace `id` turned on or off (All turns it on alone). */
    static String toggled(String stored, String id, Collection<String> all) {
        List<String> on = picked(stored, all);
        if (!on.remove(id)) on.add(id);
        return String.join(",", picked(String.join(",", on), all));
    }

    boolean active() { return !ws.isEmpty(); }

    /** Whether a chat of PC `home` shows. */
    boolean shows(String home) { return shows(home, ""); }

    /** Whether a chat of PC `home` moved to workspace `moved` ("": not moved) shows. */
    boolean shows(String home, String moved) {
        if (!active()) return true;
        if (moved != null && !moved.isEmpty()) return ws.contains(moved);
        return ws.contains(home.isEmpty() || home.equals(hub) ? here : pcs.get(home));
    }

    /** Takes an unsettled lead of `project` ("": none) into account for `showsProject`. */
    void saw(String home, String project) { saw(home, "", project); }

    void saw(String home, String moved, String project) {
        if (shows(home, moved) && !project.isEmpty()) projects.add(project);
    }

    boolean showsProject(String id) { return showsProject(id, ""); }

    /** Project `id` of the answering PC, moved to workspace `moved` ("": not moved). */
    boolean showsProject(String id, String moved) { return showsProjectOf(id, moved, null); }

    /** Project `id`, moved to workspace `moved` ("": not moved, its PC's); `pc` is the PC its
     *  folder is on (null: the answering PC, "": none known, so in no workspace). */
    boolean showsProjectOf(String id, String moved, String pc) {
        if (!active()) return true;
        String w = projectOwner(moved, pc);
        return (w != null && ws.contains(w)) || projects.contains(id);
    }

    // ---- Share with workspace…: extra workspaces it shows in, its owner unchanged ----

    /** The workspace a chat of PC `home` is in: where it was moved, else its PC's (null: none). */
    String owner(String home, String moved) {
        if (moved != null && !moved.isEmpty()) return moved;
        return home.isEmpty() || home.equals(hub) ? here : pcs.get(home);
    }

    /** A project's owner: where it was moved, else the answering PC's. */
    String projectOwner(String moved) { return projectOwner(moved, null); }

    /** A project's owner: where it was moved, else the workspace of its PC `pc` (null: the
     *  answering PC; "": none known, and so no workspace, null). */
    String projectOwner(String moved, String pc) {
        if (moved != null && !moved.isEmpty()) return moved;
        if (pc == null || pc.equals(hub)) return here;
        return pc.isEmpty() ? null : pcs.get(pc);
    }

    private boolean anyShown(Collection<String> shared) {
        if (shared != null) for (String s : shared) if (ws.contains(s)) return true;
        return false;
    }

    /** Whether a chat shows: its owner's picked, or one it's shared with (`shared`: its own, its lead's, its project's). */
    boolean shows(String home, String moved, Collection<String> shared) {
        return shows(home, moved) || anyShown(shared);
    }

    void saw(String home, String moved, Collection<String> shared, String project) {
        if (shows(home, moved, shared) && !project.isEmpty()) projects.add(project);
    }

    boolean showsProject(String id, String moved, Collection<String> shared) {
        return showsProject(id, moved, null, shared);
    }

    /** Project `id` of PC `pc` (see `showsProjectOf`), also shown under each workspace it's shared with. */
    boolean showsProject(String id, String moved, String pc, Collection<String> shared) {
        return showsProjectOf(id, moved, pc) || (active() && anyShown(shared));
    }

    /** A row's shared mark (logic/sidebar.ts `shareMark`): "" not shared, "shared", or "here" when
     *  the filter shows it only because it's shared with a picked workspace. */
    String mark(String owner, Collection<String> shared) {
        List<String> others = new ArrayList<>();
        if (shared != null) for (String s : shared) if (!s.equals(owner) && !others.contains(s)) others.add(s);
        if (others.isEmpty()) return "";
        boolean here = active() && (owner == null || !ws.contains(owner)) && anyShown(others);
        return here ? "here" : "shared";
    }

    /** "Owned by Sam's workspace · shared with Team" (logic/sidebar.ts `shareLine`); `names` id → name. */
    static String line(Map<String, String> names, String owner, Collection<String> shared) {
        List<String> others = new ArrayList<>();
        if (shared != null) for (String s : shared) if (!s.equals(owner) && !others.contains(name(names, s))) others.add(name(names, s));
        String head = "Owned by " + name(names, owner);
        return others.isEmpty() ? head + " · not shared" : head + " · shared with " + String.join(", ", others);
    }

    static String name(Map<String, String> names, String id) {
        if (id == null || id.isEmpty()) return "no workspace";
        String n = names.get(id);
        return n != null ? n : "a workspace of another account";
    }

    /** A workspace's name as the phone shows it (Account.wsLabel): no "workspace" in the UI (2026-12-03), so "Sam's
     *  workspace" (the service's default name, or "Sam's Workspace" as earlier versions stored it) is "Sam's PCs", and
     *  the word in any other name "PCs" too. Idempotent. Here because it needs no Android classes (unit tests). */
    static String label(String name) {
        return name == null ? "" : name.replaceAll("(?i)\\bworkspace\\b", "PCs");
    }
}
