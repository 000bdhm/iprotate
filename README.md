# iprotate

Windows CLI that rotates your outbound IP through SOCKS/HTTP proxies or Tor.

## Install

On a fresh Windows machine:

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

This installs Node.js (if missing), npm dependencies, and Tor. Or just `npm install` if you already have Node 18+.

## Quick start

```bash
# add your proxy
iprotate proxy add socks5://127.0.0.1:9050

# start rotating every 2 minutes
iprotate start

# check what changed
iprotate status

# stop when done
iprotate stop
```

## Commands

| Command | What it does |
|---------|-------------|
| `iprotate start` | Start rotating IPs (default: every 120s) |
| `iprotate start -i 60` | Rotate every 60 seconds |
| `iprotate start -p socks5://...` | Use a single proxy |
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
| `iprotate update` | Update settings / check for new version |

## System-wide proxy

These set the Windows system proxy (WinHTTP + Internet Settings) so *all* traffic goes through Tor:

```powershell
.\enable-proxy.ps1     # enable (requires admin)
.\disable-proxy.ps1    # disable
```

`start.bat` does everything in one shot: starts Tor, sets the system proxy, registers a logoff cleanup script, and begins rotation. The cleanup script runs automatically on logoff so you don't get stuck routed through a dead Tor process.

## Update checker

```bash
iprotate update set-repo yourname/iprotate   # point to your GitHub repo
```

Once set, iprotate checks GitHub for a newer release after every command and prompts:

```
Update available: v1.0.0 -> v1.1.0
https://github.com/yourname/iprotate/releases/tag/v1.1.0

Update now? [Y]es [N]o [A]lways yes [D]isable >
```

Press Enter for yes, or type `a`/`d` to save your preference.

## How it works

1. Picks the next proxy from your list
2. Makes a request through it to check your visible IP
3. Logs the result (IP, country, proxy used)
4. Optionally checks for DNS leaks by comparing the proxy IP against a direct curl request
5. Repeats on the configured interval

Config lives in `~/.iprotate/config.json`.

## Requirements

- Windows 10+
- Node.js 18+
- `curl.exe` on PATH (for DNS leak checks, bundled with Windows 10 1803+)
- Tor (optional — only needed if routing through the Tor network)
