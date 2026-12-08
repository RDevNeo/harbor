package dev.harbor.app;

/** A person's partnership on the phone (Partnership): the same cases as ts/packages/persons/test/partnership.test.ts,
 *  so the phone reads, shows and checks a deal exactly as the PC does. Plain JVM, no Android: build.sh runs it before
 *  packaging. */
public class PartnershipTest {
    private static int failed;

    private static void same(Object got, Object want, String what) {
        if (String.valueOf(got).equals(String.valueOf(want))) return;
        failed++;
        System.err.println("FAIL " + what + ": got " + got + ", want " + want);
    }

    private static String deal(Partnership p) {
        if (p == null) return "null";
        return p.kind + ":" + (Partnership.COMMISSION.equals(p.kind) ? p.percent : p.amount) + (p.every.isEmpty() ? "" : ":" + p.every);
    }

    public static void main(String[] args) {
        // reais typed the Brazilian way, to the cent
        same(Partnership.parseMoney("500"), 500.0, "500");
        same(Partnership.parseMoney("500,00"), 500.0, "500,00");
        same(Partnership.parseMoney("1.500,50"), 1500.5, "1.500,50");
        same(Partnership.parseMoney("1500,5"), 1500.5, "1500,5");
        same(Partnership.parseMoney("1.500"), 1500.0, "1.500");
        same(Partnership.parseMoney("1.234.567,89"), 1234567.89, "1.234.567,89");
        same(Partnership.parseMoney(" R$ 200,00 "), 200.0, "R$ 200,00");
        same(Partnership.parseMoney("R$200"), 200.0, "R$200");
        same(Partnership.parseMoney("0,5"), 0.5, "0,5");
        same(Partnership.parseMoney("500.50"), 500.5, "a dot with two digits is a decimal point");
        for (String bad : new String[] { "", " ", "0", "0,00", "-5", "abc", "5,", "5,123", "1.50.0", "1,500.50", "12.34.5", "1 500", "R$", "500 reais", "1e3", "9999999999" })
            same(Partnership.parseMoney(bad), null, "not an amount: '" + bad + "'");

        // a commission from over 0 to 100
        same(Partnership.parsePercent("12"), 12.0, "12");
        same(Partnership.parsePercent("12,5"), 12.5, "12,5");
        same(Partnership.parsePercent("12.5"), 12.5, "12.5");
        same(Partnership.parsePercent("12%"), 12.0, "12%");
        same(Partnership.parsePercent(" 7 % "), 7.0, " 7 % ");
        same(Partnership.parsePercent("100"), 100.0, "100");
        for (String bad : new String[] { "", "0", "0,00", "100,01", "101", "-3", "abc", "12,345" })
            same(Partnership.parsePercent(bad), null, "not a commission: '" + bad + "'");

        // reais shown with dots between thousands and a comma before the cents
        same(Partnership.formatBRL(500), "R$ 500,00", "500");
        same(Partnership.formatBRL(1240), "R$ 1.240,00", "1240");
        same(Partnership.formatBRL(1500.5), "R$ 1.500,50", "1500.5");
        same(Partnership.formatBRL(1234567.891), "R$ 1.234.567,89", "1234567.891");
        same(Partnership.formatBRL(0.5), "R$ 0,50", "0.5");
        same(Partnership.formatAmount(999.999), "1.000,00", "999.999");
        same(Partnership.formatPercentNumber(12), "12", "12%");
        same(Partnership.formatPercentNumber(12.5), "12,5", "12.5%");
        same(Partnership.formatPercentNumber(7.25), "7,25", "7.25%");

        // one of three kinds, checked; anything else is no deal
        same(deal(Partnership.norm("commission", 12, Double.NaN, "")), "commission:12.0", "commission");
        same(deal(Partnership.norm("fixed", Double.NaN, 500.004, "week")), "fixed:500.0:week", "fixed, to the cent");
        same(deal(Partnership.norm("video", Double.NaN, 200, "")), "video:200.0", "per video");
        same(deal(Partnership.norm("commission", 0, Double.NaN, "")), "null", "0%");
        same(deal(Partnership.norm("commission", 101, Double.NaN, "")), "null", "101%");
        same(deal(Partnership.norm("commission", Double.NaN, Double.NaN, "")), "null", "no percent");
        same(deal(Partnership.norm("fixed", Double.NaN, 500, "")), "null", "fixed without every");
        same(deal(Partnership.norm("fixed", Double.NaN, 500, "day")), "null", "fixed every day");
        same(deal(Partnership.norm("fixed", Double.NaN, -1, "month")), "null", "a negative amount");
        same(deal(Partnership.norm("video", Double.NaN, Double.NaN, "")), "null", "NaN");
        same(deal(Partnership.norm("bonus", Double.NaN, 5, "")), "null", "another kind");
        same(deal(Partnership.norm("", Double.NaN, Double.NaN, "")), "null", "nothing");

        // the card's two lines
        same(Partnership.commission(12).title() + " | " + Partnership.commission(12).sub(), "12% | Commission", "commission lines");
        same(Partnership.fixed(500, "week").title() + " | " + Partnership.fixed(500, "week").sub(), "R$ 500,00 / week | Fixed · weekly", "weekly lines");
        same(Partnership.fixed(1500.5, "month").title() + " | " + Partnership.fixed(1500.5, "month").sub(), "R$ 1.500,50 / month | Fixed · monthly", "monthly lines");
        same(Partnership.video(200).title() + " | " + Partnership.video(200).sub(), "R$ 200,00 / video | Per video", "per video lines");

        // the editor's fields and back; Save only while the picked type's number is valid
        Partnership.Form f = new Partnership.Form(null);
        same(f.kind + "|" + f.percent + "|" + f.fixed + "|" + f.every + "|" + f.video, "commission|||month|", "a new deal's fields");
        Partnership.Form g = new Partnership.Form(Partnership.fixed(1500.5, "week"));
        same(g.kind + "|" + g.fixed + "|" + g.every, "fixed|1.500,50|week", "a fixed deal's fields");
        for (Partnership p : new Partnership[] { Partnership.commission(12.5), Partnership.fixed(1500.5, "week"), Partnership.video(200) })
            same(deal(new Partnership.Form(p).deal()), deal(p), "round trip " + deal(p));
        same(deal(f.deal()), "null", "nothing typed");
        // another type picked: its own number counts, the others' are kept but ignored
        f.percent = "12";
        f.kind = "video";
        same(deal(f.deal()), "null", "a percent, but per video picked");
        f.video = "1.500,50";
        same(deal(f.deal()), "video:1500.5", "per video typed");
        f.kind = "fixed";
        f.fixed = "500";
        f.every = "week";
        same(deal(f.deal()), "fixed:500.0:week", "fixed typed");
        f.kind = "commission";
        f.percent = "120";
        same(deal(f.deal()), "null", "120%");
        f.text("12,5");
        same(f.percent + "|" + f.text(), "12,5|12,5", "the picked type's text");

        if (failed > 0) {
            System.err.println("PartnershipTest: " + failed + " failed");
            System.exit(1);
        }
        System.out.println("PartnershipTest: ok");
    }
}
