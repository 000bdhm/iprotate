# iprotate for Android

The phone version of iprotate: one tap turns on a whole-phone VPN that sends every app's traffic
through Tor (or through your own proxy pool) and swaps the exit IP on a timer.

It sits next to the desktop app (`desktop/`) and shares its ideas (Tor, a proxy pool, a killswitch,
split tunneling, the world map and activity log) but it is its own app with its own interface.

## How it works

```
 apps ──► Android VPN (TUN) ──► hev-socks5-tunnel ──► local relay ──┬─► Tor (built into the app)
                                                                    └─► a proxy from your pool
```

| Piece | What it does |
| --- | --- |
| `TorVpnService` | The Android `VpnService`. Builds the tunnel, applies split tunneling, keeps the notification. |
| [hev-socks5-tunnel](https://github.com/heiher/hev-socks5-tunnel) | Turns the tunnel's raw packets into SOCKS5 streams. Vendored in `android/app/src/main/jni/`, built by the NDK. |
| `Relay` | A SOCKS5 server on `127.0.0.1` (random port, random password). Rotating is one pointer swap, so the VPN never restarts. Answers DNS through Tor, and drops every other kind of UDP so nothing leaves unproxied. |
| `TorRunner` | Runs Tor inside the app using [tor-android](https://github.com/guardianproject/tor-android) (the Guardian Project build Orbot uses). Asks for a new circuit with `NEWNYM`. |
| `Upstreams` | Connects through SOCKS5, SOCKS4a or HTTP(S) proxies. Host names go to the proxy unresolved, so DNS never happens on the phone. |
| `Engine` | The state machine: start, rotate, recover, stop. Everything runs on one worker thread. |
| `IpRotatePlugin` | The Capacitor bridge to the React interface in `src/`. |

The interface is React + Vite, packaged with Capacitor. The world map reuses the desktop app's land
mask (`src/lib/landmask.ts`).

## Features

- **Whole-phone VPN with built-in Tor**, nothing else to install.
- **Rotation** every 30 s to 1 h, or on demand. Optionally cut open connections on each rotation so apps reconnect over the new IP at once.
- **Two routes**: Tor, or your own proxy pool (`socks5h`, `socks5`, `socks4`/`4a`, `http`, `https`, with `user:pass@`).
- **Proxy pool**: paste many at once, test one or all, see country and latency.
- **Per-app split tunneling**: either "only these apps use iprotate" or "everything except these".
  Changes apply live; the tunnel is rebuilt without releasing traffic.
- **Killswitch** (see below).
- **Exit map and activity log**, English and Turkish.

## Killswitch

| | Killswitch on (default) | Killswitch off |
| --- | --- | --- |
| Starting | The tunnel comes up **before** Tor, so there is no window where traffic can leave directly. | The tunnel comes up once a working exit exists. Your normal connection works while Tor starts. |
| Tor or the proxy fails | The tunnel stays up and refuses traffic while Tor is restarted. | The tunnel is dropped so you keep your internet (traffic is then direct). |

Neither setting can survive Android killing the app outright. For that, use Android's own
**Always-on VPN** + **Block connections without VPN** for iprotate (Settings → Network → VPN). The
app shows whether they are on and opens that screen for you.

## Build

You need Node 22+, JDK 25 and the Android SDK (Android Studio installs the last two). The first
build downloads the Android 17 (API 37) platform, the NDK and the build tools through Gradle.

```bash
cd mobile
npm ci
npm run android:debug        # builds the interface, syncs it, runs Gradle
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

On Windows the npm script uses the POSIX wrapper, so run the last step by hand:

```bat
cd mobile
npm ci
npm run sync
cd android
gradlew.bat assembleDebug
```

Or open `mobile/android` in Android Studio (`npm run android:open`) after `npm run sync`.

**GitHub Actions**: `.github/workflows/android.yml` builds a debug APK on every push to a `v*` tag, on
manual run, and on pull requests that touch `mobile/`. Add the secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`
to also get a signed release APK.

### iPhone (xtool)

The iPhone app is a Swift package in `ios/` that xtool builds without Xcode. It hosts the same React
bundle in a `WKWebView` and answers the bridge from Swift (`Sources/IpRotate/Engine.swift`).

> **iOS limit:** a phone-wide VPN needs Apple's Network Extension entitlement, which needs a paid
> Apple Developer Program membership. On iPhone the app manages and tests the proxy pool, and the
> connect button explains that the tunnel is unavailable. Tor and the killswitch do not run there.

You need xtool set up first: WSL (on Windows), Swift 6.4, `usbmuxd`, and the iOS SDK that xtool
builds from an Xcode `.xip`. This project uses **Xcode 27.1** with xtool 1.24.0. Follow
[Installation (Linux/Windows)](https://xtool.sh/documentation/xtool/installation-linux).

In the WSL shell, once the first build is done, the commands are:

```bash
xtool sdk status                                   # must say: Darwin SDK is installed
cd /mnt/d/<path>/mobile && npm run ios:sync        # Windows: builds the interface into ios/Sources/IpRotate/web
cd ios && xtool dev build --ipa                    # unsigned: xtool/IpRotate.ipa
xtool dev                                          # with an Apple ID and a USB iPhone: installs it
```

`xtool dev build` also needs `zip` (`sudo apt install zip`). Run `npm run ios:sync` on Windows
before the WSL build, or `npm run build` inside WSL if Node is installed there.

#### Install on the phone from WSL (Windows)

`xtool dev` and `xtool install --usb` hang at `[Connecting]` when WSL gets the phone through
usbipd. Send the phone traffic through the Windows Apple service instead:

1. Install the **Apple Devices** app from the Microsoft Store and open it. The phone shows there.
2. Check that the service listens on the WSL bridge: `Get-NetTCPConnection -LocalPort 27015`.
3. In WSL, point `usbmuxd` at it and install:

```bash
export USBMUXD_SOCKET_ADDRESS=<WSL host IP>:27015   # ip route | grep default → the gateway
ideviceinfo -k ProductVersion                        # the phone answers
cd mobile/ios && xtool dev build --sign --ipa         # signed: xtool/IpRotate.ipa
xtool install --udid <UDID> xtool/IpRotate.ipa
```

The signed bundle ID gets the team prefix twice (`XTL-<TEAM>.XTL-<TEAM>.com.iprotate.mobile`).
Use that ID to list or launch the app:

```bash
ideviceinstaller list --all | grep -i iprotate
```

Close the USB connection in `usbipd-win` (`usbipd detach --busid <BUSID>`) before you open the
Apple Devices app: only one of them can hold the phone.

Do not build a signed `.ipa` and then install it: `xtool install` signs it again. Build with
`xtool dev build --ipa` and let `xtool install` do the one signing step.

```bash
cd mobile
npm ci
npm run ios:sync     # builds the interface into ios/Sources/IpRotate/web
cd ios
xtool dev build --ipa   # unsigned build, no Apple ID needed
```

`npm run ios:build` does the sync and writes an unsigned `xtool/IpRotate.ipa` with
`xtool dev build --ipa`. The app icon is `ios/Resources/AppIcon.png`; the bundle ID is in
`ios/xtool.yml` and xtool prefixes it for free accounts.

### Preview the interface without a phone

```bash
cd mobile && npm run dev
```

In a desktop browser the app uses a mock of the native layer (`src/lib/mock.ts`), so you can work on
the screens without building anything. Use your browser's phone-size view.

## Requirements and limits

- Android 7.0 (API 24) or newer. Tor is the heavy part; the first connection can take up to a minute.
- UDP other than DNS is not carried, so voice and video calls that need UDP will not work, and QUIC
  falls back to TCP. This is deliberate: it is what keeps everything else from leaking.
- Other apps on the phone can reach Tor's own SOCKS port on `127.0.0.1:9050`; that comes with
  tor-android. The relay the tunnel uses is password protected.
- Using an iprotate-routed connection does not make you anonymous by itself. Logging in to your own
  accounts still identifies you.

## Check these on the first build

This project compiles and produces a debug APK, but it has **not** been run on
a device yet. These are the spots most likely to need a small fix, in order of risk:

1. **Native build of hev-socks5-tunnel** (`android/app/src/main/jni`). It is pinned to tag 2.9.3 and built with
   `ndk-build`. If Gradle reports a missing module, check `Application.mk` first.
2. **Tor startup** (`TorRunner`). It relies on `tor-android` 0.4.9.18.1 writing `DNSPort auto` from a torrc and
   exposing `net/listeners/dns` through its control connection. If the DNS port stays `0` the relay falls back
   to DNS over TCP through Tor, which still works but is slower.
3. **DNS through the tunnel.** Open a site in a browser while connected. If pages do not load but an IP address
   does, look at `Relay.udpLoop` and the `udp: 'udp'` line in `TorVpnService.writeHevConfig`.
4. **Foreground service type.** On Android 14+ the VPN service uses `systemExempted`, which Android allows for VPN apps.

Run `adb logcat | grep -iE "iprotate|TorService|hev"` while testing.

## Credits

Tor is by The Tor Project; tor-android by the Guardian Project (BSD-3-Clause); hev-socks5-tunnel by
heiher (MIT, license in `jni/hev-socks5-tunnel/License`); Capacitor by Ionic (MIT).
