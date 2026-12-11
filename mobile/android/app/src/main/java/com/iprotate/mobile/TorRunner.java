package com.iprotate.mobile;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.ServiceConnection;
import android.os.IBinder;

import androidx.core.content.ContextCompat;

import net.freehaven.tor.control.TorControlConnection;

import org.torproject.jni.TorService;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runs the Tor that ships inside this app (Guardian Project's tor-android) and exposes the few
 * things the rest of the app needs: when it is usable, its SOCKS and DNS ports, bootstrap
 * progress and a way to ask for a new circuit.
 */
final class TorRunner {
    interface Listener {
        void onLost(String reason);
    }

    private static final Pattern PORT = Pattern.compile(":(\\d+)");
    private static final Pattern PROGRESS = Pattern.compile("PROGRESS=(\\d+)");

    private final Context ctx;
    private final Listener listener;

    private volatile TorService service;
    private volatile String status = TorService.STATUS_OFF;
    private volatile String error;
    private volatile boolean wanted;
    private volatile boolean sawLive; // ignores stale OFF broadcasts from a previous run
    private boolean bound;
    private boolean registered;
    private volatile int dnsPort = -1;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (TorService.ACTION_ERROR.equals(intent.getAction())) {
                error = intent.getStringExtra(Intent.EXTRA_TEXT);
                return;
            }
            String s = intent.getStringExtra(TorService.EXTRA_STATUS);
            if (s == null) return;
            if (TorService.STATUS_STARTING.equals(s) || TorService.STATUS_ON.equals(s)) sawLive = true;
            status = s;
            if (wanted && sawLive && (TorService.STATUS_OFF.equals(s) || TorService.STATUS_STOPPING.equals(s))) {
                listener.onLost(error != null ? error : "Tor stopped");
            }
        }
    };

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((TorService.LocalBinder) binder).getService();
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            service = null;
            if (wanted) listener.onLost("Tor service disconnected");
        }
    };

    TorRunner(Context ctx, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
    }

    void start() throws IOException {
        error = null;
        status = TorService.STATUS_STARTING;
        dnsPort = -1;
        sawLive = false;
        wanted = true;
        writeTorrc();

        IntentFilter filter = new IntentFilter();
        filter.addAction(TorService.ACTION_STATUS);
        filter.addAction(TorService.ACTION_ERROR);
        ContextCompat.registerReceiver(ctx, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        registered = true;

        if (!ctx.bindService(new Intent(ctx, TorService.class), connection, Context.BIND_AUTO_CREATE)) {
            throw new IOException("Could not start the Tor service");
        }
        bound = true;
    }

    void stop() {
        wanted = false;
        try {
            if (registered) ctx.unregisterReceiver(receiver);
        } catch (RuntimeException ignored) {
            // already gone
        }
        registered = false;
        try {
            if (bound) ctx.unbindService(connection);
        } catch (RuntimeException ignored) {
            // already gone
        }
        bound = false;
        try {
            ctx.stopService(new Intent(ctx, TorService.class));
        } catch (RuntimeException ignored) {
            // already gone
        }
        service = null;
        status = TorService.STATUS_OFF;
    }

    /** Tor has built its first circuit and its ports are known. */
    boolean ready() {
        return TorService.STATUS_ON.equals(status) && socksPort() > 0 && service != null;
    }

    String error() {
        return error;
    }

    int socksPort() {
        TorService s = service;
        return s == null ? -1 : s.getSocksPort();
    }

    /** The port of Tor's resolver, or 0 when it is not available. */
    int dnsPort() {
        if (dnsPort >= 0) return dnsPort;
        TorService s = service;
        if (s == null) return 0;
        String v = s.getInfo("net/listeners/dns");
        if (v == null) return 0;
        Matcher m = PORT.matcher(v);
        int port = 0;
        while (m.find()) port = Integer.parseInt(m.group(1));
        if (port > 0) dnsPort = port;
        return port;
    }

    /** 0-100, or -1 when unknown. */
    int bootstrap() {
        TorService s = service;
        if (s == null) return -1;
        String v = s.getInfo("status/bootstrap-phase");
        if (v == null) return -1;
        Matcher m = PROGRESS.matcher(v);
        return m.find() ? Integer.parseInt(m.group(1)) : -1;
    }

    /** Asks Tor for fresh circuits. Streams opened afterwards leave through a different exit. */
    boolean newIdentity() {
        TorService s = service;
        if (s == null) return false;
        TorControlConnection c = s.getTorControlConnection();
        if (c == null) return false;
        try {
            c.signal("NEWNYM");
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private void writeTorrc() throws IOException {
        File f = TorService.getTorrc(ctx);
        try (FileWriter w = new FileWriter(f, false)) {
            w.write("ClientOnly 1\n");
            w.write("AvoidDiskWrites 1\n");
            // Resolver used for the phone's DNS, so names are looked up through Tor.
            w.write("DNSPort auto\n");
        }
    }
}
