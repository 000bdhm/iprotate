# iprotate

> Rotate your outbound IP through Tor or your own proxy pool, straight from your terminal.

[![CI](https://github.com/000bdhm/iprotate/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/000bdhm/iprotate/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/000bdhm/iprotate)](https://github.com/000bdhm/iprotate/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-0078D6)

`iprotate` keeps a pool of proxies, hands them out in round-robin order on an interval,
verifies that traffic really exits through them, and reports the address and country each
one resolves to. It can start and manage a bundled Tor process, apply the proxy
system-wide, and always restore a direct connection when it exits.

---

## Table of contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Desktop app](#desktop-app)
- [Commands](#commands)
- [Configuration](#configuration)
- [Recipes](#recipes)
- [How it works](#how-it-works)
- [Project layout](#project-layout)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Security and privacy](#security-and-privacy)
- [License](#license)

## Features

- **Tor out of the box** — starts the bundled `tor.exe`, waits for bootstrap, then
  rotates through `socks5h://127.0.0.1:9050` so DNS stays inside the circuit.
- **Bring your own pool** — add SOCKS4/5 or HTTP(S) proxies one at a time or load a
  file, with credentials supported.
- **Round-robin with failure handling** — dead proxies are skipped until the pool is
  exhausted, then everything gets another chance.
- **Exit verification** — every rotation reports the address actually seen by the
  network, its country and organisation.
- **Leak check** — compares the proxied address against a direct request and warns when
  the proxy is not carrying your traffic.
- **Non-overlapping scheduling** — a slow or retrying rotation never queues a second one.
- **System-wide mode** — optional WinHTTP + Internet Settings proxy for the whole
  machine, removed automatically on exit, on `Ctrl+C`, and at logoff.
- **Scriptable** — JSON Lines log, quiet failures with non-zero exit codes, no prompts
  in non-interactive shells.

## Requirements

| Requirement | Details |
| --- | --- |
| OS | Windows 10 or newer, or a Linux desktop. |
| Runtime | Node.js 18 or newer. |
| Tor | Bundled by the Windows installer, an existing `tor.exe`, or the system `tor` on Linux. |
| Optional | `curl` for the leak check; `gsettings` (GNOME) for system-wide routing on Linux. |

## Installation

### One-shot Windows setup

```bat
scripts\setup.bat
```

Checks for Node.js (installing it when missing), installs dependencies, and puts
`tor.exe` in `.tor-bin\`. A transcript is written to `setup.log`. If PowerShell is
preferred, `scripts\setup.ps1` is equivalent.

### Linux

Install Node.js 18 or newer and Tor:

```bash
sudo apt install tor        # or your distribution's package
```

Then clone, install and link the CLI:

```bash
git clone https://github.com/000bdhm/iprotate.git
cd iprotate
npm ci --omit=dev
npm link
```

`iprotate start` uses the system `tor` when `.tor-bin/tor` is absent. `iprotate proxy-on`
changes the GNOME proxy settings; other desktops need `http_proxy`, `https_proxy` and
`all_proxy` set by hand. The desktop app builds on Linux with `npm --prefix desktop run
dist:linux`.

### Manual install

```bash
git clone https://github.com/000bdhm/iprotate.git
cd iprotate
npm ci --omit=dev
```

Then make the CLI available as `iprotate`, either through a global link or by invoking
`node bin\iprotate.js` directly:

```bash
npm link
```

## Quick start

```bash
iprotate start
```

That starts Tor if it is not already running and rotates the outbound IP every two
minutes.

```bash
iprotate status
```

```
  ┌────────────────────────────────────────────┐
  │ IP rotation status                         │
  ├────────────────────────────────────────────┤
  │ State          running (pid 12884)         │
  │ Address        185.220.101.4  DE           │
  │ Country        Germany                     │
  │ Proxy          socks5h://127.0.0.1:9050    │
  │ Last rotation  30/11/2026, 02:14:51        │
  │ Pool size      0 saved                     │
  │ Interval       120s                        │
  │ Tor            running on 9050 (bootstrapped) │
  └────────────────────────────────────────────┘
```

Stop it with `Ctrl+C` in the foreground, or from another shell:

```bash
iprotate stop
```

## Desktop app

An Electron app in `desktop/` drives the same CLI: start/stop rotation, the proxy pool,
Tor, the system proxy, an activity log and a map of the IPs you have been assigned. The
window is a pane of glass in front of the sky over your current exit: day, dusk or night
there, on the real clock. It reads and writes the same `~/.iprotate` files as the CLI.
Global shortcuts work while it is hidden in the tray: `Alt+R` starts/stops rotation,
`Alt+K` toggles the killswitch, and both can be changed under Settings → Shortcuts. The
interface ships in English and Turkish; pick one under Settings → Appearance.

The killswitch follows the system-wide routing choice. With system-wide on it blocks
the whole machine; with it off it only blocks the apps listed under Apps, so the rest
of the desktop keeps its normal connection. On Linux those apps must be started from
iprotate, because nftables matches their process group rather than their path.

```bash
npm run gui        # from the repo root, or:
cd desktop && npm install && npm run dev
```

If Electron's binary was skipped during install (common on Windows), fetch it first with
`node node_modules/electron/install.js`. `npm run build` inside `desktop/` produces a
production bundle in `desktop/out/`; the app is not part of the published npm package.

### Updates

The installed Windows app looks for a new [release](https://github.com/000bdhm/iprotate/releases)
at start and every six hours, downloads its `iprotate-<version>-setup.exe`, checks it against
the SHA-256 GitHub publishes and installs it when you quit, or right away from
Settings → Updates. Only full releases count unless "Get beta updates too" is on, which adds
releases marked as pre-release. `iprotate update disable` stops the background checks. On
Linux the app only links to the new version.

To ship an update, raise the version in both `package.json` files, publish a release with the
matching tag (`v1.2.3`) and attach the installer. Tick "Set as a pre-release" for a beta.

### Windows installer

Run `scripts\setup.bat` once so `.tor-bin\tor.exe` exists, then:

```bash
cd desktop
npm run dist       # installer in desktop/dist/iprotate-<version>-setup.exe
```

The installer is per-user, so the app and its Tor data live under
`%LOCALAPPDATA%\Programs\iprotate`. `npm run pack` builds the same app without the
installer, in `desktop/dist/win-unpacked/`.

The same installer is built on GitHub: run the **Desktop** workflow from the
Actions tab (or push a `v*` tag) and download `iprotate-windows-installer` from the
finished run.

### Linux package

```bash
cd desktop
npm run dist:linux   # AppImage and .deb in desktop/dist/
```

Install Tor first (`sudo apt install tor`); the Linux build uses the system `tor`.

Linking Linux and Windows behave the same, with three differences that cannot be
removed:

- The killswitch uses nftables through a `pkexec` prompt. It needs `nftables`, polkit
  and cgroup v2. The `.deb` installs a polkit policy so the prompt explains itself;
  the AppImage falls back to the generic prompt.
- Split tunneling by app needs a launch from iprotate (the play button next to the
  app). Linux firewalls match a process group, not a program path, so the app must be
  started inside the scope the ruleset allows. When the killswitch is armed, starting
  an app applies the rules again so the new scope is allowed.
- The ruleset keeps the Tor process's own traffic open. Without that, arming the
  killswitch would block Tor's relay connections and the tunnel would die.
- Split tunneling by site writes the GNOME proxy setting. Only apps that follow it
  use the PAC file; other desktops need `http_proxy`, `https_proxy` and `all_proxy`
  set by hand.

## Commands

### Rotation

| Command | Description |
| --- | --- |
| `iprotate start` | Start rotating (Tor by default) |
| `iprotate stop` | Stop the running rotation |
| `iprotate status` | Show state, current address, proxy and Tor status |
| `iprotate test <proxy>` | Check which address a specific proxy exits from |

### Proxy pool

| Command | Description |
| --- | --- |
| `iprotate proxy list` | List the saved pool |
| `iprotate proxy add <url>` | Add a proxy to the pool |
| `iprotate proxy remove <url>` | Remove a proxy from the pool |
| `iprotate proxy clear` | Remove every saved proxy |

### Tor

| Command | Description |
| --- | --- |
| `iprotate tor start\|stop\|restart\|status` | Manage the bundled Tor process |

### System proxy (Windows and Linux)

| Command | Description |
| --- | --- |
| `iprotate proxy-on` | Route the whole system through Tor |
| `iprotate proxy-off` | Restore a direct connection |
| `iprotate browser` | Show per-browser proxy instructions |

### Configuration

| Command | Description |
| --- | --- |
| `iprotate config` | Show all settings |
| `iprotate config <key> <value>` | Change a setting |

### Updates

| Command | Description |
| --- | --- |
| `iprotate update` | Show update settings |
| `iprotate update check` | Check GitHub for a newer release |
| `iprotate update set-repo <owner/repo>` | Point update checks at a repository |

Run `iprotate <command> --help` for the full option list of any command.

### `start` options

| Option | Description |
| --- | --- |
| `-i, --interval <seconds>` | Seconds between rotations (default: `120`) |
| `-p, --proxy <url>` | Use a single proxy for this run |
| `-f, --file <path>` | Load a pool from a file, one proxy per line |
| `-v, --verify` | Check each proxy is reachable before using it |
| `-l, --log <path>` | Write the JSON Lines rotation log here |
| `--no-log` | Do not write a rotation log |
| `--no-leak-check` | Skip the DNS leak check |
| `--no-auto-off` | Leave the system proxy untouched on exit |
| `--no-tor` | Never start Tor |
| `--tor-port <port>` | Use a different Tor SOCKS port |

## Configuration

Settings live in `%USERPROFILE%\.iprotate\config.json`. Reads are merged over the
built-in defaults, so a config written by an older version keeps working, and writes are
atomic — an interrupted write cannot corrupt the file. Unreadable configs are moved aside
as `config.json.corrupt-<timestamp>` rather than deleted.

| Key | Default | Description |
| --- | --- | --- |
| `interval` | `120` | Seconds between rotations |
| `verify` | `false` | Verify a proxy is reachable before using it |
| `leakCheck` | `true` | Compare the proxied address with a direct request |
| `autoOff` | `true` | Restore the system proxy when rotation stops |
| `torPort` | `9050` | Tor SOCKS port |
| `githubRepo` | `000bdhm/iprotate` | Repository used for update checks |
| `proxies` | `[]` | Saved proxy pool |

```bash
iprotate config interval 60
iprotate config verify true
iprotate config interval          # read a single value
```

Runtime state (`runningPid`, `currentProxy`, `lastIp`, `lastRotation`, …) is stored in
the same file and updated by the rotation loop.

## Recipes

### Rotate through your own proxy pool instead of Tor

```bash
iprotate start -f proxies.txt --no-tor -i 30 -v
```

`proxies.txt` — one entry per line, `#` starts a comment:

```
# datacenter pool
http://user:pass@203.0.113.10:8080
socks5h://198.51.100.7:1080
socks5h://198.51.100.8:1080
```

### Test a single proxy before adding it

```bash
iprotate test socks5h://198.51.100.7:1080
```

### Keep a machine-wide Tor route while working

```bash
iprotate proxy-on      # system proxy + logoff cleanup
iprotate proxy-off     # back to direct
```

`scripts\start.bat` does the same in one step: it elevates, starts Tor, applies the
system proxy, registers the logoff cleanup and begins rotation.

### Feed the log into something else

```bash
iprotate start -l rotation.log
```

Each line is a self-contained JSON object with a `time` and an `event` (`rotation`,
`rotation_failed`, `proxy_failed`), which makes the log easy to tail, grep or ingest.

## How it works

```
bin/iprotate.js
   └── src/cli.js ............. command registration, help, shared options
         └── src/commands/*  ... one module per command
               ├── src/rotator.js ....... scheduling, verification, leak check, logging
               │     ├── src/proxy-manager.js ... pool, rotation order, failure tracking
               │     └── src/network.js ....... agents, IP echo services, geo lookup
               ├── src/tor.js ........... bundled tor.exe lifecycle
               ├── src/platform.js ...... system proxy (Windows registry, GNOME)
               ├── src/config.js ........ persisted settings (atomic writes)
               └── src/ui.js ............ panels, tables, message styles
```

1. The proxy pool is resolved: `--proxy`, then `--file`, then the saved list, and
   finally the derived Tor endpoint when nothing else is configured.
2. Tor is started only when the pool actually contains the Tor endpoint, and the CLI
   waits for `Bootstrapped 100%` before the first request.
3. On each tick the next proxy is taken from the pool, optionally verified, and used
   for a request to an IP echo service.
4. The reported address, country and organisation are printed and appended to the log.
5. If the leak check is enabled, a direct request is compared against the proxied one.
6. The next tick is scheduled only after the current rotation finishes, so rotations
   never overlap.

## Project layout

```
bin/iprotate.js           thin entry point: help, dispatch, top-level error handling
src/
  cli.js                  command registration and help text
  commands/               one file per command (start, stop, status, proxy, tor, …)
  config.js               persisted settings with atomic writes
  logger.js               JSON Lines logging
  network.js              proxy agents, IP echo services, geo lookup
  platform.js             Windows system proxy, logoff cleanup, process checks
  proxy-manager.js        proxy pool: validation, rotation order, failure tracking
  rotator.js              rotation loop and reporting
  tor.js                  bundled Tor lifecycle
  ui.js                   terminal output helpers
  update-checker.js       release checks against GitHub
  version.js              semantic version comparison
scripts/                  Windows installers and helpers (setup, start, proxy on/off)
desktop/                  Electron GUI (own package, not published)
test/                     node:test suites
```

## Development

```bash
npm ci
npm test          # node:test, no network access required
node bin/iprotate.js --help
```

Tests cover version comparison, config persistence (including corrupt files), IP and
proxy validation, pool round-robin and failure handling, and CLI wiring. CI runs them
on Linux and Windows across Node 18, 20 and 22 (`.github/workflows/ci.yml`).

To add a command, create `src/commands/<name>.js` exporting
`module.exports = program => program.command(…)`, then register it in `src/cli.js`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `tor.exe not found` | Run `scripts\setup.bat`, or place `tor.exe` and its DLLs in `.tor-bin\` |
| Tor never reaches 100% | Read `.tor-data\tor.log`; try `iprotate tor restart` |
| `All IP echo services failed` | The proxy is blocking the check: `iprotate test <proxy>` |
| Leak warnings every rotation | The proxy is not carrying DNS/traffic; prefer `socks5h://` URLs |
| Browser ignores rotation | Use `iprotate proxy-on`, or configure the browser manually (`iprotate browser`) |
| Left offline after a crash | `iprotate proxy-off` restores a direct connection |
| `WinHTTP proxy was not set` | Re-run from an elevated shell or terminal as administrator |

## Security and privacy

- Proxies, including Tor exit nodes, see your traffic and its destination. Use TLS
  everywhere; never treat a proxy as an extra layer of encryption.
- The rotation log and `config.json` contain the addresses you used. Both live in
  `%USERPROFILE%\.iprotate\`.
- Proxy credentials are stored in plain text in `config.json`, as most proxy tooling
  does. Keep the file private.
- Verification requests go to public IP echo services and reveal that address to them.
- `iprotate` is not an anonymity guarantee: it rotates addresses, nothing more.

## License

[MIT](LICENSE)