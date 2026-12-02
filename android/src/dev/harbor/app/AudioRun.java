package dev.harbor.app;

import java.util.List;

/** WhatsApp's run of audios in a person's chat: when one ends, the next message plays if it is an audio too (the PC's
 *  view.ts nextAudio). Plain Java, no Android: AudioRunTest. */
final class AudioRun {
    private AudioRun() { }

    /** The audio after `key`: `msgs` are the chat's messages in time order, each as its audio keys (empty: not an
     *  audio). The next key in the same message, else the next message's first when that message is an audio; anything
     *  else in between (text, a picture) ends the run: null. Null too when `key` isn't among them. */
    static String next(List<List<String>> msgs, String key) {
        for (int n = 0; n < msgs.size(); n++) {
            List<String> keys = msgs.get(n);
            int k = keys.indexOf(key);
            if (k < 0) continue;
            if (k + 1 < keys.size()) return keys.get(k + 1);
            if (n + 1 < msgs.size() && !msgs.get(n + 1).isEmpty()) return msgs.get(n + 1).get(0);
            return null;
        }
        return null;
    }
}
