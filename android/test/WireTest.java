package dev.harbor.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.GZIPOutputStream;

/** Requests in turn on kept connections, gzip, and a kept connection found dead (Wire), against a
 *  small HTTP server here that behaves as the PC's (http.ts Keep). Plain JVM, no Android: build.sh
 *  runs it before packaging. */
public class WireTest {
    private static int failed;

    private static void check(boolean ok, String what) {
        if (!ok) { failed++; System.err.println("FAIL " + what); }
    }

    /** The PC: answers "/n" with how many requests its connection carried, "/big" gzipped when
     *  asked, "/slow" after a while; keeps the connection when asked; "/bye" answers, then closes
     *  the connection while saying it keeps it (as a PC restarting would leave it). */
    static final class Pc implements Runnable {
        final ServerSocket ss;
        final AtomicInteger connections = new AtomicInteger(), requests = new AtomicInteger();
        volatile boolean closeIdle;

        Pc() throws IOException { ss = new ServerSocket(0, 50, InetAddress.getLoopbackAddress()); }

        int port() { return ss.getLocalPort(); }

        @Override public void run() {
            while (!ss.isClosed()) {
                try {
                    Socket s = ss.accept();
                    connections.incrementAndGet();
                    new Thread(() -> serve(s)).start();
                } catch (IOException e) {
                    return;
                }
            }
        }

        private void serve(Socket s) {
            try (Socket so = s) {
                InputStream in = new BufferedInputStream(so.getInputStream());
                OutputStream out = so.getOutputStream();
                for (int n = 1; ; n++) {
                    String first = line(in);
                    if (first == null) return;
                    boolean keep = false, gzip = false;
                    long len = 0;
                    for (String l; !(l = line(in)).isEmpty(); ) {
                        String k = l.substring(0, l.indexOf(':')).trim().toLowerCase(), v = l.substring(l.indexOf(':') + 1).trim();
                        if (k.equals("connection")) keep = v.equalsIgnoreCase("keep-alive");
                        if (k.equals("accept-encoding")) gzip = v.contains("gzip");
                        if (k.equals("content-length")) len = Long.parseLong(v);
                    }
                    for (long i = 0; i < len; i++) in.read();
                    requests.incrementAndGet();
                    String path = first.split(" ")[1];
                    byte[] body;
                    String extra = "";
                    if (path.equals("/plain")) {
                        body = new byte[200_000];
                        java.util.Arrays.fill(body, (byte) 'x');
                    } else if (path.equals("/big")) {
                        StringBuilder b = new StringBuilder("{\"chats\":[");
                        for (int i = 0; i < 2000; i++) b.append(i == 0 ? "" : ",").append("{\"title\":\"chat ").append(i).append("\"}");
                        body = b.append("]}").toString().getBytes(StandardCharsets.UTF_8);
                        if (gzip) {
                            ByteArrayOutputStream z = new ByteArrayOutputStream();
                            try (GZIPOutputStream g = new GZIPOutputStream(z)) { g.write(body); }
                            body = z.toByteArray();
                            extra = "Content-Encoding: gzip\r\n";
                        }
                    } else {
                        if (path.equals("/slow")) Thread.sleep(400);
                        body = ("{\"n\":" + n + "}").getBytes(StandardCharsets.UTF_8);
                    }
                    out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + body.length + "\r\nConnection: "
                            + (keep ? "keep-alive" : "close") + "\r\n" + extra + "\r\n").getBytes(StandardCharsets.US_ASCII));
                    out.write(body);
                    out.flush();
                    if (!keep || path.equals("/bye")) return;
                    if (closeIdle) return;
                }
            } catch (Exception ignored) { }
        }

        private static String line(InputStream in) throws IOException {
            StringBuilder b = new StringBuilder();
            for (int c; (c = in.read()) != '\n'; ) {
                if (c < 0) return b.length() == 0 ? null : b.toString();
                if (c != '\r') b.append((char) c);
            }
            return b.toString();
        }
    }

    private static Wire.Conn dial(Pc pc) throws IOException {
        Socket s = new Socket(InetAddress.getLoopbackAddress(), pc.port());
        s.setSoTimeout(5_000);
        return new Wire.Conn(s, "pc-key", "127.0.0.1", pc.port(), "pc-key");
    }

    /** One GET as Hub makes it: a kept connection if there is one, else a new one. */
    private static Wire.Http get(Pc pc, String path) throws IOException {
        Wire.Opener fresh = () -> dial(pc);
        Wire.Conn kept = Wire.take("pc-key");
        return kept != null ? new Wire.Http(kept, "GET", path, true, true, fresh) : new Wire.Http(fresh.open(), "GET", path, true, false, fresh);
    }

    private static String read(Wire.Http h) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        try (InputStream in = h.in()) {
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
        }
        return b.toString("UTF-8");
    }

    public static void main(String[] args) throws Exception {
        Pc pc = new Pc();
        new Thread(pc).start();

        // Three calls, one connection.
        for (int i = 1; i <= 3; i++) {
            Wire.Http h = get(pc, "/n");
            check(h.code() == 200, "answered");
            check(read(h).equals("{\"n\":" + i + "}"), "request " + i + " on the same connection");
            h.close();
        }
        check(pc.connections.get() == 1, "one connection for three calls: " + pc.connections.get());
        check(Wire.idleCount() == 1, "kept after the last one");

        // gzip: unzipped for the caller.
        Wire.Http h = get(pc, "/big");
        String big = read(h);
        h.close();
        check(big.startsWith("{\"chats\":[{\"title\":\"chat 0\"}") && big.endsWith("{\"title\":\"chat 1999\"}]}"), "gzip unzipped");
        check(pc.connections.get() == 1, "still the same connection after a gzipped answer");

        // An answer not read whole: the connection isn't kept.
        h = get(pc, "/plain");
        h.code();
        h.in().read();
        h.close();
        check(Wire.idleCount() == 0, "an answer cut short drops its connection");

        // A body sent, then the next call on the same connection.
        h = get(pc, "/n");
        h.close(); // no answer read: dropped
        Wire.Opener fresh = () -> dial(pc);
        Wire.Http post = new Wire.Http(fresh.open(), "POST", "/n", true, false, fresh);
        try (OutputStream o = post.body(7)) { o.write("{\"a\":1}".getBytes(StandardCharsets.UTF_8)); }
        check(read(post).equals("{\"n\":1}"), "a POST on a new connection");
        post.close();
        h = get(pc, "/n");
        check(h.reused() && read(h).equals("{\"n\":2}"), "the next call reuses it");
        h.close();

        // The PC closed a kept connection (it restarted) just as it was used again: the request goes
        // again on a new one.
        Wire.Conn dead = dial(pc);
        Wire.Http bye = new Wire.Http(dead, "GET", "/bye", true, false, null);
        read(bye); // it said keep-alive, then closed
        Thread.sleep(50);
        int before = pc.connections.get();
        int asked = pc.requests.get();
        h = new Wire.Http(dead, "GET", "/n", true, true, () -> dial(pc));
        String got = read(h);
        h.close();
        check(got.equals("{\"n\":1}"), "a dead kept connection: the call answered on a new one (" + got + ")");
        check(pc.connections.get() == before + 1 && pc.requests.get() == asked + 1, "written once to the PC");

        // A closed kept connection is noticed before it's used (healthy): no request lost either way.
        Wire.flush();
        pc.closeIdle = true;
        h = get(pc, "/n");
        read(h);
        h.close();
        Thread.sleep(50);
        h = get(pc, "/n");
        check(!h.reused(), "a kept connection the PC closed isn't handed out");
        read(h);
        h.close();
        pc.closeIdle = false;

        // A timeout on a kept connection isn't written again (the PC may be working on it).
        h = get(pc, "/n");
        read(h);
        h.close();
        Wire.Conn kept = Wire.take("pc-key");
        check(kept != null, "kept");
        kept.s.setSoTimeout(100);
        asked = pc.requests.get();
        Wire.Http slow = new Wire.Http(kept, "GET", "/slow", true, true, () -> dial(pc));
        boolean timedOut = false;
        try { slow.code(); } catch (java.net.SocketTimeoutException e) { timedOut = true; }
        slow.close();
        Thread.sleep(500);
        check(timedOut && pc.requests.get() == asked + 1, "a timeout is said, not sent again");

        // Too old, or the network changed: not handed out.
        h = get(pc, "/n");
        read(h);
        h.close();
        long now = System.currentTimeMillis();
        Wire.clock = () -> now + Wire.MAX_IDLE_MS + 1_000;
        check(Wire.take("pc-key") == null, "idle too long: dropped");
        Wire.clock = System::currentTimeMillis;
        h = get(pc, "/n");
        read(h);
        h.close();
        Wire.flush();
        check(Wire.idleCount() == 0 && Wire.take("pc-key") == null, "a network change drops them all");

        // Without keep (Net.open's): Connection: close, nothing kept.
        Wire.Http once = new Wire.Http(dial(pc), "GET", "/n", false, false, null);
        read(once);
        once.close();
        check(Wire.idleCount() == 0, "a closing request keeps nothing");

        pc.ss.close();
        if (failed > 0) {
            System.err.println(failed + " wire check(s) failed");
            System.exit(1);
        }
        System.out.println("WireTest: ok");
    }
}
