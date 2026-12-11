package com.iprotate.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.VpnService;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** The bridge between the React UI and {@link Engine}. Every method answers {ok: boolean, ...}. */
@CapacitorPlugin(name = "IpRotate")
public class IpRotatePlugin extends Plugin {

    @Override
    public void load() {
        Engine.I.init(getContext());
    }

    // ------------------------------------------------------------------ state

    @PluginMethod
    public void getState(PluginCall call) {
        resolve(call, Engine.I.state());
    }

    @PluginMethod
    public void getHistory(PluginCall call) {
        int limit = Math.max(1, Math.min(500, call.getInt("limit", 200)));
        JSONObject o = new JSONObject();
        try {
            o.put("ok", true).put("entries", Engine.I.history(limit));
        } catch (JSONException ignored) {
            // plain values
        }
        resolve(call, o);
    }

    // ------------------------------------------------------------------ start / stop

    @PluginMethod
    public void start(PluginCall call) {
        Intent prepare = VpnService.prepare(getContext());
        if (prepare != null) {
            startActivityForResult(call, prepare, "onVpnPermission");
            return;
        }
        begin(call);
    }

    @ActivityCallback
    private void onVpnPermission(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) {
            begin(call);
        } else {
            resolve(call, fail("vpn_denied"));
        }
    }

    private void begin(PluginCall call) {
        askForNotifications();
        Engine.I.start();
        resolve(call, ok());
    }

    /** Without this the foreground notification is hidden on Android 13+, but the VPN still runs. */
    private void askForNotifications() {
        if (Build.VERSION.SDK_INT < 33) return;
        Activity a = getActivity();
        if (a == null) return;
        if (ContextCompat.checkSelfPermission(a, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(a, new String[] {Manifest.permission.POST_NOTIFICATIONS}, 4217);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Engine.I.stop();
        resolve(call, ok());
    }

    @PluginMethod
    public void changeIp(PluginCall call) {
        Engine.I.changeIp();
        resolve(call, ok());
    }

    // ------------------------------------------------------------------ settings

    @PluginMethod
    public void saveSettings(PluginCall call) {
        Engine.I.saveSettings(call.getData());
        resolve(call, ok());
    }

    @PluginMethod
    public void setKillswitch(PluginCall call) {
        Engine.I.setKillswitch(call.getBoolean("enabled", true));
        resolve(call, ok());
    }

    @PluginMethod
    public void setSplit(PluginCall call) {
        Engine.I.setSplit(call.getData());
        resolve(call, ok());
    }

    @PluginMethod
    public void openVpnSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_VPN_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            resolve(call, ok());
        } catch (RuntimeException e) {
            resolve(call, fail("settings_unavailable"));
        }
    }

    @PluginMethod
    public void clearHistory(PluginCall call) {
        Engine.I.clearHistory();
        resolve(call, ok());
    }

    // ------------------------------------------------------------------ proxy pool

    @PluginMethod
    public void addProxies(PluginCall call) {
        resolve(call, Engine.I.addProxies(call.getString("text", "")));
    }

    @PluginMethod
    public void removeProxy(PluginCall call) {
        Engine.I.removeProxy(call.getString("url", ""));
        resolve(call, ok());
    }

    @PluginMethod
    public void clearProxies(PluginCall call) {
        Engine.I.clearProxies();
        resolve(call, ok());
    }

    @PluginMethod
    public void clearProxyCache(PluginCall call) {
        Engine.I.clearTests();
        resolve(call, ok());
    }

    @PluginMethod
    public void testProxy(final PluginCall call) {
        final String url = call.getString("url", "");
        Engine.I.io().execute(() -> resolve(call, Engine.I.testProxy(url)));
    }

    @PluginMethod
    public void testAllProxies(final PluginCall call) {
        Engine.I.io().execute(() -> {
            JSONObject s = Engine.I.state();
            JSONArray pool = s.optJSONArray("proxies");
            int tested = 0;
            int working = 0;
            if (pool != null) {
                for (int i = 0; i < pool.length(); i++) {
                    JSONObject r = Engine.I.testProxy(pool.optString(i));
                    tested++;
                    if (r.optBoolean("ok")) working++;
                }
            }
            JSONObject o = ok();
            try {
                o.put("testedCount", tested).put("workingCount", working);
            } catch (JSONException ignored) {
                // plain values
            }
            resolve(call, o);
        });
    }

    // ------------------------------------------------------------------ apps for split tunneling

    @PluginMethod
    public void listApps(final PluginCall call) {
        Engine.I.io().execute(() -> {
            try {
                PackageManager pm = getContext().getPackageManager();
                Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> found = pm.queryIntentActivities(launcher, 0);
                final String self = getContext().getPackageName();

                List<JSONObject> apps = new ArrayList<>();
                java.util.HashSet<String> seen = new java.util.HashSet<>();
                for (ResolveInfo ri : found) {
                    ApplicationInfo ai = ri.activityInfo.applicationInfo;
                    if (ai.packageName.equals(self) || !seen.add(ai.packageName)) continue;
                    JSONObject a = new JSONObject();
                    a.put("pkg", ai.packageName);
                    a.put("name", String.valueOf(pm.getApplicationLabel(ai)));
                    a.put("system", (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0);
                    a.put("icon", icon(pm.getApplicationIcon(ai)));
                    apps.add(a);
                }
                Collections.sort(apps, (x, y) -> x.optString("name").toLowerCase(Locale.ROOT)
                        .compareTo(y.optString("name").toLowerCase(Locale.ROOT)));

                JSONObject o = ok();
                o.put("apps", new JSONArray(apps));
                resolve(call, o);
            } catch (Exception e) {
                resolve(call, fail(String.valueOf(e.getMessage())));
            }
        });
    }

    private static String icon(Drawable d) {
        final int size = 72;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        d.setBounds(0, 0, size, size);
        d.draw(canvas);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.PNG, 90, out);
        bmp.recycle();
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    // ------------------------------------------------------------------ helpers

    private static JSONObject ok() {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", true);
        } catch (JSONException ignored) {
            // plain value
        }
        return o;
    }

    private static JSONObject fail(String error) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", false).put("error", error);
        } catch (JSONException ignored) {
            // plain values
        }
        return o;
    }

    private static void resolve(PluginCall call, JSONObject o) {
        try {
            call.resolve(new JSObject(o.toString()));
        } catch (JSONException e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }
}
