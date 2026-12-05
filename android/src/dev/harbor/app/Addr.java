package dev.harbor.app;

import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;

/** Net's rules for where a request may go, plain Java so android/test/AddrTest.java checks them
 *  on the JVM (build.sh runs it). */
final class Addr {
    /** How a connection to a hub is made. */
    enum How {
        /** TLS, and the hub must show the pinned key: the normal case, to any address. */
        TLS_PINNED,
        /** TLS, learning the hub's key: a pairing from before 0.13, over Tailscale only. */
        TLS_FIRST_USE,
        /** Plain HTTP to 127.0.0.1 (adb reverse, test rigs) for a pairing without a key. */
        PLAIN_LOOPBACK,
        /** Nothing is sent. */
        REFUSE
    }

    /** hasPin: the pairing has the hub's key. loopback: the address is this phone. tailnetDest: a
     *  Tailscale address (a pairing from before 0.13 names one), vpnUp: Tailscale is up here. A
     *  pinned key goes anywhere; without one only loopback (plain), or the one-time upgrade of an
     *  old pairing inside Tailscale's tunnel, where WireGuard vouches for the hub. */
    static How how(boolean hasPin, boolean loopback, boolean tailnetDest, boolean vpnUp) {
        if (hasPin) return How.TLS_PINNED;
        if (loopback) return How.PLAIN_LOOPBACK;
        if (tailnetDest && vpnUp) return How.TLS_FIRST_USE;
        return How.REFUSE;
    }

    /** An address as a hub lists it: "10.0.0.5", "fd00::5", or with a port of its own
     *  ("203.0.113.7:47931", "[2001:db8::5]:47931", the port its router maps). {host, port}. */
    static Object[] hostPort(String a, int port) {
        if (a.startsWith("[")) {
            int e = a.indexOf(']');
            if (e > 0) {
                String h = a.substring(1, e);
                if (a.length() > e + 2 && a.charAt(e + 1) == ':') {
                    try { return new Object[] { h, Integer.parseInt(a.substring(e + 2)) }; } catch (NumberFormatException ignored) { }
                }
                return new Object[] { h, port };
            }
        }
        int c = a.indexOf(':');
        if (c > 0 && c == a.lastIndexOf(':')) {
            try { return new Object[] { a.substring(0, c), Integer.parseInt(a.substring(c + 1)) }; } catch (NumberFormatException ignored) { }
        }
        return new Object[] { a, port };
    }

    /** A fingerprint as the pairing link or a person gives it: 64 hex characters (spaces, colons
     *  and dashes dropped), lowercase; null otherwise. */
    static String fp(String s) {
        if (s == null) return null;
        String f = s.replaceAll("[\\s:-]", "").toLowerCase(java.util.Locale.ROOT);
        return f.matches("[0-9a-f]{64}") ? f : null;
    }

    /** Tailscale's ranges: 100.64/10 and fd7a:115c:a1e0::/48. */
    static boolean tailnet(InetAddress a) {
        byte[] b = a.getAddress();
        if (b.length == 4) return (b[0] & 0xff) == 100 && (b[1] & 0xc0) == 64;
        return b.length == 16 && (b[0] & 0xff) == 0xfd && (b[1] & 0xff) == 0x7a && (b[2] & 0xff) == 0x11
                && (b[3] & 0xff) == 0x5c && (b[4] & 0xff) == 0xa1 && (b[5] & 0xff) == 0xe0;
    }

    /** An IP literal (no DNS lookup needed to parse it). */
    static boolean literal(String host) {
        return host.contains(":") || host.matches("[0-9.]+");
    }

    /** The first tailnet address among a host's addresses, or null. */
    static InetAddress pick(InetAddress[] all) {
        if (all != null) for (InetAddress a : all) if (a != null && tailnet(a)) return a;
        return null;
    }

    /** True when one of this phone's own addresses is in the tailnet: Tailscale is up. */
    static boolean up(Iterable<InetAddress> local) {
        for (InetAddress a : local) if (tailnet(a)) return true;
        return false;
    }

    /** A PC's addresses in the order to try them (each still tried: nothing is dropped). On mobile
     *  data (mobile) its home-network ones (10/8, 172.16/12, 192.168/16, link-local, fc00::/7) go
     *  last: they can't answer there, and each would hold the next back by Hub's stagger. Without
     *  Tailscale up (tailscale false) its tailnet ones go last too. Otherwise the order stays. */
    static List<String> order(List<String> addrs, boolean mobile, boolean tailscale) {
        List<String> first = new ArrayList<>(), later = new ArrayList<>();
        for (String a : addrs) (unlikely(a, mobile, tailscale) ? later : first).add(a);
        first.addAll(later);
        return first;
    }

    private static boolean unlikely(String a, boolean mobile, boolean tailscale) {
        String h = (String) hostPort(a, 0)[0];
        if (!literal(h)) return false;
        InetAddress ip;
        try { ip = InetAddress.getByName(h); } catch (Exception e) { return false; } // a literal: no lookup
        if (tailnet(ip)) return !tailscale;
        return mobile && home(ip);
    }

    /** An address only its own network reaches: private IPv4, link-local, IPv6 ULA (fc00::/7). */
    static boolean home(InetAddress a) {
        if (a.isSiteLocalAddress() || a.isLinkLocalAddress()) return true;
        byte[] b = a.getAddress();
        return b.length == 16 && (b[0] & 0xfe) == 0xfc;
    }
}
