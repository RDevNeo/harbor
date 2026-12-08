package dev.harbor.app;

/** A person's partnership (Person.partnership): what they get from working with the user, kept as a reminder in the
 *  Details drawer's Partnership section (PersonsPanel). Nothing is computed from it. The phone's copy of
 *  ts/packages/persons/src/partnership.ts, rule for rule: Brazilian reais typed and shown "R$ 1.500,50", a commission
 *  over 0 and at most 100%, amounts over 0. Plain Java (no Android, no org.json), so test/PartnershipTest runs it. */
final class Partnership {
    static final String COMMISSION = "commission", FIXED = "fixed", VIDEO = "video", WEEK = "week", MONTH = "month";

    /** COMMISSION, FIXED or VIDEO. */
    final String kind;
    /** A commission's percent, else 0. */
    final double percent;
    /** A fixed or per-video amount (R$), else 0. */
    final double amount;
    /** A fixed amount's WEEK or MONTH, else "". */
    final String every;

    private Partnership(String kind, double percent, double amount, String every) {
        this.kind = kind;
        this.percent = percent;
        this.amount = amount;
        this.every = every;
    }

    static Partnership commission(double percent) { return new Partnership(COMMISSION, percent, 0, ""); }
    static Partnership fixed(double amount, String every) { return new Partnership(FIXED, 0, amount, every); }
    static Partnership video(double amount) { return new Partnership(VIDEO, 0, amount, ""); }

    /** The most an amount may be (R$): far above any deal, it only keeps a typo of extra digits out. */
    private static final double MAX_AMOUNT = 1e9;

    static double cents(double n) { return Math.round(n * 100) / 100.0; }
    private static boolean okAmount(double n) { return !Double.isNaN(n) && !Double.isInfinite(n) && n > 0 && n < MAX_AMOUNT; }
    private static boolean okPercent(double n) { return !Double.isNaN(n) && !Double.isInfinite(n) && n > 0 && n <= 100; }

    /** A kept deal, checked (normPartnership): `percent` / `amount` NaN when the JSON had no number there; else null. */
    static Partnership norm(String kind, double percent, double amount, String every) {
        if (COMMISSION.equals(kind) && okPercent(percent)) return commission(cents(percent));
        if (FIXED.equals(kind) && okAmount(amount) && (WEEK.equals(every) || MONTH.equals(every))) return fixed(cents(amount), every);
        if (VIDEO.equals(kind) && okAmount(amount)) return video(cents(amount));
        return null;
    }

    /** A typed number the Brazilian way: "500", "500,00", "1.500,50", "1500,5"; a dot with one or two digits after it
     *  and no comma is a decimal point ("500.50"). null when it isn't a number. */
    static Double parseNumber(String text) {
        String s = text.trim();
        if (s.isEmpty()) return null;
        String whole, frac = "";
        int comma = s.indexOf(',');
        if (comma >= 0) {
            whole = s.substring(0, comma);
            frac = s.substring(comma + 1);
            if (!frac.matches("\\d{1,2}")) return null;
        } else if (s.matches("\\d+\\.\\d{1,2}")) {
            int dot = s.indexOf('.');
            whole = s.substring(0, dot);
            frac = s.substring(dot + 1);
        } else whole = s;
        // thousands: "1.500" and "1.500.000" (groups of three), or digits alone
        if (whole.contains(".")) {
            if (!whole.matches("\\d{1,3}(\\.\\d{3})+")) return null;
            whole = whole.replace(".", "");
        }
        if (!whole.matches("\\d+")) return null;
        return Double.parseDouble(whole + "." + (frac.isEmpty() ? "0" : frac));
    }

    /** An amount typed in reais ("500", "R$ 500,00", "1.500,50"): to the cent, over 0; else null. */
    static Double parseMoney(String text) {
        Double n = parseNumber(text.replaceFirst("^\\s*(?i:R)\\$\\s*", ""));
        return n != null && okAmount(cents(n)) ? cents(n) : null;
    }

    /** A commission typed as "12", "12,5" or "12%": over 0 and at most 100; else null. */
    static Double parsePercent(String text) {
        Double n = parseNumber(text.replaceFirst("\\s*%\\s*\\z", ""));
        return n != null && okPercent(cents(n)) ? cents(n) : null;
    }

    /** "1.500,50": dots between thousands, a comma and two decimals. */
    static String formatAmount(double n) {
        long c = Math.round(n * 100);
        String whole = Long.toString(c / 100), frac = String.format(java.util.Locale.ROOT, "%02d", c % 100);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < whole.length(); i++) {
            if (i > 0 && (whole.length() - i) % 3 == 0) b.append('.');
            b.append(whole.charAt(i));
        }
        return b + "," + frac;
    }

    /** "R$ 1.500,50". */
    static String formatBRL(double n) { return "R$ " + formatAmount(n); }

    /** "12" or "12,5" (no "%"): the commission as typed back into its field. */
    static String formatPercentNumber(double n) {
        double c = cents(n);
        String s = c == Math.rint(c) ? Long.toString((long) c) : java.math.BigDecimal.valueOf(c).stripTrailingZeros().toPlainString();
        return s.replace('.', ',');
    }

    /** The card's big line: "12%", "R$ 500,00 / week", "R$ 200,00 / video". */
    String title() {
        if (COMMISSION.equals(kind)) return formatPercentNumber(percent) + "%";
        if (FIXED.equals(kind)) return formatBRL(amount) + " / " + every;
        return formatBRL(amount) + " / video";
    }

    /** The card's small line: "Commission", "Fixed · weekly", "Per video". */
    String sub() {
        if (COMMISSION.equals(kind)) return "Commission";
        if (FIXED.equals(kind)) return "Fixed · " + (WEEK.equals(every) ? "weekly" : "monthly");
        return "Per video";
    }

    /** The editor's fields for a deal (or for none): the type picked, its number as typed back, how often. Each type
     *  keeps its own number, so switching types doesn't lose what was typed. */
    static final class Form {
        String kind = COMMISSION, percent = "", fixed = "", every = MONTH, video = "";

        Form(Partnership p) {
            if (p == null) return;
            kind = p.kind;
            if (COMMISSION.equals(p.kind)) percent = formatPercentNumber(p.percent);
            if (FIXED.equals(p.kind)) { fixed = formatAmount(p.amount); every = p.every; }
            if (VIDEO.equals(p.kind)) video = formatAmount(p.amount);
        }

        /** The picked type's number as typed. */
        String text() { return COMMISSION.equals(kind) ? percent : FIXED.equals(kind) ? fixed : video; }

        void text(String s) {
            if (COMMISSION.equals(kind)) percent = s;
            else if (FIXED.equals(kind)) fixed = s;
            else video = s;
        }

        /** The deal these fields make, or null while the picked type's number isn't valid (Save stays off). */
        Partnership deal() {
            if (COMMISSION.equals(kind)) {
                Double p = parsePercent(percent);
                return p == null ? null : commission(p);
            }
            Double a = parseMoney(FIXED.equals(kind) ? fixed : video);
            if (a == null) return null;
            return FIXED.equals(kind) ? fixed(a, every) : video(a);
        }
    }
}
