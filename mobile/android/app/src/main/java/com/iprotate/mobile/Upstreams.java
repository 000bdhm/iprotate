package com.iprotate.mobile;

import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.URLDecoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Ways of reaching the internet through something else: Tor's SOCKS port or a proxy from the pool.
 * Every upstream turns "connect me to host:port" into a connected socket. Hostnames are handed to
 * the proxy unresolved, so name lookups happen at the far end and never on this phone.
 */
final class Upstreams {
    private Upstreams() {}

    static final int CONNECT_TIMEOUT_MS = 12_000;

    interface Upstream {
        Socket open(String host, int port) throws IOException;

        String label();
    }

    /** The SOCKS port of the Tor process running inside this app. */
    static Upstream tor(int socksPort) {
        return new Socks(true, "127.0.0.1", socksPort, null, null, "tor");
    }

    /** Validates and normalises a proxy URL. Bare host:port means SOCKS5 with remote DNS. */
    static String normalize(String input) throws IllegalArgumentException {
        if (input == null || input.trim().isEmpty()) {
            throw new IllegalArgumentException("empty");
        }
        String raw = input.trim();
        String candidate = raw.matches("(?i)^[a-z][a-z0-9+.-]*://.*") ? raw : "socks5h://" + raw;
        URI u;
        try {
            u = new URI(candidate);
        } catch (Exception e) {
            throw new IllegalArgumentException("invalid URL");
        }
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("socks5h") && !scheme.equals("socks5") && !scheme.equals("socks4a")
                && !scheme.equals("socks4") && !scheme.equals("http") && !scheme.equals("https")) {
            throw new IllegalArgumentException("unsupported scheme");
        }
        String host = u.getHost();
        int port = u.getPort();
        if (host == null || host.isEmpty()) throw new IllegalArgumentException("missing host");
        if (port < 1 || port > 65535) throw new IllegalArgumentException("invalid port");
        String ui = u.getRawUserInfo();
        return scheme + "://" + (ui != null && !ui.isEmpty() ? ui + "@" : "") + host.toLowerCase(Locale.ROOT) + ":" + port;
    }

    static Upstream parse(String url) throws IllegalArgumentException {
        String norm = normalize(url);
        URI u = URI.create(norm);
        String scheme = u.getScheme();
        String user = null;
        String pass = null;
        String ui = u.getRawUserInfo();
        try {
            if (ui != null && !ui.isEmpty()) {
                int c = ui.indexOf(':');
                user = URLDecoder.decode(c < 0 ? ui : ui.substring(0, c), "UTF-8");
                pass = c < 0 ? "" : URLDecoder.decode(ui.substring(c + 1), "UTF-8");
            }
        } catch (Exception e) {
            throw new IllegalArgumentException("invalid credentials");
        }
        String label = norm;
        if (scheme.startsWith("socks")) {
            return new Socks(scheme.startsWith("socks5"), u.getHost(), u.getPort(), user, pass, label);
        }
        return new Http(scheme.equals("https"), u.getHost(), u.getPort(), user, pass, label);
    }

    // ---------------------------------------------------------------- shared helpers

    static Socket dial(String host, int port) throws IOException {
        Socket s = new Socket();
        try {
            s.setTcpNoDelay(true);
            s.connect(new InetSocketAddress(host, port), CONNECT_TIMEOUT_MS);
            s.setSoTimeout(CONNECT_TIMEOUT_MS);
            return s;
        } catch (IOException e) {
            closeQuietly(s);
            throw e;
        }
    }

    static void closeQuietly(Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Exception ignored) {
            // nothing useful to do
        }
    }

    /** The raw bytes of an IP literal, or null when the text is a hostname. Never touches DNS. */
    static byte[] literal(String host) {
        if (host.matches("\\d{1,3}(\\.\\d{1,3}){3}") || host.indexOf(':') >= 0) {
            try {
                return InetAddress.getByName(host).getAddress();
            } catch (UnknownHostException e) {
                return null;
            }
        }
        return null;
    }

    private static void writeAddress(OutputStream out, String host) throws IOException {
        byte[] ip = literal(host);
        if (ip != null) {
            out.write(ip.length == 4 ? 1 : 4);
            out.write(ip);
            return;
        }
        byte[] name = host.getBytes(StandardCharsets.UTF_8);
        if (name.length > 255) throw new IOException("Host name too long");
        out.write(3);
        out.write(name.length);
        out.write(name);
    }

    // ---------------------------------------------------------------- SOCKS 4a / 5

    private static final class Socks implements Upstream {
        private final boolean v5;
        private final String host;
        private final int port;
        private final String user;
        private final String pass;
        private final String label;

        Socks(boolean v5, String host, int port, String user, String pass, String label) {
            this.v5 = v5;
            this.host = host;
            this.port = port;
            this.user = user;
            this.pass = pass;
            this.label = label;
        }

        @Override
        public String label() {
            return label;
        }

        @Override
        public Socket open(String target, int targetPort) throws IOException {
            Socket s = dial(host, port);
            try {
                OutputStream out = s.getOutputStream();
                DataInputStream in = new DataInputStream(s.getInputStream());
                if (v5) {
                    handshake5(out, in, target, targetPort);
                } else {
                    handshake4(out, in, target, targetPort);
                }
                s.setSoTimeout(0);
                return s;
            } catch (IOException | RuntimeException e) {
                closeQuietly(s);
                throw e;
            }
        }

        private void handshake5(OutputStream out, DataInputStream in, String target, int targetPort)
                throws IOException {
            boolean auth = user != null;
            out.write(auth ? new byte[] {5, 2, 0, 2} : new byte[] {5, 1, 0});
            out.flush();
            byte[] r = new byte[2];
            in.readFully(r);
            if (r[0] != 5) throw new IOException("Not a SOCKS5 server");
            int method = r[1] & 0xff;
            if (method == 2) {
                if (!auth) throw new IOException("Proxy needs a username and password");
                byte[] u = user.getBytes(StandardCharsets.UTF_8);
                byte[] p = (pass == null ? "" : pass).getBytes(StandardCharsets.UTF_8);
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                b.write(1);
                b.write(u.length);
                b.write(u);
                b.write(p.length);
                b.write(p);
                out.write(b.toByteArray());
                out.flush();
                in.readFully(r);
                if (r[1] != 0) throw new IOException("Proxy rejected the credentials");
            } else if (method != 0) {
                throw new IOException("Proxy uses an unsupported login method");
            }

            ByteArrayOutputStream req = new ByteArrayOutputStream();
            req.write(5);
            req.write(1);
            req.write(0);
            writeAddress(req, target);
            req.write(targetPort >> 8);
            req.write(targetPort & 0xff);
            out.write(req.toByteArray());
            out.flush();

            byte[] h = new byte[4];
            in.readFully(h);
            if (h[1] != 0) throw new IOException("SOCKS5 reply " + (h[1] & 0xff));
            int atyp = h[3] & 0xff;
            int skip;
            if (atyp == 1) skip = 4 + 2;
            else if (atyp == 4) skip = 16 + 2;
            else if (atyp == 3) skip = (in.readUnsignedByte()) + 2;
            else throw new IOException("Bad SOCKS5 reply");
            in.readFully(new byte[skip]);
        }

        private void handshake4(OutputStream out, DataInputStream in, String target, int targetPort)
                throws IOException {
            byte[] ip = literal(target);
            if (ip != null && ip.length != 4) throw new IOException("SOCKS4 cannot reach IPv6 addresses");
            ByteArrayOutputStream req = new ByteArrayOutputStream();
            req.write(4);
            req.write(1);
            req.write(targetPort >> 8);
            req.write(targetPort & 0xff);
            if (ip != null) {
                req.write(ip);
            } else {
                req.write(new byte[] {0, 0, 0, 1}); // SOCKS4a: name follows the user id
            }
            if (user != null) req.write(user.getBytes(StandardCharsets.UTF_8));
            req.write(0);
            if (ip == null) {
                req.write(target.getBytes(StandardCharsets.UTF_8));
                req.write(0);
            }
            out.write(req.toByteArray());
            out.flush();
            byte[] r = new byte[8];
            in.readFully(r);
            if (r[1] != 90) throw new IOException("SOCKS4 request rejected");
        }
    }

    // ---------------------------------------------------------------- HTTP CONNECT

    private static final class Http implements Upstream {
        private final boolean tls;
        private final String host;
        private final int port;
        private final String user;
        private final String pass;
        private final String label;

        Http(boolean tls, String host, int port, String user, String pass, String label) {
            this.tls = tls;
            this.host = host;
            this.port = port;
            this.user = user;
            this.pass = pass;
            this.label = label;
        }

        @Override
        public String label() {
            return label;
        }

        @Override
        public Socket open(String target, int targetPort) throws IOException {
            Socket s = dial(host, port);
            try {
                if (tls) s = wrapTls(s, host, port);
                String hp = (target.indexOf(':') >= 0 ? "[" + target + "]" : target) + ":" + targetPort;
                StringBuilder req = new StringBuilder();
                req.append("CONNECT ").append(hp).append(" HTTP/1.1\r\nHost: ").append(hp).append("\r\n");
                if (user != null) {
                    String cred = user + ":" + (pass == null ? "" : pass);
                    req.append("Proxy-Authorization: Basic ")
                            .append(Base64.encodeToString(cred.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP))
                            .append("\r\n");
                }
                req.append("Proxy-Connection: keep-alive\r\n\r\n");
                OutputStream out = s.getOutputStream();
                out.write(req.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();

                String head = readHead(s.getInputStream());
                String status = head.split("\r\n", 2)[0];
                String[] parts = status.split(" ");
                if (parts.length < 2 || !parts[1].equals("200")) {
                    throw new IOException("Proxy answered: " + status);
                }
                s.setSoTimeout(0);
                return s;
            } catch (IOException | RuntimeException e) {
                closeQuietly(s);
                throw e;
            }
        }
    }

    /** Reads up to the blank line that ends an HTTP header block, one byte at a time. */
    static String readHead(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        int c;
        while ((c = in.read()) >= 0) {
            sb.append((char) c);
            int n = sb.length();
            if (n >= 4 && sb.charAt(n - 1) == '\n' && sb.charAt(n - 2) == '\r'
                    && sb.charAt(n - 3) == '\n' && sb.charAt(n - 4) == '\r') {
                return sb.toString();
            }
            if (n > 16_384) throw new IOException("Header too large");
        }
        throw new IOException("Connection closed early");
    }

    static SSLSocket wrapTls(Socket raw, String host, int port) throws IOException {
        SSLSocket ssl = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault())
                .createSocket(raw, host, port, true);
        ssl.startHandshake();
        if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ssl.getSession())) {
            closeQuietly(ssl);
            throw new IOException("Certificate does not match " + host);
        }
        return ssl;
    }
}
