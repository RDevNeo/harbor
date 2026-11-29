package dev.harbor.app;

import java.util.List;
import java.util.Locale;

/** Mentions in Persons, plain logic (no Android: PersonsEmojiTest): the @ being written in the composer, and where a
 *  mention is once custom emoji before it show as `:name:`. */
final class PersonsMention {
    private PersonsMention() { }

    /** Where the @ being written at `cursor` starts; -1 when none is. */
    static int at(String text, int cursor) {
        if (text == null || cursor < 1 || cursor > text.length()) return -1;
        for (int i = cursor - 1; i >= 0 && cursor - i <= 33; i--) {
            char c = text.charAt(i);
            if (c == '@') return i == 0 || Character.isWhitespace(text.charAt(i - 1)) || "([{\"'".indexOf(text.charAt(i - 1)) >= 0 ? i : -1;
            if (Character.isWhitespace(c)) return -1;
        }
        return -1;
    }

    /** Whether what's typed after the @ is in someone's name or username. */
    static boolean fits(String name, String username, String q) {
        String s = q.toLowerCase(Locale.ROOT);
        return name.toLowerCase(Locale.ROOT).contains(s) || username.toLowerCase(Locale.ROOT).contains(s);
    }

    /** `at` (an index in the text) in the text with each custom emoji as `:name:`. */
    static int shifted(List<PersonsEmoji.Custom> emo, int at) {
        int out = at;
        for (PersonsEmoji.Custom c : emo) if (c.end <= at) out += c.name.length() + 2 - (c.end - c.start);
        return out;
    }
}
