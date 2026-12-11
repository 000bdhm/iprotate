package com.iprotate.mobile;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Asks an IP echo service which address it sees, going out through a given upstream so the answer
 * is the exit address and not the phone's own.
 */
final class IpLookup {
    private IpLookup() {}

    static final class Result {
        String ip;
        String country;
        String countryCode;
        String city;
        String org;
        Double lat;
        Double lon;
        long latencyMs;
    }

    /** host, path. Each returns JSON with the address and, where it can, a location. */
    private static final String[][] SERVICES = {
        {"ipwho.is", "/"},
        {"ipinfo.io", "/json"},
    };

    static Result lookup(Upstreams.Upstream up) throws IOException {
        IOException last = null;
        long started = System.currentTimeMillis();
        for (String[] svc : SERVICES) {
            try {
                String body = httpsGet(up, svc[0], svc[1]);
                Result r = parse(body);
                if (r != null) {
                    r.latencyMs = System.currentTimeMillis() - started;
                    return r;
                }
            } catch (Exception e) {
                last = e instanceof IOException ? (IOException) e : new IOException(String.valueOf(e.getMessage()));
            }
        }
        throw last != null ? last : new IOException("No IP service answered");
    }

    private static String httpsGet(Upstreams.Upstream up, String host, String path) throws IOException {
        Socket raw = up.open(host, 443);
        Socket tls = null;
        try {
            raw.setSoTimeout(15_000);
            tls = Upstreams.wrapTls(raw, host, 443);
            OutputStream out = tls.getOutputStream();
            String req = "GET " + path + " HTTP/1.0\r\nHost: " + host
                    + "\r\nUser-Agent: Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36"
                    + "\r\nAccept: application/json\r\nConnection: close\r\n\r\n";
            out.write(req.getBytes(StandardCharsets.US_ASCII));
            out.flush();

            InputStream in = tls.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int n;
            while ((n = in.read(chunk)) >= 0) {
                buf.write(chunk, 0, n);
                if (buf.size() > 65_536) break;
            }
            String all = new String(buf.toByteArray(), StandardCharsets.UTF_8);
            int split = all.indexOf("\r\n\r\n");
            if (split < 0) throw new IOException("Malformed answer from " + host);
            String status = all.substring(0, all.indexOf("\r\n"));
            if (!status.contains(" 200")) throw new IOException(host + " answered: " + status);
            return all.substring(split + 4);
        } finally {
            Upstreams.closeQuietly(tls);
            Upstreams.closeQuietly(raw);
        }
    }

    private static Result parse(String body) throws Exception {
        JSONObject o = new JSONObject(body.trim());
        if (o.has("success") && !o.optBoolean("success", true)) return null;
        String ip = o.optString("ip", "").trim();
        if (!looksLikeIp(ip)) return null;

        Result r = new Result();
        r.ip = ip;

        String code = o.optString("country_code", "");
        String country = o.optString("country", "");
        if (code.isEmpty() && country.length() == 2) {
            code = country;
            country = "";
        }
        if (code.length() == 2) {
            r.countryCode = code.toUpperCase(Locale.ROOT);
            if (country.length() < 3) {
                country = new Locale("", r.countryCode).getDisplayCountry(Locale.ENGLISH);
            }
        }
        r.country = country.isEmpty() ? null : country;
        r.city = emptyToNull(o.optString("city", ""));

        if (o.has("latitude") && o.has("longitude")) {
            r.lat = o.optDouble("latitude");
            r.lon = o.optDouble("longitude");
        } else if (o.has("loc")) {
            String[] p = o.optString("loc").split(",");
            if (p.length == 2) {
                try {
                    r.lat = Double.parseDouble(p[0]);
                    r.lon = Double.parseDouble(p[1]);
                } catch (NumberFormatException ignored) {
                    // location is optional
                }
            }
        }
        JSONObject conn = o.optJSONObject("connection");
        String org = conn != null ? conn.optString("org", conn.optString("isp", "")) : o.optString("org", "");
        r.org = emptyToNull(org);
        return r;
    }

    private static String emptyToNull(String s) {
        return s == null || s.trim().isEmpty() ? null : s.trim();
    }

    static boolean looksLikeIp(String v) {
        if (v == null) return false;
        if (v.matches("\\d{1,3}(\\.\\d{1,3}){3}")) {
            for (String part : v.split("\\.")) {
                if (Integer.parseInt(part) > 255) return false;
            }
            return true;
        }
        return v.contains(":") && v.matches("[0-9a-fA-F:.]+") && v.length() <= 45;
    }
}
