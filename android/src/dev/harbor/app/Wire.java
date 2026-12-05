package dev.harbor.app;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/** HTTP/1.1 to a PC over one connection (Net makes it: TCP, then TLS pinned to the PC's key), and
 *  the connections kept open between requests. Plain Java, no Android: android/test/WireTest.java
 *  checks it on the JVM (build.sh runs it).
 *
 *  On 3G/4G a new connection costs three round trips and a Keystore signature before the first
 *  byte of a request goes out (TCP, the TLS handshake with the phone's key, then the request): a
 *  second or more per call away from home. Calls through Hub ask the PC to keep the connection
 *  (`Connection: keep-alive`) and take gzip (`Accept-Encoding: gzip`); a PC that does (Hub from
 *  2026-12-05, http.ts Keep) says `Connection: keep-alive`, and once the answer was read whole the
 *  connection waits here (at most 50 s, the PC keeps it 65) for the next call to the same PC. A PC
 *  that doesn't closes it as before. A kept connection found dead when it's used again (the PC
 *  restarted, the network changed) before any byte of the answer came is replaced by a new one and
 *  the request written again: nothing of it reached the PC's handler (it reads a whole request
 *  before it answers), and sends carry a client_id the PC runs once anyway. */
class Wire {
    /** A kept connection goes unused at most this long: the PC drops it after 65 s. */
    static final long MAX_IDLE_MS = 50_000;
    /** Kept connections per PC: the PC takes 8 at once from one address on the internet. */
    static final int MAX_IDLE = 3;
    /** A request whose body is bigger isn't kept for writing again (an upload): it goes on a new connection. */
    static final int REPLAY_MAX = 1 << 20;

    /** One connection to a PC (key: the PC's pinned key), its streams kept across requests. */
    static final class Conn {
        final Socket s;
        final String key, host, seen;
        final int port;
        final InputStream in;
        final OutputStream out;
        final long epoch;
        long idleSince;
        int uses;

        Conn(Socket s, String key, String host, int port, String seen) throws IOException {
            this.s = s;
            this.key = key;
            this.host = host;
            this.port = port;
            this.seen = seen;
            this.in = new BufferedInputStream(s.getInputStream(), 1 << 14);
            this.out = new BufferedOutputStream(s.getOutputStream(), 1 << 16);
            synchronized (Wire.class) { this.epoch = Wire.epoch; }
        }

        void close() {
            try { s.close(); } catch (IOException ignored) { }
        }

        /** Open, and nothing came on it while it waited (an end or anything else means the PC is
         *  done with it). A 1 ms read, as OkHttp checks its pooled connections. */
        boolean healthy() {
            if (s.isClosed() || s.isInputShutdown() || s.isOutputShutdown()) return false;
            int was;
            try { was = s.getSoTimeout(); } catch (IOException e) { return false; }
            try {
                s.setSoTimeout(1);
                in.mark(1);
                int b = in.read();
                if (b >= 0) in.reset();
                return false; // an end, or bytes nobody asked for
            } catch (SocketTimeoutException e) {
                return true;
            } catch (IOException e) {
                return false;
            } finally {
                try { s.setSoTimeout(was); } catch (IOException ignored) { }
            }
        }
    }

    /** A new connection to the same PC, for a request whose kept one was found dead. */
    interface Opener { Conn open() throws IOException; }

    // ---- kept connections ----

    private static final Map<String, ArrayDeque<Conn>> idle = new HashMap<>();
    private static long epoch;
    /** For the tests: the clock. */
    static java.util.function.LongSupplier clock = System::currentTimeMillis;

    /** A kept connection to the PC with this key, alive, or null. */
    static Conn take(String key) {
        if (key == null || key.isEmpty()) return null;
        for (;;) {
            Conn c;
            synchronized (Wire.class) {
                ArrayDeque<Conn> q = idle.get(key);
                c = q == null ? null : q.pollLast(); // the most recent: the likeliest to be alive
                if (q != null && q.isEmpty()) idle.remove(key);
            }
            if (c == null) return null;
            boolean fresh;
            synchronized (Wire.class) { fresh = c.epoch == epoch && clock.getAsLong() - c.idleSince <= MAX_IDLE_MS; }
            if (fresh && c.healthy()) return c;
            c.close();
        }
    }

    /** Keeps c for the next request to its PC. */
    static void give(Conn c) {
        Conn drop = null;
        synchronized (Wire.class) {
            if (c.epoch != epoch || c.s.isClosed() || c.key.isEmpty()) {
                drop = c;
            } else {
                c.idleSince = clock.getAsLong();
                ArrayDeque<Conn> q = idle.computeIfAbsent(c.key, k -> new ArrayDeque<>());
                q.addLast(c);
                if (q.size() > MAX_IDLE) drop = q.pollFirst();
            }
        }
        if (drop != null) drop.close();
    }

    /** Drops every kept connection: the phone's network changed, they lead nowhere now. */
    static void flush() {
        List<Conn> all = new ArrayList<>();
        synchronized (Wire.class) {
            epoch++;
            for (ArrayDeque<Conn> q : idle.values()) all.addAll(q);
            idle.clear();
        }
        for (Conn c : all) c.close();
    }

    /** Kept connections now (the tests). */
    static synchronized int idleCount() {
        int n = 0;
        for (Iterator<ArrayDeque<Conn>> i = idle.values().iterator(); i.hasNext(); ) n += i.next().size();
        return n;
    }

    // ---- one request ----

    /** One request on a connection: head, optional body, then the answer. close() may be called
     *  from any thread; it keeps the connection for the next request only when this one was
     *  asked to (keep), the PC said it keeps it and the answer was read whole. */
    static class Http {
        private Conn conn;
        final String method, path;
        /** The PC's fingerprint as its TLS handshake showed it (null: plain loopback). */
        final String seen;
        /** Which PC of the workspace took it (Hub.open: "" the first one, else its mesh id). */
        volatile String pc = "";
        private final boolean keep;
        private boolean reused;
        private final Opener reopen;
        private final StringBuilder head;
        private ByteArrayOutputStream sent; // what was written, while it may be written again
        private boolean broken; // writing on a kept connection failed: written again on a new one
        private OutputStream out;
        private InputStream in;
        private Limited body;
        private int code = -1;
        private long length = -1;
        private String range, encoding, etag;
        private boolean pcKeeps, gotByte, closed;

        /** keep: ask the PC to keep the connection and send gzip. reused: conn was kept from an
         *  earlier request (reopen gives a new one should it be dead). */
        Http(Conn conn, String method, String path, boolean keep, boolean reused, Opener reopen) {
            this.conn = conn;
            this.method = method;
            this.path = path;
            this.seen = conn.seen;
            this.keep = keep;
            this.reused = reused && reopen != null;
            this.reopen = reopen;
            String hp = conn.host.contains(":") && !conn.host.startsWith("[") ? "[" + conn.host + "]" : conn.host;
            head = new StringBuilder(method).append(' ').append(path).append(" HTTP/1.1\r\n");
            header("Host", hp + ":" + conn.port);
        }

        /** Whether this request went on a kept connection (the tests). */
        boolean reused() { return reused; }

        void header(String k, String v) {
            head.append(k).append(": ").append(v.replace("\r", "").replace("\n", "")).append("\r\n");
        }

        /** Sends the head with this Content-Length; write the body to the stream returned. */
        OutputStream body(long len) throws IOException {
            if (out == null && reused && len > REPLAY_MAX) {
                // Too big to write again should the kept connection be dead: a new one.
                Conn fresh = reopen.open();
                give(conn);
                conn = fresh;
                reused = false;
            }
            header("Content-Length", String.valueOf(len));
            send();
            return out;
        }

        private void send() throws IOException {
            if (out != null) return;
            if (!method.equals("GET") && !method.equals("HEAD") && head.indexOf("\r\nContent-Length:") < 0)
                header("Content-Length", "0");
            if (keep) {
                header("Connection", "keep-alive");
                header("Accept-Encoding", "gzip");
            } else {
                header("Connection", "close");
            }
            byte[] h = head.append("\r\n").toString().getBytes(StandardCharsets.UTF_8);
            if (reused) sent = new ByteArrayOutputStream(h.length + 256);
            write(h, 0, h.length);
            // Closing the body only flushes: the socket stays open for the answer.
            out = new OutputStream() {
                @Override public void write(int b) throws IOException { write(new byte[] { (byte) b }, 0, 1); }
                @Override public void write(byte[] b, int off, int len) throws IOException { Http.this.write(b, off, len); }
                @Override public void flush() throws IOException { Http.this.flush(); }
                @Override public void close() throws IOException { Http.this.flush(); }
            };
        }

        private void write(byte[] b, int off, int len) throws IOException {
            if (sent != null) {
                if (sent.size() + len > REPLAY_MAX + 64 * 1024) sent = null;
                else sent.write(b, off, len);
            }
            if (broken) return;
            try {
                conn.out.write(b, off, len);
            } catch (IOException e) {
                if (sent == null) throw e;
                broken = true; // written again on a new connection once the body is all here
            }
        }

        private void flush() throws IOException {
            if (broken) return;
            try {
                conn.out.flush();
            } catch (IOException e) {
                if (sent == null) throw e;
                broken = true;
            }
        }

        /** The status code; reads the answer's head the first time. */
        int code() throws IOException {
            if (code >= 0) return code;
            send();
            flush();
            try {
                if (broken) throw new EOFException("the kept connection was closed");
                readHead();
            } catch (IOException e) {
                // A kept connection the PC (or the network) had dropped: nothing of this request
                // reached the PC's handler. Once on a new connection. Not a timeout: the PC may
                // be working on it.
                if (!reused || sent == null || gotByte || e instanceof SocketTimeoutException) throw e;
                byte[] again = sent.toByteArray();
                conn.close();
                conn = reopen.open();
                reused = false;
                sent = null;
                broken = false;
                conn.out.write(again);
                conn.out.flush();
                readHead();
            }
            return code;
        }

        private void readHead() throws IOException {
            InputStream r = conn.in;
            String status = line(r);
            String[] p = status.split(" ", 3);
            if (p.length < 2 || !p[0].startsWith("HTTP/")) throw new IOException("bad reply from the PC");
            try { code = Integer.parseInt(p[1]); } catch (NumberFormatException e) { throw new IOException("bad reply from the PC"); }
            for (String l; !(l = line(r)).isEmpty(); ) {
                int i = l.indexOf(':');
                String name = i > 0 ? l.substring(0, i).trim().toLowerCase(Locale.ROOT) : "";
                String v = i > 0 ? l.substring(i + 1).trim() : "";
                if (name.equals("content-length")) {
                    try { length = Long.parseLong(v); } catch (NumberFormatException ignored) { }
                } else if (name.equals("content-range")) {
                    range = v;
                } else if (name.equals("etag")) {
                    etag = v;
                } else if (name.equals("content-encoding")) {
                    encoding = v.toLowerCase(Locale.ROOT);
                } else if (name.equals("connection")) {
                    pcKeeps = v.toLowerCase(Locale.ROOT).contains("keep-alive");
                }
            }
            if (length >= 0) {
                body = new Limited(r, length, !keep);
                in = body;
            } else {
                in = r; // to the end of the connection: never kept
            }
        }

        /** Content-Length of the answer as it came (gzipped: its compressed size), -1 if none. */
        long length() throws IOException { code(); return length; }

        /** The answer's ETag, null if none. */
        String etag() throws IOException { code(); return etag; }

        /** The answer's Content-Range, null if none. */
        String range() throws IOException { code(); return range; }

        /** The answer's body (for errors too), unzipped. */
        InputStream in() throws IOException {
            code();
            if ("gzip".equals(encoding)) {
                encoding = null;
                in = new GZIPInputStream(in, 1 << 14);
            }
            return in;
        }

        void close() {
            synchronized (this) {
                if (closed) return;
                closed = true;
            }
            Limited b = body;
            boolean kept = keep && pcKeeps && code >= 0 && b != null && b.left() == 0 && !broken && !conn.s.isClosed();
            if (kept) {
                conn.uses++;
                give(conn);
            } else {
                conn.close();
            }
        }

        private String line(InputStream r) throws IOException {
            StringBuilder b = new StringBuilder();
            for (int c; (c = r.read()) != '\n'; ) {
                if (c < 0) throw new EOFException("unexpected end of stream");
                gotByte = true;
                if (b.length() > 16_384) throw new IOException("bad reply from the PC");
                if (c != '\r') b.append((char) c);
            }
            return b.toString();
        }
    }

    /** At most n bytes of in. Closing it closes in only when the connection isn't to be kept. */
    static final class Limited extends InputStream {
        private final InputStream in;
        private final boolean closeIn;
        private volatile long left; // read by close() on another thread (no lock: a read may be blocked)

        Limited(InputStream in, long n, boolean closeIn) { this.in = in; this.left = n; this.closeIn = closeIn; }

        long left() { return left; }

        @Override public int read() throws IOException {
            if (left <= 0) return -1;
            int c = in.read();
            if (c >= 0) left--;
            return c;
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = in.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }

        @Override public int available() throws IOException {
            return (int) Math.min(left, in.available());
        }

        @Override public void close() throws IOException { if (closeIn) in.close(); }
    }
}
