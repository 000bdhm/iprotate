# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- A `Desktop` GitHub Actions workflow builds the Windows installer (CLI sources plus
  the bundled Tor expert bundle) and uploads it as a `iprotate-windows-installer`
  artifact, so a release build needs no local Tor install.
- Desktop app packaging: `npm run dist` builds a per-user NSIS installer
  (`desktop/dist/iprotate-<version>-setup.exe`) that bundles the CLI, its production
  dependencies and the bundled Tor binary.
- Settings → Application now exports and imports the configuration and shows a
  per-file storage breakdown.
- The Windows app updates itself: it looks for a new GitHub release at start and every six
  hours, downloads the installer in the background, compares it with the SHA-256 GitHub
  publishes and installs it on quit or from the new Settings → Updates screen. "Get beta
  updates too" includes pre-releases; without it only full releases count, for the CLI too.
  Linux shows the new version and links to it.
- English and Turkish interface, switchable under Settings → Appearance; the choice is
  saved and guessed from the system language on first run.
- Tests for crash recovery (including a restore that fails), pid verification and the
  `stop` decision path, rotation backoff and failure bookkeeping, per-proxy health, log
  rotation, and the split-tunnel PAC builder.

### Fixed

- The killswitch no longer blocks the whole machine when system-wide routing is off.
  It now blocks only the apps listed under Apps, on Windows with per-program firewall
  rules and on Linux through their cgroup, so the rest of the desktop keeps working.
  Toggling system-wide while the killswitch is armed re-applies the new scope.
- Activity showed "No rotation yet" in an undefined colour.
- An update check that cannot reach GitHub says so instead of "You are on the latest version".
- `beta.10` counts as newer than `beta.9`.
- Cancelling the desktop app's close prompt no longer hides the window 15 seconds later.
- Shortcuts that use an arrow key work: they were saved under a name Electron rejects.
- A proxy list with no usable line keeps the dialog and the text open to be corrected.
- Crash recovery restores the system proxy through `applySystemProxy`/`resetSystemProxy`.
  It previously called `platform.setSystemProxy`, which `src/platform.js` does not export,
  so the restore threw into a bare `catch` and then deleted the backup anyway — leaving
  the machine pointed at a proxy that no longer existed with no record of how to undo it.
  A failed restore now keeps the marker and backup so the next launch can retry, and the
  reason is reported instead of being swallowed.
- `iprotate stop` checks the recorded pid's command line before signalling it and refuses
  to kill a process that is not `iprotate`, which could happen after a reboot or once
  Windows recycled the pid. The stale record is cleared instead.

### Changed

- The desktop interface is rewritten: a glass pane over a live sky and map of the current
  exit, with rotation started and stopped by a slider. Settings is a view of its own and
  its choices save as they are made. The font is now Mona Sans.
- Rotation backs off after consecutive failures (doubling up to 8× the interval) and
  records `consecutiveFailures`, `lastError` and `lastErrorAt`; `status` shows both, so a
  pool that has stopped working no longer looks like a healthy rotation.
- `--verify` reuses the address its check already found instead of querying the proxy a
  second time, and the DNS leak check compares against that same address while caching
  the direct address for five minutes: one request per rotation instead of up to five.
- Proxies keep health in `proxyStats` (consecutive failures, successes, last latency), and
  rotation prefers the healthier proxy while keeping round-robin order for equals.
- Rotation state and proxy health are persisted with one atomic config write per rotation.
- The rotation log is capped at 5 MB and keeps one previous file, since it records every
  address the user was assigned.
- `npm test` runs `test/*.test.js` explicitly, so `test-ip.js` command modules and packaged
  build output are no longer picked up as tests. `desktop/` has its own `test` script.
- Modernised built-in module imports to the `node:` prefix.
- Reworked `ProxyManager.next()` to advance the round-robin cursor per proxy instead of indexing into a filtered view, fixing skipped entries when the failed set changes.
- `Rotator.rotate()` now tracks the proxy chosen for the current attempt and marks that (rather than a stale config value) as failed on error.

## [1.1.0] - 2026-11-30

### Changed

- Split the monolithic `bin/iprotate.js` into a layered CLI: `src/cli.js` registers one
  module per command under `src/commands/`, with shared output in `src/ui.js`.
- Moved Tor management from the repository root into `src/tor.js` and exposed it as
  `iprotate tor start|stop|restart|status`.
- Consolidated Windows system-proxy and registry handling into `src/platform.js`; it is
  now shared by `proxy-on`, `proxy-off` and the rotator instead of being duplicated.
- Moved Windows installers and helpers into `scripts/`.
- Tor is only started when the pool actually uses it, so a saved proxy pool no longer
  spawns a Tor process in the background.
- The rotation loop uses a self-rescheduling timeout, so a slow rotation can no longer
  overlap the next one.
- Bare `iprotate` now prints help instead of silently starting rotation; `npm start` runs
  `iprotate start` explicitly.
- Update checks run at most once per day, and never prompt in non-interactive shells.
- Config reads merge over defaults, writes are atomic, and unreadable files are preserved
  as `config.json.corrupt-<timestamp>`.
- Proxy URLs are validated, `host:port` shorthand defaults to `socks5h://`, and unsupported
  schemes or ports are rejected with a clear message.
- `status` reports Tor state and pid liveness instead of trusting a stale pid.
- Panel output sizes itself to its content, so long proxy URLs and IPv6 addresses no
  longer break the border.
- `README.md` rewritten with setup paths, command and config references, architecture and
  troubleshooting.

### Fixed

- `scripts/proxy-on.ps1` (previously `enable-proxy.ps1`) had a `param` block that was not
  the first statement and used the reserved automatic variable `$Host`; both are fixed and
  elevation now forwards `-Port`/`-ProxyHost`.
- `scripts/setup.bat` and `scripts/start.bat` resolve the project root correctly after
  moving into `scripts/`.
- The DNS leak check no longer depends on a blocking `spawnSync` call inside a promise.
- Failures now produce a non-zero exit code and a readable message instead of being
  swallowed by `main().catch(() => {})`.

### Added

- `node:test` suites for version comparison, config persistence, network helpers, proxy
  pool behaviour and CLI wiring.
- GitHub Actions CI across Linux and Windows on Node 18, 20 and 22.
- `CHANGELOG.md`, `.editorconfig`, `.gitattributes`.

## [1.0.0]

- Initial release: Tor and proxy-pool rotation, system-wide proxy toggles, update checks.

[Unreleased]: https://github.com/000bdhm/iprotate/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/000bdhm/iprotate/compare/v1.0.0...v1.1.0
