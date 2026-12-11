package com.iprotate.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.util.List;

import hev.htproxy.TProxyService;

/**
 * The Android VPN. It owns the tunnel interface and hands its packets to hev-socks5-tunnel, which
 * talks SOCKS5 to the local {@link Relay}. All of the logic about what to route lives in
 * {@link Engine}; this class only builds the interface and keeps the notification.
 */
public class TorVpnService extends VpnService {
    static final String ACTION_START = "com.iprotate.mobile.START";
    static final String ACTION_STOP = "com.iprotate.mobile.STOP";
    static final String ACTION_NEW_IP = "com.iprotate.mobile.NEW_IP";

    private static final String CHANNEL = "iprotate_vpn";
    private static final int NOTIFICATION_ID = 42;

    private static final String TUN_ADDRESS = "198.18.0.1";
    private static final String TUN_ADDRESS_V6 = "fc00::1";
    /** Handed to apps as their DNS server; the relay answers these queries, whatever the address. */
    private static final String DNS_ADDRESS = "1.1.1.1";

    static volatile TorVpnService instance;

    private final Object tunLock = new Object();
    private ParcelFileDescriptor tun;
    private boolean hevRunning;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        Engine.I.init(getApplicationContext());

        if (ACTION_STOP.equals(action)) {
            Engine.I.stop();
            return START_NOT_STICKY;
        }

        startInForeground(Engine.I.notificationText());

        if (ACTION_NEW_IP.equals(action)) {
            Engine.I.changeIp();
            return START_STICKY;
        }

        // A plain start from the app, or the system restarting us (always-on VPN, or after a crash).
        Engine.I.onServiceReady(this, !ACTION_START.equals(action));
        return START_STICKY;
    }

    @Override
    public void onRevoke() {
        // The user turned this VPN off, or another VPN app took over.
        Engine.I.onRevoked();
        super.onRevoke();
    }

    @Override
    public void onDestroy() {
        instance = null;
        Engine.I.onServiceGone(this);
        closeTunnel();
        super.onDestroy();
    }

    // ------------------------------------------------------------------ called by Engine

    /**
     * Builds (or rebuilds) the tunnel and points hev-socks5-tunnel at the relay. When called while a
     * tunnel exists the new one is created first, so traffic is never released onto the open network
     * during a change.
     */
    boolean establish(int relayPort, String relayUser, String relayPass, boolean splitEnabled,
                      String splitMode, List<String> apps) {
        synchronized (tunLock) {
            Builder b = new Builder()
                    .setSession("iprotate")
                    .setMtu(1500)
                    .addAddress(TUN_ADDRESS, 32)
                    .addRoute("0.0.0.0", 0)
                    .addDnsServer(DNS_ADDRESS)
                    .setConfigureIntent(openAppIntent());
            try {
                // Claim IPv6 too, so it cannot bypass the tunnel.
                b.addAddress(TUN_ADDRESS_V6, 128).addRoute("::", 0);
            } catch (RuntimeException ignored) {
                // the tunnel still works over IPv4
            }
            if (Build.VERSION.SDK_INT >= 29) b.setMetered(false);

            String self = getPackageName();
            try {
                if (splitEnabled && "include".equals(splitMode)) {
                    // Only the chosen apps go through the tunnel. This app is deliberately not among
                    // them: its own sockets (Tor, the proxy checks) must reach the network directly.
                    for (String pkg : apps) {
                        if (!pkg.equals(self)) addAllowed(b, pkg);
                    }
                } else {
                    b.addDisallowedApplication(self);
                    if (splitEnabled) {
                        for (String pkg : apps) {
                            if (!pkg.equals(self)) addDisallowed(b, pkg);
                        }
                    }
                }
            } catch (PackageManager.NameNotFoundException e) {
                return false;
            }

            ParcelFileDescriptor fresh = b.establish();
            if (fresh == null) return false;

            stopHev();
            ParcelFileDescriptor old = tun;
            tun = fresh;
            if (old != null) {
                try {
                    old.close();
                } catch (IOException ignored) {
                    // already closed
                }
            }

            try {
                writeHevConfig(relayPort, relayUser, relayPass);
            } catch (IOException e) {
                return false;
            }
            startHev(fresh.getFd());
            return true;
        }
    }

    /** Stops the tunnel and this service. */
    void shutdown() {
        closeTunnel();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    /** Bytes sent and received through the tunnel: {up, down}. */
    long[] stats() {
        synchronized (tunLock) {
            if (!hevRunning) return new long[] {0, 0};
            try {
                long[] s = TProxyService.TProxyGetStats();
                return new long[] {s[1], s[3]};
            } catch (Throwable t) {
                return new long[] {0, 0};
            }
        }
    }

    /** {alwaysOn, lockdown}; the system settings that make a VPN failure fail closed. */
    boolean[] systemGuards() {
        if (Build.VERSION.SDK_INT < 29) return new boolean[] {false, false};
        try {
            return new boolean[] {isAlwaysOn(), isLockdownEnabled()};
        } catch (RuntimeException e) {
            return new boolean[] {false, false};
        }
    }

    void updateNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification(text));
    }

    // ------------------------------------------------------------------ internals

    private void addAllowed(Builder b, String pkg) throws PackageManager.NameNotFoundException {
        try {
            b.addAllowedApplication(pkg);
        } catch (PackageManager.NameNotFoundException e) {
            // an app that was uninstalled since it was chosen; skip it
        }
    }

    private void addDisallowed(Builder b, String pkg) throws PackageManager.NameNotFoundException {
        try {
            b.addDisallowedApplication(pkg);
        } catch (PackageManager.NameNotFoundException e) {
            // an app that was uninstalled since it was chosen; skip it
        }
    }

    private void writeHevConfig(int port, String user, String pass) throws IOException {
        String yaml = "tunnel:\n"
                + "  mtu: 1500\n"
                + "  ipv4: " + TUN_ADDRESS + "\n"
                + "  ipv6: '" + TUN_ADDRESS_V6 + "'\n"
                + "socks5:\n"
                + "  port: " + port + "\n"
                + "  address: 127.0.0.1\n"
                + "  udp: 'udp'\n"
                + "  username: '" + user + "'\n"
                + "  password: '" + pass + "'\n"
                + "misc:\n"
                + "  task-stack-size: 81920\n"
                + "  tcp-buffer-size: 65536\n"
                + "  connect-timeout: 10000\n"
                + "  read-write-timeout: 300000\n"
                + "  log-file: stderr\n"
                + "  log-level: warn\n";
        try (FileWriter w = new FileWriter(new File(getFilesDir(), "hev.yml"), false)) {
            w.write(yaml);
        }
    }

    private void startHev(final int fd) {
        final String path = new File(getFilesDir(), "hev.yml").getAbsolutePath();
        // Returns immediately in current versions; a thread keeps it safe if that ever changes.
        Thread t = new Thread(() -> TProxyService.TProxyStartService(path, fd), "hev-start");
        t.setDaemon(true);
        t.start();
        hevRunning = true;
    }

    private void stopHev() {
        if (!hevRunning) return;
        try {
            TProxyService.TProxyStopService();
        } catch (Throwable ignored) {
            // nothing left to stop
        }
        hevRunning = false;
    }

    private void closeTunnel() {
        synchronized (tunLock) {
            stopHev();
            if (tun != null) {
                try {
                    tun.close();
                } catch (IOException ignored) {
                    // already closed
                }
                tun = null;
            }
        }
    }

    private PendingIntent openAppIntent() {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private PendingIntent serviceIntent(String action, int code) {
        Intent i = new Intent(this, TorVpnService.class).setAction(action);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification buildNotification(String text) {
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_iprotate)
                .setContentTitle("iprotate")
                .setContentText(text)
                .setContentIntent(openAppIntent())
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .addAction(0, getString(R.string.notif_new_ip), serviceIntent(ACTION_NEW_IP, 1))
                .addAction(0, getString(R.string.notif_stop), serviceIntent(ACTION_STOP, 2))
                .build();
    }

    private void startInForeground(String text) {
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED : 0;
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(text), type);
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, getString(R.string.notif_channel),
                NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.createNotificationChannel(ch);
    }
}
