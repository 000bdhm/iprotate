package com.iprotate.mobile;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketAddress;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * A tiny SOCKS5 server on 127.0.0.1 that the tunnel talks to. Everything the phone sends ends up
 * here and is forwarded to whichever upstream (Tor or a pool proxy) is current. Switching the
 * upstream is a single assignment, so the VPN never has to restart to rotate.
 *
 * With no upstream every request is refused, which is what turns the tunnel into a dead end while
 * Tor is still starting or after it has failed.
 *
 * It requires a random username and password so other apps on the phone cannot borrow the tunnel.
 * UDP is answered for DNS only; everything else UDP is dropped, so nothing slips out unproxied.
 */
final class Relay {
    interface Dns {
        byte[] resolve(byte[] query) throws IOException;
    }

    private final ExecutorService pool = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "relay");
        t.setDaemon(true);
        return t;
    });
    private final Set<Closeable> live = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Set<Socket> pipes = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final byte[] user;
    private final byte[] pass;

    private volatile Upstreams.Upstream upstream;
    private volatile Dns dns;
    private volatile boolean running;
    private ServerSocket server;

    Relay() {
        SecureRandom rnd = new SecureRandom();
        user = randomToken(rnd);
        pass = randomToken(rnd);
    }

    private static byte[] randomToken(SecureRandom rnd) {
        byte[] raw = new byte[12];
        rnd.nextBytes(raw);
        StringBuilder sb = new StringBuilder();
        for (byte b : raw) sb.append(String.format("%02x", b));
        return sb.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII);
    }

    String user() {
        return new String(user, java.nio.charset.StandardCharsets.US_ASCII);
    }

    String pass() {
        return new String(pass, java.nio.charset.StandardCharsets.US_ASCII);
    }

    int start() throws IOException {
        server = new ServerSocket(0, 256, InetAddress.getByName("127.0.0.1"));
        running = true;
        pool.execute(this::acceptLoop);
        return server.getLocalPort();
    }

    void setUpstream(Upstreams.Upstream next) {
        upstream = next;
    }

    Upstreams.Upstream upstream() {
        return upstream;
    }

    void setDns(Dns next) {
        dns = next;
    }

    /** Cuts every connection that is currently being relayed, so apps reconnect over the new exit. */
    void closeAll() {
        for (Socket s : pipes) Upstreams.closeQuietly(s);
        pipes.clear();
    }

    void stop() {
        running = false;
        Upstreams.closeQuietly(server);
        for (Closeable c : live) Upstreams.closeQuietly(c);
        live.clear();
        pipes.clear();
        pool.shutdownNow();
    }

    // ------------------------------------------------------------------ server

    private void acceptLoop() {
        while (running) {
            try {
                final Socket c = server.accept();
                pool.execute(() -> handle(c));
            } catch (IOException e) {
                return;
            }
        }
    }

    private void handle(Socket c) {
        live.add(c);
        boolean handedOff = false;
        try {
            c.setTcpNoDelay(true);
            DataInputStream in = new DataInputStream(c.getInputStream());
            OutputStream out = c.getOutputStream();

            // Greeting: only username/password is accepted.
            if (in.readUnsignedByte() != 5) return;
            int n = in.readUnsignedByte();
            byte[] methods = new byte[n];
            in.readFully(methods);
            boolean offersAuth = false;
            for (byte m : methods) if (m == 2) offersAuth = true;
            if (!offersAuth) {
                out.write(new byte[] {5, (byte) 0xff});
                return;
            }
            out.write(new byte[] {5, 2});
            out.flush();

            in.readUnsignedByte(); // auth sub-negotiation version
            byte[] u = new byte[in.readUnsignedByte()];
            in.readFully(u);
            byte[] p = new byte[in.readUnsignedByte()];
            in.readFully(p);
            if (!Arrays.equals(u, user) || !Arrays.equals(p, pass)) {
                out.write(new byte[] {1, 1});
                return;
            }
            out.write(new byte[] {1, 0});
            out.flush();

            // Request.
            byte[] head = new byte[4];
            in.readFully(head);
            int cmd = head[1] & 0xff;
            int atyp = head[3] & 0xff;
            String host;
            if (atyp == 1) {
                byte[] a = new byte[4];
                in.readFully(a);
                host = InetAddress.getByAddress(a).getHostAddress();
            } else if (atyp == 4) {
                byte[] a = new byte[16];
                in.readFully(a);
                host = InetAddress.getByAddress(a).getHostAddress();
            } else if (atyp == 3) {
                byte[] a = new byte[in.readUnsignedByte()];
                in.readFully(a);
                host = new String(a, java.nio.charset.StandardCharsets.UTF_8);
            } else {
                reply(out, 8);
                return;
            }
            int port = (in.readUnsignedByte() << 8) | in.readUnsignedByte();

            if (cmd == 1) {
                handedOff = connect(c, out, host, port);
            } else if (cmd == 3) {
                udpAssociate(in, out);
            } else {
                reply(out, 7);
            }
        } catch (IOException | RuntimeException ignored) {
            // a dropped client is routine
        } finally {
            if (!handedOff) {
                Upstreams.closeQuietly(c);
                live.remove(c);
            }
        }
    }

    private static void reply(OutputStream out, int code) throws IOException {
        out.write(new byte[] {5, (byte) code, 0, 1, 0, 0, 0, 0, 0, 0});
        out.flush();
    }

    /** Returns true once the two sockets are being piped and own their own cleanup. */
    private boolean connect(Socket client, OutputStream out, String host, int port) throws IOException {
        Upstreams.Upstream up = upstream;
        if (up == null) {
            reply(out, 1);
            return false;
        }
        Socket remote;
        try {
            remote = up.open(host, port);
        } catch (IOException e) {
            reply(out, 4);
            return false;
        }
        live.add(remote);
        reply(out, 0);
        pipe(client, remote);
        return true;
    }

    private void pipe(Socket a, Socket b) {
        pipes.add(a);
        pipes.add(b);
        final AtomicInteger left = new AtomicInteger(2);
        final Runnable done = () -> {
            if (left.decrementAndGet() == 0) {
                Upstreams.closeQuietly(a);
                Upstreams.closeQuietly(b);
                live.remove(a);
                live.remove(b);
                pipes.remove(a);
                pipes.remove(b);
            }
        };
        try {
            pool.execute(() -> {
                copy(b, a);
                done.run();
            });
        } catch (RuntimeException e) { // pool already shut down
            Upstreams.closeQuietly(a);
            Upstreams.closeQuietly(b);
            return;
        }
        copy(a, b);
        done.run();
    }

    private static void copy(Socket from, Socket to) {
        byte[] buf = new byte[16_384];
        try {
            InputStream i = from.getInputStream();
            OutputStream o = to.getOutputStream();
            int n;
            while ((n = i.read(buf)) >= 0) {
                o.write(buf, 0, n);
            }
        } catch (IOException | RuntimeException e) {
            Upstreams.closeQuietly(from);
            Upstreams.closeQuietly(to);
            return;
        }
        try {
            to.shutdownOutput(); // pass the half-close on and let the other direction finish
        } catch (IOException | RuntimeException e) {
            Upstreams.closeQuietly(from);
            Upstreams.closeQuietly(to);
        }
    }

    // ------------------------------------------------------------------ UDP (DNS only)

    private void udpAssociate(DataInputStream control, OutputStream out) throws IOException {
        final DatagramSocket ds = new DatagramSocket(0, InetAddress.getByName("127.0.0.1"));
        live.add(ds);
        try {
            int port = ds.getLocalPort();
            out.write(new byte[] {5, 0, 0, 1, 127, 0, 0, 1, (byte) (port >> 8), (byte) port});
            out.flush();
            pool.execute(() -> udpLoop(ds));
            // The association lives exactly as long as the TCP connection that asked for it.
            while (control.read() >= 0) {
                // ignore anything the client sends
            }
        } finally {
            Upstreams.closeQuietly(ds);
            live.remove(ds);
        }
    }

    private void udpLoop(DatagramSocket ds) {
        byte[] buf = new byte[4096];
        while (!ds.isClosed()) {
            DatagramPacket p = new DatagramPacket(buf, buf.length);
            try {
                ds.receive(p);
            } catch (IOException e) {
                return;
            }
            byte[] d = Arrays.copyOfRange(p.getData(), p.getOffset(), p.getOffset() + p.getLength());
            int off = udpHeaderLength(d);
            if (off < 0) continue;
            int port = ((d[off - 2] & 0xff) << 8) | (d[off - 1] & 0xff);
            if (port != 53) continue; // only DNS is answered; the rest of UDP is dropped
            final byte[] header = Arrays.copyOfRange(d, 0, off);
            final byte[] query = Arrays.copyOfRange(d, off, d.length);
            final SocketAddress from = p.getSocketAddress();
            try {
                pool.execute(() -> answerDns(ds, from, header, query));
            } catch (RuntimeException e) {
                return;
            }
        }
    }

    private void answerDns(DatagramSocket ds, SocketAddress to, byte[] header, byte[] query) {
        Dns resolver = dns;
        if (resolver == null) return;
        try {
            byte[] answer = resolver.resolve(query);
            if (answer == null) return;
            byte[] out = new byte[header.length + answer.length];
            System.arraycopy(header, 0, out, 0, header.length);
            System.arraycopy(answer, 0, out, header.length, answer.length);
            ds.send(new DatagramPacket(out, out.length, to));
        } catch (IOException | RuntimeException ignored) {
            // the app will retry
        }
    }

    /** Length of the SOCKS5 UDP header, or -1 when the datagram is fragmented or malformed. */
    private static int udpHeaderLength(byte[] d) {
        if (d.length < 10 || d[2] != 0) return -1;
        int atyp = d[3] & 0xff;
        int len;
        if (atyp == 1) len = 4 + 4 + 2;
        else if (atyp == 4) len = 4 + 16 + 2;
        else if (atyp == 3) len = 4 + 1 + (d[4] & 0xff) + 2;
        else return -1;
        return d.length >= len ? len : -1;
    }

    // ------------------------------------------------------------------ DNS resolvers

    /** Plain DNS over UDP to Tor's DNSPort, which resolves through the Tor network. */
    static Dns torDns(final int dnsPort) {
        return query -> {
            DatagramSocket s = new DatagramSocket();
            try {
                s.setSoTimeout(6_000);
                InetAddress lo = InetAddress.getByName("127.0.0.1");
                s.send(new DatagramPacket(query, query.length, lo, dnsPort));
                byte[] buf = new byte[4096];
                DatagramPacket r = new DatagramPacket(buf, buf.length);
                s.receive(r);
                return Arrays.copyOfRange(buf, 0, r.getLength());
            } finally {
                s.close();
            }
        };
    }

    /** DNS over TCP, carried through whatever upstream is current. Used for pool proxies. */
    static Dns tcpDns(final Relay relay) {
        return query -> {
            Upstreams.Upstream up = relay.upstream;
            if (up == null) return null;
            Socket s = up.open("1.1.1.1", 53);
            try {
                s.setSoTimeout(8_000);
                OutputStream o = s.getOutputStream();
                byte[] framed = new byte[query.length + 2];
                framed[0] = (byte) (query.length >> 8);
                framed[1] = (byte) query.length;
                System.arraycopy(query, 0, framed, 2, query.length);
                o.write(framed);
                o.flush();
                DataInputStream in = new DataInputStream(s.getInputStream());
                int len = in.readUnsignedShort();
                byte[] ans = new byte[len];
                in.readFully(ans);
                return ans;
            } finally {
                Upstreams.closeQuietly(s);
            }
        };
    }
}
