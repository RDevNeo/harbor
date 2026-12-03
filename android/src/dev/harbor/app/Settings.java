package dev.harbor.app;

import dev.harbor.shell.Shell;
import android.content.Context;
import android.os.Bundle;

/** The phone has no Settings page (2026-12-03). The class stays because the shell's manifest names it (an
 *  activity a newer shell keeps, android/README.md "Shell and code"): a screen that still opens it (an older
 *  notification, a pinned shortcut) closes at once, back where it was. What it held keeps its stored value:
 *  notifications (Notes: the kinds on and the quiet hours as last set; Android asks for the permission itself,
 *  Base), the people and memory, voice, worktree and connection settings (they live on the PC, which has its own
 *  Settings), the other apps allowed through LocalApi, and updates (Update: they go in by themselves, and the
 *  "Update available" sheet installs one at once). What's left here is the app's version, for everyone. */
public class Settings extends Base {
    /** The version of the code running (dev.harbor.shell.Shell: a downloaded one, or the APK's
     *  own), in versionCode's numbering. */
    static long myCode(Context c) { return Shell.code(); }

    static String myName(Context c) { return Shell.name(); }

    /** 7001 -> 0.7.1 (android/build.sh: major*1000000 + minor*1000 + patch). */
    static String name(long code) {
        // Hub's builds are numbered by their commit's time; their names come with the offer (Update.named).
        if (code >= 100_000_000L) {
            String n = Update.nameOf(code);
            return n != null ? n : "build " + code;
        }
        return (code / 1000000) + "." + (code / 1000 % 1000) + "." + (code % 1000);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        finish();
    }
}
