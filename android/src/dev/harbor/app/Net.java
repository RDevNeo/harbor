package dev.harbor.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.IOException;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.net.ssl.X509ExtendedTrustManager;
import javax.security.auth.x500.X500Principal;

/** The only way the app reaches a hub (android/PROTOCOL.md). Every connection is mutual TLS with
 *  pinned keys: the hub must show the key (fingerprint) its workspace's directory lists, and
 *  the phone shows its own, an EC key made in the Android Keystore on first use that never
 *  leaves it. The account's Harbor token is bound to that key (Account), so a copied token
 *  alone gets nothing. Exceptions, both decided in Addr.how (Hub only ever asks for pinned
 *  connections since 0.85; these stay for test rigs):
 *  - loopback in plain HTTP without a key (adb reverse, test rigs);
 *  - a hub without a key learned once over Tailscale's VPN to a tailnet address.
 *  The platform HTTP stack gets no cleartext at all (res/xml/network.xml): Clerk and the
 *  account service are HTTPS. */
final class Net {
    /** Not sent: no safe way to reach the hub right now. */
    static final class Refused extends IOException {
        Refused(String msg) { super(msg); }
    }

    /** The hub answered with another key than the pinned one. */
    static final class WrongKey extends IOException {
        WrongKey() { super("This PC answered with another key than your account lists for it. If it was set up again, open Hub on it and sign in."); }
    }

    // ---- this phone's key ----

    private static final String ALIAS = "harbor-tls";
    private static KeyStore.PrivateKeyEntry entry;

    /** The phone's key and certificate, made in the Keystore the first time. */
    static synchronized KeyStore.PrivateKeyEntry identity() throws IOException {
        if (entry != null) return entry;
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (!ks.containsAlias(ALIAS)) {
                KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
                g.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                        .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                        .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                        .setCertificateSubject(new X500Principal("CN=Hub phone"))
                        .setCertificateSerialNumber(BigInteger.ONE)
                        .setCertificateNotBefore(new Date(1735689600000L))   // 2025-01-01
                        .setCertificateNotAfter(new Date(4891363200000L))    // 2125-01-01
                        .build());
                g.generateKeyPair();
            }
            entry = (KeyStore.PrivateKeyEntry) ks.getEntry(ALIAS, null);
            if (entry == null) throw new IOException("no key");
            return entry;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("This phone's key store isn't working: " + e.getMessage(), e);
        }
    }

    /** SHA-256 of a certificate's public key (its SubjectPublicKeyInfo), hex: what both sides pin. */
    static String fingerprint(X509Certificate c) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(c.getPublicKey().getEncoded());
            StringBuilder b = new StringBuilder();
            for (byte x : d) b.append(String.format(Locale.ROOT, "%02x", x & 0xff));
            return b.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** This phone's fingerprint ("" when the Keystore fails). */
    static String myFp() {
        try { return fingerprint((X509Certificate) identity().getCertificate()); } catch (IOException e) { return ""; }
    }

    /** Shows the Keystore key to the hub when it asks. */
    private static final class Keys extends X509ExtendedKeyManager {
        private final KeyStore.PrivateKeyEntry e;
        Keys(KeyStore.PrivateKeyEntry e) { this.e = e; }
        @Override public String chooseClientAlias(String[] t, Principal[] i, Socket s) { return ALIAS; }
        @Override public String chooseEngineClientAlias(String[] t, Principal[] i, SSLEngine en) { return ALIAS; }
        @Override public String[] getClientAliases(String t, Principal[] i) { return new String[] { ALIAS }; }
        @Override public X509Certificate[] getCertificateChain(String a) {
            java.security.cert.Certificate[] c = e.getCertificateChain();
            X509Certificate[] x = new X509Certificate[c.length];
            for (int k = 0; k < c.length; k++) x[k] = (X509Certificate) c[k];
            return x;
        }
        @Override public PrivateKey getPrivateKey(String a) { return e.getPrivateKey(); }
        @Override public String chooseServerAlias(String t, Principal[] i, Socket s) { return null; }
        @Override public String[] getServerAliases(String t, Principal[] i) { return null; }
    }

    /** The hub's key must be the pinned one (pin null: any, remembered in seen; Addr.how decides
     *  when that's allowed). No names or authorities: the key is the identity. */
    private static final class Pin extends X509ExtendedTrustManager {
        final String pin;
        volatile String seen;
        Pin(String pin) { this.pin = pin; }

        private void check(X509Certificate[] chain) throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException("no certificate");
            String fp = fingerprint(chain[0]);
            seen = fp;
            if (pin != null && !MessageDigest.isEqual(pin.getBytes(StandardCharsets.US_ASCII), fp.getBytes(StandardCharsets.US_ASCII)))
                throw new CertificateException("wrong key");
        }
        @Override public void checkServerTrusted(X509Certificate[] c, String a) throws CertificateException { check(c); }
        @Override public void checkServerTrusted(X509Certificate[] c, String a, Socket s) throws CertificateException { check(c); }
        @Override public void checkServerTrusted(X509Certificate[] c, String a, SSLEngine e) throws CertificateException { check(c); }
        @Override public void checkClientTrusted(X509Certificate[] c, String a) throws CertificateException { throw new CertificateException("client only"); }
        @Override public void checkClientTrusted(X509Certificate[] c, String a, Socket s) throws CertificateException { throw new CertificateException("client only"); }
        @Override public void checkClientTrusted(X509Certificate[] c, String a, SSLEngine e) throws CertificateException { throw new CertificateException("client only"); }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    // ---- Tailscale, only to upgrade a pairing from before 0.13 ----

    /** Tailscale's VPN network: a VPN with an address of its own in the tailnet. Null when off. */
    static Network vpn(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm == null) return null;
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities nc = cm.getNetworkCapabilities(n);
            if (nc == null || !nc.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            LinkProperties lp = cm.getLinkProperties(n);
            if (lp != null) for (LinkAddress la : lp.getLinkAddresses()) if (Addr.tailnet(la.getAddress())) return n;
        }
        return null;
    }

    private static Socket bound(Network n) {
        Socket s = new Socket();
        try {
            n.bindSocket(s);
            return s;
        } catch (IOException | RuntimeException e) {
            try { s.close(); } catch (IOException ignored) { }
            return null;
        }
    }

    /** True when an interface of this phone is up with a tailnet address (Tailscale's tun). */
    static boolean localUp() {
        List<InetAddress> own = new ArrayList<>();
        try {
            for (NetworkInterface i : Collections.list(NetworkInterface.getNetworkInterfaces()))
                if (i.isUp()) own.addAll(Collections.list(i.getInetAddresses()));
        } catch (Exception e) {
            return false;
        }
        return Addr.up(own);
    }

    // ---- connecting ----

    /** A connection to host:port, TLS pinned to pin (a fingerprint, or null for a pairing from
     *  before 0.13), for one request that closes it. Its seen() is the hub's fingerprint. */
    static Http open(String host, int port, String pin, String method, String path, int readTimeout, int connectTimeout) throws IOException {
        return new Http(conn(host, port, pin, readTimeout, connectTimeout), method, path, false, false, null);
    }

    /** A connection to host:port as open's, for requests in turn (Wire: kept between them by
     *  the PC's key). */
    static Wire.Conn conn(String host, int port, String pin, int readTimeout, int connectTimeout) throws IOException {
        String h = host.startsWith("[") && host.endsWith("]") ? host.substring(1, host.length() - 1) : host;
        boolean hasPin = pin != null && !pin.isEmpty();
        // One lookup decides where it goes (a name could resolve differently twice).
        InetAddress[] all = InetAddress.getAllByName(h);
        InetAddress first = all.length > 0 ? all[0] : null;
        boolean loop = first != null && first.isLoopbackAddress();
        Network n = null;
        InetAddress to = first;
        Addr.How how;
        if (hasPin || loop) {
            how = Addr.how(hasPin, loop, false, false);
        } else {
            n = Ui.app == null ? null : vpn(Ui.app);
            // On Tailscale's network its own DNS (MagicDNS) answers.
            InetAddress[] ts = n != null ? n.getAllByName(h) : (localUp() ? all : null);
            to = Addr.pick(ts);
            how = Addr.how(false, false, to != null, n != null || localUp());
        }
        if (how == Addr.How.REFUSE)
            throw new Refused("This pairing is from before Hub 0.13 and has no key for the PC: pair the phone again (Hub › Settings › Phones › Pair a phone).");
        Socket s = how == Addr.How.TLS_FIRST_USE && n != null ? bound(n) : null;
        if (s == null) s = new Socket();
        try {
            s.setTcpNoDelay(true); // a request's head and body go as written, not 40 ms later
            s.connect(new InetSocketAddress(to, port), connectTimeout);
            s.setSoTimeout(readTimeout);
            if (how == Addr.How.PLAIN_LOOPBACK) return new Wire.Conn(s, "", host, port, null);
            Pin trust = new Pin(hasPin ? pin : null);
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(new X509ExtendedKeyManager[] { new Keys(identity()) }, new TrustManager[] { trust }, null);
            SSLSocket ss = (SSLSocket) ctx.getSocketFactory().createSocket(s, h, port, true);
            List<String> want = new ArrayList<>();
            for (String p : ss.getSupportedProtocols()) if (p.equals("TLSv1.3") || p.equals("TLSv1.2")) want.add(p);
            ss.setEnabledProtocols(want.toArray(new String[0]));
            ss.setUseClientMode(true);
            ss.setSoTimeout(Math.max(connectTimeout, 8_000)); // the handshake
            try {
                ss.startHandshake();
            } catch (SSLHandshakeException e) {
                if (hasPin && trust.seen != null && !trust.seen.equals(pin)) throw new WrongKey();
                throw e;
            }
            ss.setSoTimeout(readTimeout);
            // Kept between requests by the key it showed: only a pinned one (Wire).
            return new Wire.Conn(ss, hasPin ? pin : "", host, port, trust.seen);
        } catch (IOException | RuntimeException | java.security.GeneralSecurityException e) {
            try { s.close(); } catch (IOException ignored) { }
            if (e instanceof IOException) throw (IOException) e;
            throw new IOException(e.getMessage(), e);
        }
    }

    /** One request (Wire.Http): head, optional body, then the answer. Through Hub the connection
     *  may stay open for the next request to the same PC; Net.open's closes. close() may be
     *  called from any thread. */
    static final class Http extends Wire.Http {
        Http(Wire.Conn c, String method, String path, boolean keep, boolean reused, Wire.Opener reopen) {
            super(c, method, path, keep, reused, reopen);
        }
    }

    // ---- the phone's network ----

    private static boolean watching;
    private static volatile long netHandle = -1;
    private static volatile boolean cellular;
    private static volatile String links;

    /** Follows the phone's default network: a change drops the kept connections (they lead
     *  nowhere on the new one) and says whether it's mobile data (Hub.candidates). Once per process. */
    static synchronized void watch(Context c) {
        if (watching || c == null) return;
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm == null) return;
        try {
            Network now = cm.getActiveNetwork();
            netHandle = now == null ? -1 : now.getNetworkHandle();
            NetworkCapabilities nc = now == null ? null : cm.getNetworkCapabilities(now);
            cellular = nc != null && mobile(nc);
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { moved(n.getNetworkHandle()); }
                @Override public void onLost(Network n) { moved(-1); }
                @Override public void onCapabilitiesChanged(Network n, NetworkCapabilities nc) {
                    cellular = mobile(nc);
                    moved(n.getNetworkHandle());
                }
                @Override public void onLinkPropertiesChanged(Network n, LinkProperties lp) {
                    // Its addresses changed (a new IPv6 prefix, Wi-Fi roamed): kept connections may be dead.
                    String now = n.getNetworkHandle() + " " + lp.getLinkAddresses();
                    String was = links;
                    links = now;
                    if (was != null && !was.equals(now)) Wire.flush();
                }
            });
            watching = true;
        } catch (RuntimeException ignored) { }
    }

    private static boolean mobile(NetworkCapabilities nc) {
        return nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && !nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                && !nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
    }

    private static void moved(long handle) {
        if (handle == netHandle) return;
        netHandle = handle;
        Wire.flush();
    }

    /** The phone's default network now (-1: none known): addresses that answered are kept per network. */
    static long network() { return netHandle; }

    /** The phone is on mobile data (no Wi-Fi): the PC's addresses on its home network can't answer. */
    static boolean onMobileData() { return cellular; }
}
