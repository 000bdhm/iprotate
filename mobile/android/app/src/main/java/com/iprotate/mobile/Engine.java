package com.iprotate.mobile;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * The brain of the app. One instance per process holds the settings, the proxy pool and the state
 * the UI reads, and runs the start / rotate / stop sequences on a single worker thread so they can
 * never overlap.
 *
 * Killswitch semantics on Android:
 *  - on:  the tunnel comes up before Tor does and stays up if Tor fails, so there is no moment when
 *         traffic can leave directly. Tor is restarted in the background.
 *  - off: the tunnel only comes up once an exit works, and if Tor dies the tunnel is dropped so the
 *         phone keeps its internet (traffic is then direct).
 * Neither can cover the app being killed outright; for that, Android's own "Always-on VPN" and
 * "Block connections without VPN" are the real guard, and the UI points to them.
 */
final class Engine {
    static final Engine I = new Engine();
    static final String VERSION = "1.1.0";

    enum Phase { IDLE, STARTING, RUNNING, STOPPING }

    private static final class Fail extends RuntimeException {
        Fail(String code) {
            super(code);
        }
    }

    private static final class Cancelled extends RuntimeException {}

    private Context app;
    private SharedPreferences prefs;
    private HistoryLog history;
    private JSONObject cfg = new JSONObject();

    private final ScheduledExecutorService sched = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "engine");
        t.setDaemon(true);
        return t;
    });
    private final ExecutorService io = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "engine-io");
        t.setDaemon(true);
        return t;
    });

    private volatile Phase phase = Phase.IDLE;
    private volatile String stage;          // what a start is waiting on: tor | proxy | tunnel | exit
    private volatile int bootstrap = -1;
    private volatile String error;
    private volatile IpLookup.Result current;
    private volatile String currentProxy;
    private volatile long lastRotation;
    private volatile long nextRotation;
    private volatile int rotations;
    private volatile int historyRev;
    private volatile boolean stopRequested;
    private volatile boolean startQueued;
    private volatile String torError;
    private volatile boolean recovering;

    private TorVpnService svc;
    private Relay relay;
    private TorRunner tor;
    private ScheduledFuture<?> tick;
    private int poolIndex = -1;
    private volatile int relayPort = -1;

    private Engine() {}

    // ------------------------------------------------------------------ setup & settings

    synchronized void init(Context c) {
        if (app != null) return;
        app = c.getApplicationContext();
        prefs = app.getSharedPreferences("iprotate", Context.MODE_PRIVATE);
        history = new HistoryLog(new File(app.getFilesDir(), "history.jsonl"));
        try {
            cfg = new JSONObject(prefs.getString("config", "{}"));
        } catch (JSONException e) {
            cfg = new JSONObject();
        }
    }

    ExecutorService io() {
        return io;
    }

    private void saveCfg() {
        prefs.edit().putString("config", cfg.toString()).apply();
    }

    private int interval() {
        return Math.max(10, cfg.optInt("interval", 120));
    }

    private String mode() {
        return "pool".equals(cfg.optString("mode", "tor")) ? "pool" : "tor";
    }

    private boolean killswitch() {
        return cfg.optBoolean("killswitch", true);
    }

    private boolean dropOnRotate() {
        return cfg.optBoolean("dropOnRotate", false);
    }

    private boolean splitEnabled() {
        return cfg.optBoolean("splitEnabled", false);
    }

    private String splitMode() {
        return "include".equals(cfg.optString("splitMode", "exclude")) ? "include" : "exclude";
    }

    private List<String> strings(String key) {
        List<String> out = new ArrayList<>();
        JSONArray a = cfg.optJSONArray(key);
        if (a != null) {
            for (int i = 0; i < a.length(); i++) {
                String s = a.optString(i, "");
                if (!s.isEmpty()) out.add(s);
            }
        }
        return out;
    }

    private void putStrings(String key, List<String> values) {
        try {
            cfg.put(key, new JSONArray(values));
        } catch (JSONException ignored) {
            // cannot happen for plain strings
        }
    }

    synchronized void saveSettings(JSONObject patch) {
        try {
            if (patch.has("interval")) cfg.put("interval", Math.max(10, Math.min(86_400, patch.optInt("interval", 120))));
            if (patch.has("mode")) cfg.put("mode", "pool".equals(patch.optString("mode")) ? "pool" : "tor");
            if (patch.has("dropOnRotate")) cfg.put("dropOnRotate", patch.optBoolean("dropOnRotate"));
            saveCfg();
        } catch (JSONException ignored) {
            // values are plain primitives
        }
        if (phase == Phase.RUNNING && patch.has("interval")) sched.execute(this::scheduleTick);
    }

    synchronized void setKillswitch(boolean on) {
        try {
            cfg.put("killswitch", on);
            saveCfg();
        } catch (JSONException ignored) {
            // plain boolean
        }
    }

    synchronized void setSplit(JSONObject patch) {
        try {
            if (patch.has("enabled")) cfg.put("splitEnabled", patch.optBoolean("enabled"));
            if (patch.has("mode")) cfg.put("splitMode", "include".equals(patch.optString("mode")) ? "include" : "exclude");
            if (patch.has("apps")) {
                JSONArray in = patch.optJSONArray("apps");
                List<String> apps = new ArrayList<>();
                if (in != null) for (int i = 0; i < in.length(); i++) apps.add(in.optString(i));
                putStrings("splitApps", apps);
            }
            saveCfg();
        } catch (JSONException ignored) {
            // plain values
        }
        if (phase == Phase.RUNNING) sched.execute(this::applySplit);
    }

    // ------------------------------------------------------------------ proxy pool

    synchronized JSONObject addProxies(String text) {
        List<String> pool = strings("proxies");
        JSONArray added = new JSONArray();
        JSONArray rejected = new JSONArray();
        for (String token : text.split("[\\s,;]+")) {
            String t = token.trim();
            if (t.isEmpty() || t.startsWith("#")) continue;
            try {
                String norm = Upstreams.normalize(t);
                if (!pool.contains(norm)) {
                    pool.add(norm);
                    added.put(norm);
                }
            } catch (IllegalArgumentException e) {
                rejected.put(t);
            }
        }
        putStrings("proxies", pool);
        saveCfg();
        JSONObject r = new JSONObject();
        try {
            r.put("ok", true).put("added", added).put("rejected", rejected);
        } catch (JSONException ignored) {
            // plain values
        }
        return r;
    }

    synchronized void removeProxy(String url) {
        List<String> pool = strings("proxies");
        pool.remove(url);
        putStrings("proxies", pool);
        saveCfg();
        JSONObject tests = tests();
        tests.remove(url);
        saveTests(tests);
    }

    synchronized void clearProxies() {
        putStrings("proxies", new ArrayList<>());
        saveCfg();
        saveTests(new JSONObject());
    }

    private JSONObject tests() {
        try {
            return new JSONObject(prefs.getString("tests", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private synchronized void saveTests(JSONObject t) {
        prefs.edit().putString("tests", t.toString()).apply();
    }

    private synchronized void recordTest(String url, JSONObject result) {
        JSONObject t = tests();
        try {
            t.put(url, result);
        } catch (JSONException ignored) {
            // plain values
        }
        saveTests(t);
    }

    void clearTests() {
        saveTests(new JSONObject());
    }

    /** Checks one proxy by asking an IP service through it. Safe to call while rotating. */
    JSONObject testProxy(String url) {
        JSONObject out = new JSONObject();
        try {
            Upstreams.Upstream up = Upstreams.parse(url);
            IpLookup.Result r = IpLookup.lookup(up);
            out.put("ok", true).put("proxy", url).put("ip", r.ip).put("country", r.country)
                    .put("countryCode", r.countryCode).put("org", r.org)
                    .put("latency", r.latencyMs).put("testedAt", System.currentTimeMillis());
        } catch (Exception e) {
            try {
                out.put("ok", false).put("proxy", url).put("error", String.valueOf(e.getMessage()))
                        .put("testedAt", System.currentTimeMillis());
            } catch (JSONException ignored) {
                // plain values
            }
        }
        recordTest(url, out);
        return out;
    }

    // ------------------------------------------------------------------ start / stop

    /** Called once the person has granted VPN permission. */
    synchronized void start() {
        if (phase != Phase.IDLE) return;
        phase = Phase.STARTING;
        stage = "tor";
        bootstrap = 0;
        error = null;
        stopRequested = false;
        startQueued = false;
        Intent i = new Intent(app, TorVpnService.class).setAction(TorVpnService.ACTION_START);
        ContextCompat.startForegroundService(app, i);
    }

    void onServiceReady(TorVpnService service, boolean fromSystem) {
        synchronized (this) {
            svc = service;
            if (phase == Phase.IDLE) {
                if (!fromSystem) {
                    // A start that was cancelled before the service came up.
                    service.shutdown();
                    return;
                }
                phase = Phase.STARTING;
                stage = "tor";
                bootstrap = 0;
                error = null;
                stopRequested = false;
            }
            if (phase != Phase.STARTING || startQueued) return;
            startQueued = true;
        }
        sched.execute(this::runStart);
    }

    void stop() {
        stopRequested = true;
        sched.execute(this::teardown);
    }

    void changeIp() {
        sched.execute(() -> {
            if (phase != Phase.RUNNING) return;
            cancelTick();
            try {
                rotateOnce();
            } finally {
                if (phase == Phase.RUNNING) scheduleTick();
            }
        });
    }

    void onRevoked() {
        // The system or the person ended the VPN; there is nothing left to hold on to.
        error = "vpn_revoked";
        stop();
    }

    void onServiceGone(TorVpnService gone) {
        synchronized (this) {
            if (svc == gone) svc = null;
        }
        if (phase == Phase.RUNNING || phase == Phase.STARTING) {
            // The service was killed under us. Clean up the rest rather than leave Tor running.
            error = "service_stopped";
            stop();
        }
    }

    private void runStart() {
        try {
            String mode = mode();
            if ("pool".equals(mode) && strings("proxies").isEmpty()) throw new Fail("pool_empty");
            if (splitEnabled() && "include".equals(splitMode()) && strings("splitApps").isEmpty()) {
                throw new Fail("split_empty");
            }

            relay = new Relay();
            int port = relay.start();
            relayPort = port;
            boolean ks = killswitch();

            if (ks) {
                stage = "tunnel";
                establishTunnel(port);
            }

            if ("tor".equals(mode)) {
                stage = "tor";
                tor = new TorRunner(app, this::onTorLost);
                tor.start();
                waitForTor(180);
                installTor();
            } else {
                stage = "proxy";
                selectWorkingProxy();
            }

            if (!ks) {
                stage = "tunnel";
                establishTunnel(port);
            }

            stage = "exit";
            checkExitAfterStart();

            phase = Phase.RUNNING;
            stage = null;
            scheduleTick();
            refreshNotification();
        } catch (Cancelled c) {
            // stop() is already queued behind this and will clean up
        } catch (Fail f) {
            fail(f.getMessage());
        } catch (Exception e) {
            fail(String.valueOf(e.getMessage()));
        }
    }

    private void establishTunnel(int port) {
        TorVpnService s = svc;
        if (s == null) throw new Fail("vpn_failed");
        boolean ok = s.establish(port, relay.user(), relay.pass(), splitEnabled(), splitMode(), strings("splitApps"));
        if (!ok) throw new Fail("vpn_failed");
    }

    private void applySplit() {
        TorVpnService s = svc;
        Relay r = relay;
        if (s == null || r == null || phase != Phase.RUNNING) return;
        if (splitEnabled() && "include".equals(splitMode()) && strings("splitApps").isEmpty()) return;
        s.establish(relayPort, r.user(), r.pass(), splitEnabled(), splitMode(), strings("splitApps"));
    }

    private void fail(String code) {
        error = code;
        logFailure(code);
        teardown();
    }

    private void teardown() {
        phase = Phase.STOPPING;
        cancelTick();

        Relay r = relay;
        if (r != null) r.setUpstream(null);

        TorVpnService s;
        synchronized (this) {
            s = svc;
        }
        if (s != null) s.shutdown();

        TorRunner t = tor;
        if (t != null) t.stop();
        tor = null;

        if (r != null) r.stop();
        relay = null;

        current = null;
        currentProxy = null;
        stage = null;
        bootstrap = -1;
        startQueued = false;
        torError = null;
        recovering = false;
        poolIndex = -1;
        phase = Phase.IDLE;
    }

    // ------------------------------------------------------------------ Tor

    private void waitForTor(int timeoutSeconds) {
        long end = System.currentTimeMillis() + timeoutSeconds * 1000L;
        while (System.currentTimeMillis() < end) {
            if (stopRequested) throw new Cancelled();
            String te = torError;
            if (te != null) throw new Fail(te);
            TorRunner t = tor;
            if (t == null) throw new Cancelled();
            int b = t.bootstrap();
            if (b >= 0) bootstrap = b;
            if (t.ready()) {
                bootstrap = 100;
                return;
            }
            sleep(500);
        }
        throw new Fail("tor_timeout");
    }

    private void installTor() {
        Relay r = relay;
        TorRunner t = tor;
        r.setUpstream(Upstreams.tor(t.socksPort()));
        int dns = t.dnsPort();
        r.setDns(dns > 0 ? Relay.torDns(dns) : Relay.tcpDns(r));
    }

    private void onTorLost(final String reason) {
        sched.execute(() -> {
            if (phase == Phase.STARTING) {
                torError = reason;
                return;
            }
            if (phase != Phase.RUNNING || recovering) return;

            Relay r = relay;
            if (r != null) r.setUpstream(null); // dead end until Tor is back
            error = "tor_lost";
            logFailure("tor_lost");

            if (!killswitch()) {
                teardown(); // fail open: the person keeps their connection
                return;
            }
            recoverTor();
        });
    }

    /** Killswitch on: the tunnel stays up and refuses traffic while Tor is brought back. */
    private void recoverTor() {
        recovering = true;
        try {
            for (int attempt = 0; attempt < 3 && phase == Phase.RUNNING; attempt++) {
                try {
                    TorRunner old = tor;
                    if (old != null) old.stop();
                    sleep(1500);
                    torError = null;
                    tor = new TorRunner(app, this::onTorLost);
                    tor.start();
                    waitForTor(90);
                    installTor();
                    IpLookup.Result res = IpLookup.lookup(relay.upstream());
                    publish(res, "tor");
                    error = null;
                    return;
                } catch (Cancelled c) {
                    return;
                } catch (Exception e) {
                    // try again
                }
            }
        } finally {
            recovering = false;
        }
    }

    // ------------------------------------------------------------------ rotation

    private void scheduleTick() {
        cancelTick();
        nextRotation = System.currentTimeMillis() + interval() * 1000L;
        tick = sched.schedule(this::onTick, interval(), TimeUnit.SECONDS);
    }

    private void cancelTick() {
        ScheduledFuture<?> t = tick;
        if (t != null) t.cancel(false);
        tick = null;
        nextRotation = 0;
    }

    private void onTick() {
        if (phase != Phase.RUNNING) return;
        try {
            rotateOnce();
        } finally {
            if (phase == Phase.RUNNING) scheduleTick();
        }
    }

    private void rotateOnce() {
        if (relay == null) return;
        if ("tor".equals(mode())) rotateTor();
        else rotatePool();
    }

    private void rotateTor() {
        TorRunner t = tor;
        Relay r = relay;
        if (t == null || r == null || r.upstream() == null) return;

        IpLookup.Result prev = current;
        Exception last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            if (!t.newIdentity()) {
                logFailure("newnym_failed");
                return;
            }
            if (dropOnRotate()) r.closeAll();
            // Tor rate-limits new identities to about one per ten seconds.
            sleep(attempt == 0 ? 1500 : 11_000);
            if (phase != Phase.RUNNING) return;
            try {
                IpLookup.Result res = IpLookup.lookup(r.upstream());
                boolean changed = prev == null || !res.ip.equals(prev.ip);
                if (changed || attempt == 2) {
                    publish(res, "tor");
                    return;
                }
            } catch (Exception e) {
                last = e;
            }
        }
        logFailure(last != null ? String.valueOf(last.getMessage()) : "rotation_failed");
    }

    private void rotatePool() {
        Relay r = relay;
        List<String> pool = strings("proxies");
        if (r == null || pool.isEmpty()) {
            logFailure("pool_empty");
            return;
        }
        int n = pool.size();
        for (int i = 0; i < n; i++) {
            poolIndex = (poolIndex + 1) % n;
            String url = pool.get(poolIndex);
            if (n > 1 && url.equals(currentProxy)) continue;
            if (phase != Phase.RUNNING && phase != Phase.STARTING) return;
            try {
                Upstreams.Upstream up = Upstreams.parse(url);
                IpLookup.Result res = IpLookup.lookup(up);
                r.setUpstream(up);
                r.setDns(Relay.tcpDns(r));
                if (dropOnRotate()) r.closeAll();
                recordOk(url, res);
                publish(res, url);
                return;
            } catch (Exception e) {
                recordFail(url, e);
                logProxyFailed(url, String.valueOf(e.getMessage()));
            }
        }
        logFailure("all_proxies_failed");
    }

    private void selectWorkingProxy() {
        Relay r = relay;
        List<String> pool = strings("proxies");
        for (int i = 0; i < pool.size(); i++) {
            if (stopRequested) throw new Cancelled();
            poolIndex = (poolIndex + 1) % pool.size();
            String url = pool.get(poolIndex);
            try {
                Upstreams.Upstream up = Upstreams.parse(url);
                IpLookup.Result res = IpLookup.lookup(up);
                r.setUpstream(up);
                r.setDns(Relay.tcpDns(r));
                recordOk(url, res);
                current = res;
                currentProxy = url;
                return;
            } catch (Exception e) {
                recordFail(url, e);
                logProxyFailed(url, String.valueOf(e.getMessage()));
            }
        }
        throw new Fail("all_proxies_failed");
    }

    private void checkExitAfterStart() {
        Relay r = relay;
        if (r == null || r.upstream() == null) throw new Fail("no_exit");
        if ("pool".equals(mode()) && current != null) {
            publish(current, currentProxy); // the proxy was already checked while picking it
            return;
        }
        try {
            IpLookup.Result res = IpLookup.lookup(r.upstream());
            publish(res, "tor".equals(mode()) ? "tor" : currentProxy);
        } catch (IOException e) {
            // Tor or the proxy is up but the echo services are not answering. The tunnel is still
            // protecting traffic, so carry on and let the next rotation report it.
            logFailure(String.valueOf(e.getMessage()));
        }
    }

    private void recordOk(String url, IpLookup.Result r) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", true).put("ip", r.ip).put("country", r.country).put("countryCode", r.countryCode)
                    .put("org", r.org).put("latency", r.latencyMs).put("testedAt", System.currentTimeMillis());
        } catch (JSONException ignored) {
            // plain values
        }
        recordTest(url, o);
    }

    private void recordFail(String url, Exception e) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", false).put("error", String.valueOf(e.getMessage())).put("testedAt", System.currentTimeMillis());
        } catch (JSONException ignored) {
            // plain values
        }
        recordTest(url, o);
    }

    // ------------------------------------------------------------------ history

    private static String now() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    private void publish(IpLookup.Result res, String proxy) {
        current = res;
        currentProxy = proxy;
        lastRotation = System.currentTimeMillis();
        rotations++;
        error = null;
        JSONObject e = new JSONObject();
        try {
            e.put("time", now()).put("event", "rotation").put("ip", res.ip).put("country", res.country)
                    .put("countryCode", res.countryCode).put("proxy", proxy).put("org", res.org)
                    .put("rotation", rotations).put("city", res.city);
            if (res.lat != null && res.lon != null) e.put("lat", res.lat).put("lon", res.lon);
        } catch (JSONException ignored) {
            // plain values
        }
        history.append(e);
        historyRev++;
        refreshNotification();
    }

    private void logFailure(String message) {
        JSONObject e = new JSONObject();
        try {
            e.put("time", now()).put("event", "rotation_failed").put("error", message);
        } catch (JSONException ignored) {
            // plain values
        }
        history.append(e);
        historyRev++;
    }

    private void logProxyFailed(String url, String message) {
        JSONObject e = new JSONObject();
        try {
            e.put("time", now()).put("event", "proxy_failed").put("proxy", url).put("error", message);
        } catch (JSONException ignored) {
            // plain values
        }
        history.append(e);
        historyRev++;
    }

    JSONArray history(int limit) {
        return history.list(limit);
    }

    void clearHistory() {
        history.clear();
        historyRev++;
    }

    // ------------------------------------------------------------------ state for the UI

    String notificationText() {
        IpLookup.Result r = current;
        if (phase == Phase.RUNNING && r != null) {
            return (r.countryCode != null ? r.countryCode + " · " : "") + r.ip;
        }
        if (phase == Phase.STARTING) {
            return bootstrap >= 0 && "tor".equals(stage) ? "Connecting · " + bootstrap + "%" : "Connecting…";
        }
        return "Protected";
    }

    private void refreshNotification() {
        TorVpnService s = svc;
        if (s != null) s.updateNotification(notificationText());
    }

    JSONObject state() {
        JSONObject o = new JSONObject();
        try {
            Phase p = phase;
            o.put("version", VERSION);
            o.put("phase", p.name().toLowerCase(Locale.ROOT));
            o.put("running", p == Phase.RUNNING);
            o.put("starting", p == Phase.STARTING);
            o.put("stage", stage);
            o.put("bootstrap", bootstrap);
            o.put("error", error);

            o.put("mode", mode());
            o.put("interval", interval());
            o.put("killswitch", killswitch());
            o.put("dropOnRotate", dropOnRotate());

            IpLookup.Result r = current;
            o.put("ip", r == null ? JSONObject.NULL : r.ip);
            o.put("country", r == null || r.country == null ? JSONObject.NULL : r.country);
            o.put("countryCode", r == null || r.countryCode == null ? JSONObject.NULL : r.countryCode);
            o.put("city", r == null || r.city == null ? JSONObject.NULL : r.city);
            o.put("org", r == null || r.org == null ? JSONObject.NULL : r.org);
            o.put("lat", r == null || r.lat == null ? JSONObject.NULL : r.lat);
            o.put("lon", r == null || r.lon == null ? JSONObject.NULL : r.lon);
            o.put("currentProxy", currentProxy == null ? JSONObject.NULL : currentProxy);
            o.put("lastRotation", lastRotation == 0 ? JSONObject.NULL : lastRotation);
            o.put("nextRotation", nextRotation == 0 ? JSONObject.NULL : nextRotation);
            o.put("rotations", rotations);
            o.put("historyRev", historyRev);

            o.put("proxies", new JSONArray(strings("proxies")));
            o.put("proxyTests", tests());

            JSONObject split = new JSONObject();
            split.put("enabled", splitEnabled()).put("mode", splitMode()).put("apps", new JSONArray(strings("splitApps")));
            o.put("split", split);

            TorVpnService s = svc;
            JSONObject traffic = new JSONObject();
            long[] st = s != null && p == Phase.RUNNING ? s.stats() : new long[] {0, 0};
            traffic.put("up", st[0]).put("down", st[1]);
            o.put("traffic", traffic);

            JSONObject guards = new JSONObject();
            if (s != null) {
                boolean[] g = s.systemGuards();
                guards.put("alwaysOn", g[0]).put("lockdown", g[1]);
            } else {
                guards.put("alwaysOn", JSONObject.NULL).put("lockdown", JSONObject.NULL);
            }
            o.put("system", guards);
        } catch (JSONException ignored) {
            // plain values
        }
        return o;
    }

    // ------------------------------------------------------------------ util

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
