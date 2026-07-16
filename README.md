# iprotate

Windows CLI that rotates your outbound IP through Tor or custom proxies.

## Install

On a fresh Windows machine:

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

Installs Node.js (if missing), npm dependencies, and Tor automatically.
Or just `npm install` if you already have Node 18+.

## Quick start

```bash
iprotate start
```

That's it. It auto-starts Tor and rotates your IP every 2 minutes.

## Commands

| Command | What it does |
|---------|-------------|
| `iprotate start` | Start rotating via Tor (auto-starts Tor if needed) |
| `iprotate start --no-tor` | Start without Tor (must have a proxy configured) |
| `iprotate start --tor-port 9150` | Use a custom Tor SOCKS port |
| `iprotate start -i 60` | Rotate every 60 seconds |
| `iprotate start -p socks5://...` | Use a specific proxy instead of Tor |
| `iprotate start -f proxies.txt` | Load proxies from file (one per line) |
| `iprotate start -v` | Verify each proxy is alive before using |
| `iprotate stop` | Stop rotation |
| `iprotate status` | Show running state, current IP, country |
| `iprotate test -p socks5://...` | Check what IP a specific proxy shows |
| `iprotate proxy add <url>` | Add a proxy to the list |
| `iprotate proxy remove <url>` | Remove a proxy |
| `iprotate proxy list` | List configured proxies |
| `iprotate proxy clear` | Remove all proxies |
| `iprotate config` | Show all settings |
| `iprotate config <key> <value>` | Set a config value |
| `iprotate browser` | Show browser proxy setup guide |

## Configuration

Stored in `~/.iprotate/config.json`. Set values with:

```bash
iprotate config interval 60
iprotate config verify true
```

Key settings:

| Key | Default | Description |
|-----|---------|-------------|
| `interval` | `120` | Seconds between rotations |
| `verify` | `false` | Check each proxy is alive before using |
| `leakCheck` | `true` | Check for DNS leaks |
| `githubRepo` | — | GitHub repo for update checks (e.g. `000bdhm/iprotate`) |

## System-wide proxy

These set the Windows system proxy (WinHTTP + Internet Settings) so *all* traffic goes through Tor:

```powershell
.\enable-proxy.ps1     # enable (requires admin)
.\disable-proxy.ps1    # disable
```

`start.bat` does everything in one shot: starts Tor, sets the system proxy, registers a logoff cleanup script, and begins rotation. The cleanup script runs automatically on logoff so you don't get stuck routed through a dead Tor process.

## Update checker

```bash
iprotate update set-repo 000bdhm/iprotate
```

Once set, iprotate checks GitHub for a newer release after every command and prompts:

```
Update available: v1.0.0 -> v1.1.0
https://github.com/000bdhm/iprotate/releases/tag/v1.1.0

Update now? [Y]es [N]o [A]lways yes [D]isable >
```

Press Enter for yes, or type `a`/`d` to save your preference.

## How it works

1. Starts Tor if not already running (listens on `127.0.0.1:9050`)
2. Picks the next proxy from your list
3. Makes a request through it to check your visible IP
4. Logs the result (IP, country, proxy used)
5. Optionally checks for DNS leaks by comparing the proxy IP against a direct curl request
6. Repeats on the configured interval

## Requirements

- Windows 10+
- Node.js 18+
- `curl.exe` on PATH (for DNS leak checks, bundled with Windows 10 1803+)
- Tor (installed automatically by `setup.ps1`, or place `tor.exe` in `.tor-bin/`)
