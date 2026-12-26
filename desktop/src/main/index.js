'use strict';

const { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, Notification, shell, Tray, Menu, globalShortcut } = require('electron');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');

// In development the GUI sits inside the iprotate repo and reuses the CLI modules
// directly. A packaged build ships them as resources/cli (see desktop/package.json).
const ROOT = app.isPackaged
  ? path.join(process.resourcesPath, 'cli')
  : path.resolve(app.getAppPath(), '..');
const repoRequire = createRequire(path.join(ROOT, 'package.json'));
const { Config } = repoRequire('./src/config.js');
const tor = repoRequire('./src/tor.js');
const platform = repoRequire('./src/platform.js');
const { checkIp, formatCountryCode, createAgent } = repoRequire('./src/network.js');
const { ProxyManager, normalizeProxyUrl } = repoRequire('./src/proxy-manager.js');
const { CURRENT_VERSION } = repoRequire('./src/version.js');
const updateChecker = repoRequire('./src/update-checker.js');
const protection = require('./protection');
const appsLib = require('./apps');
const { createUpdater } = require('./updater');

const nodeFetch = repoRequire('node-fetch');

// The renderer owns the choice; the tray is the one native surface that needs it.
const TRAY_LABELS = {
  en: {
    open: 'Open iprotate',
    change: 'Change IP now',
    killswitch: 'Killswitch',
    quit: 'Quit iprotate',
  },
  tr: {
    open: 'iprotate’i aç',
    change: 'IP’yi şimdi değiştir',
    killswitch: 'Killswitch',
    quit: 'iprotate’ten çık',
  },
};
let uiLang = String(app.getLocale() || '').toLowerCase().startsWith('tr') ? 'tr' : 'en';

const GEO_TTL_FAILED_MS = 60 * 60 * 1000;
const SPEED_URL = 'https://speed.cloudflare.com/__down?bytes=3000000';
const SPEED_CACHE_MS = 15 * 1000;
const SPEED_TIMEOUT_MS = 15 * 1000;
// The first bytes of a request carry the Tor circuit and TLS handshake. Counting
// that setup time as transfer time is what made the reading far too low, so the
// clock only starts once the download is really flowing.
const SPEED_WARMUP_BYTES = 256 * 1024;
const MAX_LOG_BYTES = 256 * 1024;
const HISTORY_LIMIT = 120;
const ROTATOR_BIN = path.join(ROOT, 'bin', 'iprotate.js');
const UPDATE_DELAY_MS = 15 * 1000;
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;
const UPDATE_RETRY_MS = 10 * 60 * 1000;

// The CLI unrefs its rotation timer, so without a terminal attached the child
// exits right after its first rotation. This host keeps its event loop alive.
const ROTATOR_HOST = `'use strict';
setInterval(() => {}, 1 << 30);
const bin = process.argv[2];
process.argv = [process.argv[0], bin, ...process.argv.slice(3)];
require(bin);
`;

let mainWindow = null;
let appTray = null;
let rotator = null;
let isQuitting = false;
let closePromptPending = false;
let closePromptTimer = null;
let childOutput = '';
let lastExit = null;
let torProgress = null;
// The Windows proxy endpoint this app last applied, so it can follow a new
// exit and only ever undo a proxy it set itself.
let appliedSystemRoute = null;

const RUNNING_MARKER = path.join(os.homedir(), '.iprotate', '.running-marker');
const PROXY_BACKUP_FILE = path.join(os.homedir(), '.iprotate', '.proxy-backup.json');
const { startupRecovery, saveProxyStateOnStart } = require('./crash-recovery.js');
const recovery = startupRecovery({ fs, platform, markerPath: RUNNING_MARKER, backupPath: PROXY_BACKUP_FILE });
if (recovery.restoreError) {
  // The backup is kept, so the next launch tries again; say so now, because a
  // machine left on a dead proxy looks like a network outage.
  console.error(`[iprotate] Could not restore the system proxy after an unclean exit: ${recovery.restoreError}`);
}
saveProxyStateOnStart({
  fs,
  platform,
  readSystemProxy,
  readAutoconfig: () => protection.readAutoconfig(),
  markerPath: RUNNING_MARKER,
  backupPath: PROXY_BACKUP_FILE,
});

/**
 * Save original proxy settings and marker on first successful launch.
 * Called after confirming the app started cleanly.
 */
let backupSaved = false;

let geoSaveTimer = null;
let geoCache = null;
const geoInflight = new Set();

function newConfig() {
  return new Config();
}

function logPath() {
  return path.join(newConfig().dir, 'iprotate.log');
}

function clearLog() {
  try {
    fs.writeFileSync(logPath(), '', 'utf8');
  } catch (err) {
    throw new Error(`Could not clear the activity log: ${err.message}`);
  }

  return { ok: true };
}

function exportLog() {
  const logFile = logPath();
  try {
    if (!fs.existsSync(logFile)) return { ok: false, error: 'No log file found.' };
    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split('\n').filter(line => line.trim());
    const exported = lines.map(line => {
      try {
        return JSON.parse(line);
      } catch {
        return { raw: line };
      }
    });
    const exportPath = path.join(newConfig().dir, 'iprotate-log-export.json');
    fs.writeFileSync(exportPath, JSON.stringify(exported, null, 2), 'utf8');
    return { ok: true, path: exportPath, count: exported.length };
  } catch (err) {
    return { ok: false, error: err.message || 'Could not export log.' };
  }
}

function clearGeoCache() {
  geoCache = {};

  try {
    if (fs.existsSync(geoPath())) fs.unlinkSync(geoPath());
  } catch {
    /* the cache is rebuilt on demand anyway */
  }

  return { ok: true };
}

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function storageStats() {
  const config = newConfig();
  const files = [
    { id: 'config', label: 'Configuration', path: config.file, bytes: fileSize(config.file) },
    { id: 'log', label: 'Activity log', path: logPath(), bytes: fileSize(logPath()) },
    { id: 'geo', label: 'Location cache', path: geoPath(), bytes: fileSize(geoPath()) },
    { id: 'torlog', label: 'Tor log', path: tor.LOG_FILE, bytes: fileSize(tor.LOG_FILE) },
  ];

  let free = null;
  try {
    const stats = fs.statfsSync(config.dir);
    free = Number(stats.bsize) * Number(stats.bavail);
  } catch {
    /* free space is informational only */
  }

  return { ok: true, used: files.reduce((sum, file) => sum + file.bytes, 0), free, files };
}

function geoPath() {
  return path.join(newConfig().dir, 'gui-geo.json');
}

function killswitchPolicyPath() {
  return path.join(app.getPath('userData'), 'killswitch-policy.json');
}

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readWindowState() {
  try {
    return JSON.parse(fs.readFileSync(windowStatePath(), 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeWindowState(next) {
  try {
    fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
    fs.writeFileSync(windowStatePath(), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch {
    /* remembering the window is best-effort */
  }
}

/* ------------------------------------------------------------------ log */

function readHistory() {
  try {
    const file = logPath();
    const { size } = fs.statSync(file);
    const start = Math.max(0, size - MAX_LOG_BYTES);
    const buffer = Buffer.alloc(size - start);
    const fd = fs.openSync(file, 'r');
    fs.readSync(fd, buffer, 0, buffer.length, start);
    fs.closeSync(fd);

    const lines = buffer.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // first line is probably partial

    const entries = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        /* one bad line should not hide the rest */
      }
    }

    return entries.slice(-HISTORY_LIMIT).reverse();
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ geo */

function loadGeo() {
  if (geoCache) return geoCache;
  try {
    geoCache = JSON.parse(fs.readFileSync(geoPath(), 'utf8')) || {};
  } catch {
    geoCache = {};
  }
  return geoCache;
}

function saveGeoSoon() {
  clearTimeout(geoSaveTimer);
  geoSaveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(geoPath(), `${JSON.stringify(geoCache, null, 2)}\n`, 'utf8');
    } catch {
      /* cache is best-effort */
    }
  }, 500);
}

function ensureGeo(ip) {
  const cache = loadGeo();
  const hit = cache[ip];
  if (hit) {
    const stale = hit.failed && Date.now() - (hit.at || 0) > GEO_TTL_FAILED_MS;
    if (!stale) return;
  }
  if (geoInflight.has(ip)) return;

  geoInflight.add(ip);
  fetch(
    `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,lat,lon,city,country,countryCode`,
    { signal: AbortSignal.timeout(6000) }
  )
    .then(res => res.json())
    .then(data => {
      cache[ip] =
        data && data.status === 'success' && typeof data.lat === 'number'
          ? {
              lat: data.lat,
              lon: data.lon,
              city: data.city || null,
              country: data.country || null,
              countryCode: data.countryCode || null,
            }
          : { failed: true, at: Date.now() };
      saveGeoSoon();
    })
    .catch(() => {
      cache[ip] = { failed: true, at: Date.now() };
      saveGeoSoon();
    })
    .finally(() => geoInflight.delete(ip));
}

function withGeo(entries) {
  const cache = loadGeo();
  let scheduled = 0;

  for (const entry of entries) {
    if (!entry || typeof entry.ip !== 'string') continue;

    const hit = cache[entry.ip];
    if (hit && !hit.failed) {
      entry.lat = hit.lat;
      entry.lon = hit.lon;
      entry.city = entry.city || hit.city;
    } else if (scheduled < 3) {
      ensureGeo(entry.ip);
      scheduled += 1;
    }
  }

  return entries;
}

/* ------------------------------------------------------- updates */

/** An armed killswitch stops direct requests, so those go through the tunnel. */
function updateAgent() {
  if (newConfig().get('killswitch', false) !== true) return undefined;
  return createAgent(activeRoute().url);
}

const updater = createUpdater({
  dir: path.join(app.getPath('userData'), 'updates'),
  // Only the Windows installer can replace a running copy.
  canInstall: app.isPackaged && process.platform === 'win32',
  find: async () => {
    const found = await updateChecker.findUpdate(newConfig(), { agent: updateAgent(), timeout: 20_000 });
    // Read again: saving a copy from before the request would undo changes made meanwhile.
    newConfig().set('lastUpdateCheck', Date.now());
    return found;
  },
  fetch: (url, options) => nodeFetch(url, { ...options, agent: updateAgent() }),
});

/** `iprotate update disable` turns the background checks off here as well. */
function autoUpdates() {
  return newConfig().get('updateAlwaysNo', false) !== true;
}

async function checkInBackground() {
  if (autoUpdates()) await updater.check();

  // Right after signing in there is often no network yet, so ask again soon. A download
  // that failed waits the full time: it would start over from the first byte.
  const { status, version } = updater.state();
  setTimeout(checkInBackground, status === 'error' && !version ? UPDATE_RETRY_MS : UPDATE_EVERY_MS);
}

/* --------------------------------------------------------- speed */

let speedCache = { at: 0, value: null };
let speedInflight = null;

/** Where a request would leave this machine right now. */
function activeRoute() {
  const config = newConfig();
  const currentProxy = config.get('currentProxy');

  if (typeof currentProxy === 'string' && currentProxy) {
    return { url: currentProxy, kind: 'proxy' };
  }

  const port = Number(config.get('torPort', 9050));
  if (tor.status(port).running) return { url: `socks5://127.0.0.1:${port}`, kind: 'tor' };

  return { url: null, kind: 'direct' };
}

async function measureSpeed(force = false) {
  if (!force && speedCache.value && Date.now() - speedCache.at < SPEED_CACHE_MS) {
    return speedCache.value;
  }
  if (speedInflight) return speedInflight;

  speedInflight = runSpeedTest().finally(() => {
    speedInflight = null;
  });
  return speedInflight;
}

async function runSpeedTest() {
  const route = activeRoute();
  const agent = createAgent(route.url);

  const started = Date.now();
  let firstByteAt = 0;
  let timedAt = 0;
  let timedBytes = 0;
  let bytes = 0;
  let interrupted = null;

  try {
    const res = await nodeFetch(SPEED_URL, {
      agent,
      signal: AbortSignal.timeout(SPEED_TIMEOUT_MS),
      headers: { 'user-agent': 'iprotate-desktop', 'accept-encoding': 'identity' },
    });

    if (!res.ok) throw new Error(`Speed test failed with HTTP ${res.status}`);

    try {
      for await (const chunk of res.body) {
        if (!firstByteAt) firstByteAt = Date.now();
        if (!timedAt && bytes >= SPEED_WARMUP_BYTES) {
          timedAt = Date.now();
          timedBytes = bytes;
        }
        bytes += chunk.length;
      }
    } catch (err) {
      // A slow exit can hit the timeout mid-download. The bytes that did arrive
      // still describe the real throughput, so measure what we got.
      interrupted = err;
    }

    if (bytes === 0) throw interrupted || new Error('The speed test returned no data.');

    const ended = Date.now();
    const from = timedAt || firstByteAt || started;
    const measured = timedAt ? bytes - timedBytes : bytes;
    const seconds = (ended - from) / 1000;
    const mbps = seconds > 0.05 ? ((measured * 8) / 1e6) / seconds : 0;

    const result = {
      ok: true,
      mbps: Number(mbps.toFixed(2)),
      ms: ended - started,
      bytes,
      route: route.kind,
      partial: Boolean(interrupted),
    };

    speedCache = { at: Date.now(), value: result };
    return result;
  } catch (err) {
    return { ok: false, error: err.message || String(err), route: route.kind };
  }
}

/* ------------------------------------------------------ live bandwidth */

const SPEED_STREAM_URL = 'https://speed.cloudflare.com/__down?bytes=25000000';
const SPEED_SAMPLE_MS = 1000;
// Abort only when the stream goes quiet; a healthy slow Tor download can take
// minutes and is exactly the throughput we want to report.
const SPEED_IDLE_TIMEOUT_MS = 12_000;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// The renderer asks for one continuous download while Home is open and routing;
// throughput is reported once a second so the graph moves in real time.
let speedWatch = null;

function speedAgent(route) {
  return createAgent(route.url);
}

function stopSpeedWatch() {
  if (!speedWatch) return;
  speedWatch.stopped = true;
  try {
    speedWatch.controller?.abort();
  } catch {
    /* the request may already be gone */
  }
  speedWatch = null;
}

function pauseSpeedWatch() {
  if (!speedWatch) return;
  speedWatch.paused = true;
  try {
    speedWatch.controller?.abort();
  } catch {
    /* the request may already be gone */
  }
}

function resumeSpeedWatch() {
  if (speedWatch) speedWatch.paused = false;
}

function startSpeedWatch(sender) {
  stopSpeedWatch();

  const watch = { stopped: false, paused: false, controller: null };
  speedWatch = watch;

  const emit = payload => {
    if (watch.stopped || sender.isDestroyed()) return;
    sender.send('speed:sample', payload);
  };

  void (async () => {
    while (!watch.stopped) {
      if (watch.paused) {
        await pause(400);
        continue;
      }

      const route = activeRoute();
      const controller = new AbortController();
      watch.controller = controller;
      let lastChunkAt = Date.now();
      const guard = setInterval(() => {
        if (Date.now() - lastChunkAt > SPEED_IDLE_TIMEOUT_MS) controller.abort();
      }, 2000);

      try {
        const res = await nodeFetch(SPEED_STREAM_URL, {
          agent: speedAgent(route),
          signal: controller.signal,
          headers: { 'user-agent': 'iprotate-desktop', 'accept-encoding': 'identity' },
        });

        if (!res.ok) throw new Error(`Speed test failed with HTTP ${res.status}`);

        let total = 0;
        let windowBytes = 0;
        let windowStart = 0;

        for await (const chunk of res.body) {
          if (watch.stopped || watch.paused) break;

          lastChunkAt = Date.now();
          const now = lastChunkAt;
          if (!windowStart) windowStart = now;

          windowBytes += chunk.length;
          total += chunk.length;

          const elapsed = now - windowStart;
          if (elapsed >= SPEED_SAMPLE_MS) {
            emit({
              ok: true,
              mbps: Number((((windowBytes * 8) / 1e6) / (elapsed / 1000)).toFixed(2)),
              bytes: total,
              route: route.kind,
            });
            windowBytes = 0;
            windowStart = now;
          }
        }
      } catch (err) {
        if (watch.stopped) break;
        if (watch.paused) continue;
        emit({ ok: false, error: err.message || String(err), route: route.kind });
        // A dead route should not be hammered once per loop.
        await pause(1500);
      } finally {
        clearInterval(guard);
      }
    }
  })();

  return { ok: true };
}

/* --------------------------------------------------------- system proxy */

function readSystemProxy() {
  // src/platform.js reads the Windows registry and the GNOME settings.
  return platform.readSystemProxy();
}

/* --------------------------------------------------------- state */

function buildState() {
  const config = newConfig();
  const pid = Number(config.get('runningPid'));
  const running = platform.isProcessAlive(pid);
  const torPort = Number(config.get('torPort', 9050));
  const history = withGeo(readHistory());

  const ip = config.get('lastIp');
  const lastRotation = Number(config.get('lastRotation')) || 0;
  const rotationStartedAt = Number(config.get('rotationStartedAt')) || 0;
  // A live child only means rotation was asked for. Until that run has verified
  // an exit, whatever IP sits in the config is left over from before.
  const connected =
    running &&
    typeof ip === 'string' &&
    ip.length > 0 &&
    (rotationStartedAt === 0 || lastRotation >= rotationStartedAt);
  const geo = typeof ip === 'string' ? loadGeo()[ip] : null;
  if (typeof ip === 'string' && (!geo || geo.failed)) ensureGeo(ip);

  const prot = protectionState();
  const pac = prot.autoConfigUrl && /iprotate\.pac$/i.test(prot.autoConfigUrl);

  return {
    version: CURRENT_VERSION,
    platform: process.platform,
    running,
    connected,
    starting: !connected && (Boolean(rotator) || running),
    pid: running ? pid : null,
    ip,
    country: config.get('lastCountry'),
    countryCode: config.get('lastCountryCode'),
    current:
      typeof ip === 'string'
        ? {
            ip,
            country: config.get('lastCountry'),
            countryCode: config.get('lastCountryCode'),
            city: geo && !geo.failed ? geo.city : null,
            lat: geo && !geo.failed ? geo.lat : null,
            lon: geo && !geo.failed ? geo.lon : null,
          }
        : null,
    currentProxy: config.get('currentProxy'),
    lastRotation: config.get('lastRotation'),
    interval: Number(config.get('interval', 120)),
    torPort,
    proxies: config
      .get('proxies', [])
      .filter(proxy => proxy !== `socks5://127.0.0.1:${torPort}`),
    settings: {
      verify: config.get('verify', false) === true,
      leakCheck: config.get('leakCheck', true) !== false,
      autoOff: config.get('autoOff', true) !== false,
      autoStart: config.get('autoStart', false) === true,
      closeToTray: config.get('closeToTray', false) === true,
      systemWide: config.get('systemWide', true) === true,
      betaUpdates: config.get('betaUpdates', false) === true,
      rememberBounds: readWindowState().remember !== false,
    },
    tor: {
      ...tor.status(torPort),
      installed: tor.isInstalled(),
      progress: torProgress,
    },
    systemProxy: {
      ...readSystemProxy(),
      ...(pac ? { enabled: true, server: prot.autoConfigUrl } : {}),
    },
    protection: prot,
    update: {
      ...updater.state(),
      auto: autoUpdates(),
      checkedAt: config.get('lastUpdateCheck'),
    },
    closeAction: closeActionValue(),
    shortcuts: shortcutMap(),
    history,
    proxyTestResults: config.get('proxyTestResults', {}),
    lastExit,
    configFile: config.file,
    logFile: logPath(),
    torLogFile: tor.LOG_FILE,
  };
}

/* ----------------------------------------------------------- protection */

function killswitchStatePath() {
  return killswitchPolicyPath();
}

/** Programs that must keep reaching the network for the tunnel to exist. */
function tunnelPrograms() {
  const programs = [path.resolve(process.execPath)];

  try {
    const torBinary = tor.findTorBinary();
    if (torBinary) programs.push(torBinary);
  } catch {
    /* the Tor binary is optional */
  }

  return programs;
}

function splitApps(config) {
  return (config.get('splitApps', []) || []).filter(
    value => typeof value === 'string' && value.trim()
  );
}

function splitSites(config) {
  return (config.get('splitSites', []) || []).filter(
    value => typeof value === 'string' && value.trim()
  );
}

function protectionState() {
  const config = newConfig();
  const configured = config.get('killswitch', false) === true;
  const detected = protection.killswitchActive();

  return {
    supported: protection.supported(),
    admin: protection.isAdmin(),
    killswitch: configured,
    active: detected === null ? configured : detected,
    splitTunnel: config.get('splitTunnel', false) === true,
    splitMode: config.get('splitMode', 'exclude') === 'include' ? 'include' : 'exclude',
    splitApps: splitApps(config),
    splitSites: splitSites(config),
    autoConfigUrl: protection.readAutoconfig(),
  };
}

function bypassUnitsPath() {
  return path.join(app.getPath('userData'), 'bypass-units.json');
}

/** The Tor pid, so the killswitch can keep Tor's own traffic flowing. */
function torProcessIds() {
  try {
    const status = tor.status(Number(newConfig().get('torPort', 9050)));
    return status && status.running && status.pid ? [status.pid] : [];
  } catch {
    return [];
  }
}

async function setKillswitch(enabled) {
  if (!protection.supported()) throw new Error('The killswitch needs Windows or Linux.');

  const config = newConfig();
  const restoreFile = killswitchStatePath();

  if (!enabled) {
    const result = protection.disableKillswitch({ restoreFile });
    if (!result.ok) return result;
    config.set('killswitch', false);
    return { ok: true };
  }

  const bypass = config.get('splitTunnel') === true ? splitApps(config) : [];
  const systemWide = config.get('systemWide', true) === true;
  const appCgroups = protection.listBypassCgroups(bypassUnitsPath());

  const result = protection.enableKillswitch({
    restoreFile,
    systemWide,
    // With system-wide routing on, the bypass apps are allowed out; with it
    // off, those same apps are the only ones the killswitch blocks.
    programs: [...tunnelPrograms(), ...bypass],
    apps: bypass,
    port: Number(config.get('torPort', 9050)),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    cgroups: [
      ...appCgroups,
      // Tor must reach its relays, or arming the killswitch kills the tunnel.
      ...protection.listPidCgroups(torProcessIds()),
    ],
    appCgroups,
  });

  if (!result.ok) return result;
  config.set('killswitch', true);
  return { ok: true, programs: [...tunnelPrograms(), ...bypass] };
}

/**
 * A killswitch left armed by the previous session keeps the firewall blocking
 * after a reboot, so every launch starts from a direct connection.
 */
async function disarmKillswitchOnStart() {
  const config = newConfig();
  if (config.get('killswitch', false) !== true) return;

  const result = protection.disableKillswitch({ restoreFile: killswitchStatePath() });
  if (result.ok) config.set('killswitch', false);
  else console.error(`[iprotate] Could not disarm the killswitch on startup: ${result.error}`);
}

/* --------------------------------------------------------- shortcuts */

const SHORTCUT_DEFAULTS = { rotate: 'Alt+R', killswitch: 'Alt+K' };
let shortcutsSuspended = false;
let shortcutFailures = {};

function shortcutMap() {
  const stored = newConfig().get('shortcuts', {}) || {};
  return {
    rotate: typeof stored.rotate === 'string' ? stored.rotate : SHORTCUT_DEFAULTS.rotate,
    killswitch: typeof stored.killswitch === 'string' ? stored.killswitch : SHORTCUT_DEFAULTS.killswitch,
  };
}

function notifyShortcut(message) {
  const text = String(message);

  try {
    if (process.platform === 'win32' && appTray && !appTray.isDestroyed()) {
      appTray.displayBalloon({ title: 'iprotate', content: text });
      return;
    }

    // Linux has no tray balloons; a normal notification covers it.
    if (Notification.isSupported()) {
      new Notification({ title: 'iprotate', body: text }).show();
    }
  } catch {
    /* notices are best-effort */
  }
}

function toggleRotationShortcut() {
  const config = newConfig();
  const running = Boolean(rotator) || platform.isProcessAlive(Number(config.get('runningPid')));
  if (running) {
    stopRotation();
    return;
  }
  void startRotation().then(result => {
    if (result && result.ok === false) notifyShortcut(result.error || 'Rotation did not start.');
  });
}

function toggleKillswitchShortcut() {
  const enabled = newConfig().get('killswitch', false) === true;
  void setKillswitch(!enabled)
    .then(result => {
      if (result && result.ok === false) notifyShortcut(result.error || 'The killswitch did not change.');
      refreshTray();
    })
    .catch(err => notifyShortcut(err.message || 'The killswitch did not change.'));
}

const SHORTCUT_ACTIONS = {
  rotate: toggleRotationShortcut,
  killswitch: toggleKillswitchShortcut,
};

function unregisterShortcuts() {
  try {
    globalShortcut.unregisterAll();
  } catch {
    /* nothing was registered */
  }
}

/** Registers a candidate map and returns per-action failures instead of throwing. */
function applyShortcuts(next) {
  unregisterShortcuts();
  const failures = {};
  for (const [name, accelerator] of Object.entries(next)) {
    if (!accelerator) continue;
    try {
      const registered = globalShortcut.register(accelerator, SHORTCUT_ACTIONS[name]);
      if (!registered) failures[name] = `${accelerator} is already used by another app.`;
    } catch (err) {
      failures[name] = err.message || `Could not register ${accelerator}.`;
    }
  }
  return failures;
}

function registerShortcuts() {
  if (shortcutsSuspended) {
    unregisterShortcuts();
    shortcutFailures = {};
    return;
  }
  shortcutFailures = applyShortcuts(shortcutMap());
}

/** Send the system proxy down the split-tunnel route when one is configured. */
async function applyProxyRoute(config) {
  const port = Number(config.get('torPort', 9050));
  const sites = splitSites(config);
  const mode = config.get('splitMode', 'exclude') === 'include' ? 'include' : 'exclude';

  if (config.get('splitTunnel') === true && sites.length > 0) {
    const applied = await protection.applyProxyAutoconfig({ port, mode, sites });
    if (!applied.ok) return applied;

    return {
      ok: true,
      endpoint: `split tunnel · ${sites.length} site${sites.length === 1 ? '' : 's'}`,
      warnings: [],
    };
  }

  protection.clearProxyAutoconfig();
  const result = platform.applySystemProxy({ port, endpoint: routeEndpoint(config) });
  return { ok: true, endpoint: result.endpoint, warnings: result.warnings };
}

function uniqueList(values, limit) {
  return [...new Set(values.map(value => String(value || '').trim()).filter(Boolean))].slice(
    0,
    limit
  );
}

async function setSplitTunnel(patch = {}) {
  const config = newConfig();
  const warnings = [];

  // Capture the effective bypass set before mutating, so we only touch the
  // firewall when it actually changes (sites and mode only affect the PAC).
  const beforeBypass =
    config.get('splitTunnel') === true ? splitApps(config).slice().sort() : [];

  if (typeof patch.enabled === 'boolean') config.set('splitTunnel', patch.enabled);
  if (patch.mode === 'include' || patch.mode === 'exclude') config.set('splitMode', patch.mode);

  if (Array.isArray(patch.apps)) config.set('splitApps', uniqueList(patch.apps, 40));
  if (Array.isArray(patch.sites)) {
    config.set('splitSites', uniqueList(patch.sites.map(protection.cleanSite), 200));
  }

  const afterBypass =
    config.get('splitTunnel') === true ? splitApps(config).slice().sort() : [];
  const bypassChanged = JSON.stringify(beforeBypass) !== JSON.stringify(afterBypass);

  // Bypass rules are part of the block rules, so refresh them while armed -
  // but only when the bypass set actually changed.
  if (bypassChanged && config.get('killswitch') === true) {
    const armed = await setKillswitch(true);
    if (!armed.ok) warnings.push(armed.error);
  }

  if (readSystemProxy().enabled || protection.readAutoconfig()) {
    const applied = await applyProxyRoute(newConfig());
    if (!applied.ok) warnings.push(applied.error);
  }

  return { ok: true, warnings };
}

/* ------------------------------------------------------------ system-wide */

/** The Windows proxy endpoint that matches the exit rotation is using now. */
function routeEndpoint(config) {
  const torEndpoint = `socks=127.0.0.1:${Number(config.get('torPort', 9050))}`;
  const pool = (config.get('proxies', []) || []).filter(
    proxy => typeof proxy === 'string' && proxy.trim()
  );

  // An empty pool means rotation exits through the bundled Tor.
  if (pool.length === 0) return torEndpoint;

  const current = config.get('currentProxy');
  const chosen = pool.includes(current) ? current : pool[0];

  try {
    const url = new URL(chosen);
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    const kind = url.protocol.startsWith('socks') ? 'socks' : 'http';
    const host = url.hostname.includes(':') ? `[${url.hostname}]` : url.hostname;
    return `${kind}=${host}:${port}`;
  } catch {
    return torEndpoint;
  }
}

/**
 * Route the whole machine through the exit. This is the default when rotation
 * starts; turning the system proxy off in the app persists that choice.
 */
async function applySystemWide() {
  if (!platform.supportsSystemProxy()) {
    return { ok: false, error: 'System-wide routing needs Windows or a Linux desktop with gsettings.' };
  }

  const config = newConfig();
  if (config.get('systemWide', true) !== true) return { ok: true, skipped: true };

  const applied = await applyProxyRoute(config);
  if (!applied.ok) return applied;

  const pac = protection.readAutoconfig();
  appliedSystemRoute = pac && /iprotate\.pac$/i.test(pac) ? null : routeEndpoint(config);

  try {
    platform.registerLogoffCleanup(path.join(ROOT, 'scripts', 'cleanup.ps1'));
  } catch {
    /* the logoff safety net is best effort */
  }

  return applied;
}

/** Follow a new exit while rotation runs, so every app stays on it. */
function syncSystemRoute() {
  if (!platform.supportsSystemProxy() || appliedSystemRoute === null) return;

  const config = newConfig();
  if (config.get('systemWide', true) !== true) return;
  if (!platform.isProcessAlive(Number(config.get('runningPid')))) return;

  const endpoint = routeEndpoint(config);
  if (endpoint === appliedSystemRoute) return;

  try {
    platform.applySystemProxy({ endpoint });
    appliedSystemRoute = endpoint;
  } catch {
    /* keep the previous route until the next poll */
  }
}

/* ------------------------------------------------------------ app picker */

const execFileAsync = promisify(execFile);

function appDeps() {
  return {
    fs,
    path,
    pathDirs: String(process.env.PATH || '').split(path.delimiter).filter(Boolean),
    readShortcut:
      process.platform === 'win32'
        ? file => shell.readShortcutLink(file).target
        : undefined,
  };
}

/** Application folders for the installed list: Start Menu, or Linux desktops. */
function startMenuDirs() {
  if (process.platform === 'linux') {
    const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');

    return [
      '/usr/share/applications',
      '/usr/local/share/applications',
      path.join(dataHome, 'applications'),
      '/var/lib/flatpak/exports/share/applications',
      path.join(dataHome, 'flatpak', 'exports', 'share', 'applications'),
    ];
  }

  const rel = path.join('Microsoft', 'Windows', 'Start Menu', 'Programs');
  return [process.env.ProgramData, process.env.APPDATA]
    .filter(Boolean)
    .map(base => path.join(base, rel));
}

/** Everything the picker can offer: running apps and installed apps. */
async function listApps() {
  if (process.platform === 'linux') {
    const installed = appsLib.scanDesktopDirs({ ...appDeps(), dirs: startMenuDirs() });
    const running = appsLib.listRunningLinux({ fs, exclude: tunnelPrograms() });
    return { ok: true, running, installed };
  }

  if (!platform.isWindows()) return { ok: false, error: 'Adding apps is not supported on this platform.' };

  const [running, installed] = await Promise.all([
    appsLib.listRunning(execFileAsync, { exclude: tunnelPrograms() }),
    Promise.resolve().then(() => appsLib.scanStartMenu({ ...appDeps(), dirs: startMenuDirs() })),
  ]);

  return { ok: true, running, installed };
}

/** Turn dropped files (an .exe, .lnk or .desktop file) into program paths. */
function resolveApps(files) {
  if (!Array.isArray(files)) return { ok: true, apps: [], skipped: 0 };

  if (process.platform === 'linux') {
    const { apps, skipped } = appsLib.resolveLinuxPrograms(files.slice(0, 200), appDeps());
    return { ok: true, apps, skipped };
  }

  if (!platform.isWindows()) return { ok: false, error: 'Adding apps is not supported on this platform.' };

  const { apps, skipped } = appsLib.resolvePrograms(files.slice(0, 200), appDeps());
  return { ok: true, apps, skipped };
}

/** Ask the desktop for the programs to let out of the tunnel. */
async function pickApps() {
  if (!platform.supported()) return { ok: false, error: 'Adding apps is not supported on this platform.' };

  const options = {
    title: 'Add apps',
    buttonLabel: 'Add',
    properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    filters:
      process.platform === 'linux'
        ? [
            { name: 'Apps and shortcuts', extensions: ['desktop', 'sh', 'AppImage'] },
            { name: 'All files', extensions: ['*'] },
          ]
        : [{ name: 'Programs and shortcuts', extensions: ['exe', 'lnk', 'bat', 'cmd', 'msc'] }],
  };

  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);

  if (result.canceled) return { ok: true, apps: [] };
  return resolveApps(result.filePaths);
}

/**
 * Start one listed app outside the tunnel. On Linux this creates the cgroup
 * exception that the killswitch ruleset allows; Windows needs no launch.
 */
async function launchApp(program) {
  if (!protection.supported()) return { ok: false, error: 'Adding apps is not supported on this platform.' };

  const result = protection.launchOutsideTunnel(program, { unitsFile: bypassUnitsPath() });
  if (!result.ok) return result;

  const config = newConfig();
  if (config.get('killswitch', false) !== true) return result;

  // The scope's cgroup appears a moment after the launch. Wait for it, then
  // apply the ruleset again so the new exception is actually in the firewall.
  const ready = await waitForBypassCgroup(result.unit);
  const rearmed = await setKillswitch(true);

  if (!rearmed.ok) {
    return {
      ok: false,
      error: rearmed.error || 'Could not update the firewall rules.',
      hint: rearmed.hint,
    };
  }

  return ready
    ? result
    : {
        ...result,
        warnings: ['The app started, but its network scope did not appear in time.'],
      };
}

async function waitForBypassCgroup(unit, { tries = 10, delayMs = 200 } = {}) {
  if (!unit) return false;

  for (let attempt = 0; attempt < tries; attempt += 1) {
    const found = protection
      .listBypassCgroups(bypassUnitsPath())
      .some(entry => entry.unit === unit);

    if (found) return true;
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }

  return false;
}

/* -------------------------------------------------------------- rotation */

function rotationCommand() {
  const host = path.join(app.getPath('userData'), 'rotator-host.cjs');

  try {
    fs.mkdirSync(path.dirname(host), { recursive: true });
    if (!fs.existsSync(host) || fs.readFileSync(host, 'utf8') !== ROTATOR_HOST) {
      fs.writeFileSync(host, ROTATOR_HOST, 'utf8');
    }
    return [host, ROTATOR_BIN, 'start'];
  } catch {
    // Keep the old behaviour rather than failing to start at all.
    return [ROTATOR_BIN, 'start'];
  }
}

async function startRotation() {
  if (rotator) return { ok: false, error: 'Rotation is already starting.' };

  const config = newConfig();
  if (platform.isProcessAlive(Number(config.get('runningPid')))) {
    return { ok: false, error: 'Rotation is already running.' };
  }

  lastExit = null;
  childOutput = '';
  config.set('rotationStartedAt', Date.now());
  // A reading from the previous exit says nothing about the new route.
  speedCache = { at: 0, value: null };

  const child = spawn(process.execPath, rotationCommand(), {
    cwd: ROOT,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });

  rotator = child;

  const collect = chunk => {
    childOutput = (childOutput + chunk.toString()).slice(-4000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  child.on('exit', (code, signal) => {
    // stopRotation() clears `rotator` first, so a mismatch means the user stopped it on purpose.
    const stoppedOnPurpose = rotator !== child;
    if (code !== 0 && !stoppedOnPurpose) {
      lastExit = { at: Date.now(), code, signal, output: childOutput.trim().slice(-1500) };
    }
    const cfg = newConfig();
    if (Number(cfg.get('runningPid')) === child.pid) cfg.set('runningPid', null);
    if (rotator === child) rotator = null;
  });

  child.on('error', err => {
    lastExit = { at: Date.now(), code: -1, output: err.message };
    rotator = null;
  });

  // Starting rotation means routing the whole machine by default.
  const system = await applySystemWide();
  return { ok: true, warnings: system.ok ? system.warnings || [] : [system.error] };
}

async function changeRotation() {
  const config = newConfig();
  const alive =
    platform.isProcessAlive(Number(config.get('runningPid'))) || Boolean(rotator);

  if (!alive) return { ok: false, error: 'Rotation is not running.' };

  // The CLI has no "rotate now" command, so a fresh start is the honest way
  // to force a new exit. Give the old process a moment to release the route.
  stopRotation();
  await new Promise(resolve => setTimeout(resolve, 700));

  return startRotation();
}

function stopRotation() {
  const config = newConfig();
  const pid = Number(config.get('runningPid'));
  const childPid = rotator ? rotator.pid : null;

  if (rotator) {
    try {
      rotator.kill();
    } catch {
      /* already gone */
    }
    rotator = null;
  }

  // The child may still be alive for a moment after kill(); a second kill
  // would turn a successful stop into an error toast.
  if (pid && pid !== childPid && platform.isProcessAlive(pid)) {
    try {
      process.kill(pid);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  config.set('runningPid', null);
  config.set('rotationStartedAt', null);
  speedCache = { at: 0, value: null };
  restoreSystemProxyIfOurs();

  return { ok: true };
}

// Only undo a system proxy this app plausibly set for Tor, never a manual one.
// `force` ignores the autoOff preference: a fresh launch must not stay routed
// through a proxy left behind by the previous session.
function restoreSystemProxyIfOurs(force = false) {
  if (!platform.supportsSystemProxy()) return;

  const config = newConfig();
  if (!force && config.get('autoOff', true) !== true) return;

  const pac = protection.readAutoconfig();
  if (pac && /127\.0\.0\.1:\d+\/iprotate\.pac$/.test(pac)) {
    try {
      protection.clearProxyAutoconfig();
      platform.resetSystemProxy();
      platform.clearLogoffCleanup();
    } catch {
      /* best effort */
    }
    return;
  }

  const current = readSystemProxy();
  const port = Number(config.get('torPort', 9050));
  const ours =
    current.server === `socks=127.0.0.1:${port}` ||
    (appliedSystemRoute !== null && current.server === appliedSystemRoute);
  if (!current.enabled || !ours) return;

  appliedSystemRoute = null;
  try {
    platform.resetSystemProxy();
    platform.clearLogoffCleanup();
  } catch {
    /* best effort */
  }
}

/* -------------------------------------------------------------- proxies */

function addProxies(text) {
  const lines = String(text || '')
    .split(/[\r\n,]+/)
    .map(line => line.trim())
    .filter(Boolean);

  if (lines.length === 0) throw new Error('Enter at least one proxy.');

  const manager = new ProxyManager({ config: newConfig() });
  const added = [];
  const rejected = [];

  for (const line of lines) {
    try {
      added.push(manager.add(line).proxy);
    } catch (err) {
      rejected.push(`${line} — ${err.message}`);
    }
  }

  return { ok: true, added, rejected };
}

function removeProxy(url) {
  const manager = new ProxyManager({ config: newConfig() });
  return { ok: manager.remove(url) };
}

function clearProxies() {
  new ProxyManager({ config: newConfig() }).clear();
  return { ok: true };
}

function clearProxyCache() {
  const config = newConfig();
  config.set('proxyTestResults', {});
  return { ok: true };
}

async function testProxy(url) {
  const proxy = normalizeProxyUrl(url);
  const config = newConfig();
  const results = config.get('proxyTestResults', {});
  const started = Date.now();

  try {
    const result = await checkIp(proxy);
    const payload = {
      ok: true,
      ip: result.ip,
      country: result.country,
      countryCode: formatCountryCode(result.countryCode),
      org: result.org,
      latency: Date.now() - started,
      testedAt: Date.now(),
    };
    results[proxy] = payload;
    config.set('proxyTestResults', results);

    return { ok: true, proxy, ...payload };
  } catch (err) {
    results[proxy] = {
      ok: false,
      error: err.message || String(err),
      latency: Date.now() - started,
      testedAt: Date.now(),
    };
    config.set('proxyTestResults', results);
    throw err;
  }
}

async function testProxyWithTimeout(url, timeoutMs = 10000) {
  const proxy = normalizeProxyUrl(url);
  const started = Date.now();
  try {
    const result = await Promise.race([
      checkIp(proxy),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), timeoutMs)),
    ]);
    const latency = Date.now() - started;
    return {
      url,
      ok: true,
      ip: result.ip,
      country: result.country,
      countryCode: formatCountryCode(result.countryCode),
      org: result.org,
      latency,
      testedAt: Date.now(),
    };
  } catch (err) {
    const latency = Date.now() - started;
    return {
      url,
      ok: false,
      error: err.message || String(err),
      latency,
      testedAt: Date.now(),
    };
  }
}

async function testAll() {
  const config = newConfig();
  const proxies = config.get('proxies', []);
  const results = [];

  // Limit concurrency to 5
  const queue = [...proxies];
  const workers = Math.min(5, queue.length);

  async function worker() {
    while (queue.length > 0) {
      const url = queue.shift();
      if (!url) break;
      const result = await testProxyWithTimeout(url);
      results.push(result);
    }
  }

  const workerPromises = [];
  for (let i = 0; i < workers; i++) {
    workerPromises.push(worker());
  }
  await Promise.all(workerPromises);

  // Save test results to config (do NOT modify the proxy pool)
  const testResults = config.get('proxyTestResults', {});
  for (const result of results) {
    testResults[result.url] = {
      ok: result.ok,
      latency: result.latency,
      testedAt: result.testedAt,
      ip: result.ip || null,
      country: result.country || null,
      countryCode: result.countryCode || null,
      org: result.org || null,
      error: result.error || null,
    };
  }
  config.set('proxyTestResults', testResults);

  return {
    ok: true,
    results,
    testedCount: results.length,
    workingCount: results.filter(r => r.ok).length,
  };
}

/* -------------------------------------------------------------- tor */

async function torAction(action) {
  const port = Number(newConfig().get('torPort', 9050));

  if (action === 'stop') {
    torProgress = null;
    return { ok: true, ...tor.stop(port) };
  }

  if (action === 'start' || action === 'restart') {
    if (action === 'restart') tor.stop(port);
    torProgress = 0;

    const result = await tor.start(port, {
      onProgress: percent => {
        torProgress = percent;
        mainWindow?.webContents.send('tor:progress', percent);
      },
    });

    torProgress = 100;
    return { ok: true, ...result };
  }

  throw new Error(`Unknown Tor action: ${action}`);
}

/* -------------------------------------------------------------- settings */

const SETTING_VALIDATORS = {
  interval: value => Number.isInteger(value) && value >= 5 && value <= 86400,
  torPort: value => Number.isInteger(value) && value > 0 && value <= 65535,
  verify: value => typeof value === 'boolean',
  leakCheck: value => typeof value === 'boolean',
  autoOff: value => typeof value === 'boolean',
  autoStart: value => typeof value === 'boolean',
  closeToTray: value => typeof value === 'boolean',
  betaUpdates: value => typeof value === 'boolean',
};

function saveSettings(partial) {
  const config = newConfig();

  for (const [key, value] of Object.entries(partial || {})) {
    if (!(key in SETTING_VALIDATORS)) continue;
    if (!SETTING_VALIDATORS[key](value)) throw new Error(`Invalid value for ${key}.`);
    config.set(key, value);
  }

  // What was found on the other channel no longer counts.
  if (partial && 'betaUpdates' in partial) void updater.check({ fresh: true });

  return { ok: true };
}

/**
 * Keep the OS login item in step with the saved setting. Linux has no Electron
 * login-item API, so it writes an autostart entry instead.
 */
const LINUX_AUTOSTART_FILE = path.join(os.homedir(), '.config', 'autostart', 'iprotate.desktop');

function setLinuxAutoStart(enabled) {
  try {
    if (!enabled) {
      fs.rmSync(LINUX_AUTOSTART_FILE, { force: true });
      return { ok: true };
    }

    fs.mkdirSync(path.dirname(LINUX_AUTOSTART_FILE), { recursive: true });

    const exec = app.isPackaged
      ? `"${process.execPath}"`
      : `"${process.execPath}" "${app.getAppPath()}"`;

    fs.writeFileSync(
      LINUX_AUTOSTART_FILE,
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=iprotate',
        'Comment=Rotate your outbound IP',
        `Exec=${exec}`,
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n'),
      'utf8'
    );

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || 'Could not change auto-start.' };
  }
}

function applyAutoStart(enabled) {
  if (process.platform === 'linux') return setLinuxAutoStart(Boolean(enabled));

  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || 'Could not change auto-start.' };
  }
}

function isAutoStartEnabled() {
  if (process.platform === 'linux') {
    try {
      return fs.existsSync(LINUX_AUTOSTART_FILE);
    } catch {
      return false;
    }
  }

  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

async function setSystemProxy(enabled) {
  if (!platform.supportsSystemProxy()) {
    throw new Error('The system proxy needs Windows or a Linux desktop with gsettings.');
  }

  const config = newConfig();
  config.set('systemWide', Boolean(enabled));

  let result;
  if (!enabled) {
    appliedSystemRoute = null;
    protection.clearProxyAutoconfig();
    platform.resetSystemProxy();
    platform.clearLogoffCleanup();
    result = { ok: true };
  } else {
    result = await applySystemWide();
    if (!result.ok) return result;
  }

  // The killswitch scope follows the system-wide setting: turning it off must
  // not leave the whole machine blocked, and turning it on must protect it.
  if (config.get('killswitch', false) === true) {
    const rearmed = await setKillswitch(true);
    if (!rearmed.ok) return rearmed;
  }

  return result;
}

/* -------------------------------------------------------------- ipc */

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      return { ok: false, error: err.message || String(err), hint: err.hint || null };
    }
  });
}

function registerIpc() {
  handle('lang:set', lang => {
    uiLang = lang === 'tr' ? 'tr' : 'en';
    refreshTray();
    return { ok: true };
  });

  handle('state', () => {
    syncSystemRoute();
    return buildState();
  });
  handle('rotation:start', () => startRotation());
  handle('rotation:stop', () => stopRotation());
  handle('rotation:change', () => changeRotation());

  handle('proxies:add', text => addProxies(text));
  handle('proxies:remove', url => removeProxy(url));
  handle('proxies:clear', () => clearProxies());
  handle('proxies:test', url => testProxy(url));
  handle('proxies:test-all', () => testAll());
  handle('proxies:clear-cache', () => clearProxyCache());

  handle('tor:action', action => torAction(action));

  handle('system-proxy:set', enabled => setSystemProxy(Boolean(enabled)));
  handle('protection:set-killswitch', enabled => setKillswitch(Boolean(enabled)));
  handle('protection:set-split', patch => setSplitTunnel(patch || {}));
  handle('protection:pick-apps', () => pickApps());
  handle('protection:list-apps', () => listApps());
  handle('protection:resolve-apps', files => resolveApps(files));
  handle('protection:launch-app', program => launchApp(program));
  handle('settings:save', partial => saveSettings(partial));
  handle('speed:test', () => measureSpeed());

  handle('app:auto-start:get', () => ({ ok: true, enabled: isAutoStartEnabled() }));
  handle('app:auto-start:set', enabled => {
    const result = applyAutoStart(enabled);
    if (!result.ok) return result;

    const config = newConfig();
    config.set('autoStart', Boolean(enabled));
    return { ok: true };
  });
  handle('shortcuts:get', () => ({
    ok: true,
    shortcuts: shortcutMap(),
    failures: shortcutFailures,
    suspended: shortcutsSuspended,
  }));
  handle('shortcuts:set', partial => {
    const current = shortcutMap();
    const next = { ...current };

    for (const name of ['rotate', 'killswitch']) {
      if (partial && partial[name] !== undefined) {
        if (typeof partial[name] !== 'string') throw new Error(`Invalid shortcut for ${name}.`);
        next[name] = partial[name].trim();
      }
    }

    if (next.rotate && next.rotate === next.killswitch) {
      return { ok: false, error: 'Start/stop and killswitch cannot share the same key.' };
    }

    const failures = applyShortcuts(next);
    const failure = Object.values(failures)[0];
    if (failure) {
      applyShortcuts(current);
      shortcutFailures = {};
      return { ok: false, error: failure };
    }

    newConfig().set('shortcuts', next);
    shortcutFailures = {};
    return { ok: true, shortcuts: shortcutMap() };
  });
  handle('shortcuts:reset', () => {
    const current = shortcutMap();
    const failures = applyShortcuts(SHORTCUT_DEFAULTS);
    const failure = Object.values(failures)[0];
    if (failure) {
      applyShortcuts(current);
      shortcutFailures = {};
      return { ok: false, error: failure };
    }

    newConfig().set('shortcuts', { ...SHORTCUT_DEFAULTS });
    shortcutFailures = {};
    return { ok: true, shortcuts: { ...SHORTCUT_DEFAULTS } };
  });
  handle('shortcuts:capture', enabled => {
    shortcutsSuspended = Boolean(enabled);
    unregisterShortcuts();
    if (!shortcutsSuspended) registerShortcuts();
    return { ok: true };
  });
  handle('app:close-to-tray:get', () => ({ ok: true, enabled: newConfig().get('closeToTray', false) === true }));
  handle('app:close-to-tray:set', enabled => {
    newConfig().set('closeToTray', Boolean(enabled));
    return { ok: true };
  });

  handle('app:close-action:get', () => ({ ok: true, action: closeActionValue() }));
  handle('app:close-action:set', action => {
    if (action !== 'ask' && action !== 'tray' && action !== 'quit') {
      throw new Error('Unknown close action.');
    }
    newConfig().set('closeAction', action);
    refreshTray();
    return { ok: true, action };
  });
  handle('app:close-response', payload => {
    closePromptPending = false;
    clearTimeout(closePromptTimer);
    if (payload && payload.action === 'cancel') return { ok: true };

    const action = payload && payload.action === 'quit' ? 'quit' : 'tray';
    if (payload && payload.remember === true) newConfig().set('closeAction', action);

    if (action === 'quit') {
      quitApp();
      return { ok: true, action };
    }

    hideToTray();
    return { ok: true, action };
  });

  ipcMain.handle('speed:watch:start', event => {
    try {
      return startSpeedWatch(event.sender);
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
  ipcMain.handle('speed:watch:stop', () => {
    stopSpeedWatch();
    return { ok: true };
  });

  handle('log:clear', () => clearLog());
  handle('log:export', () => exportLog());
  handle('cache:clear', () => clearGeoCache());
  handle('storage:stats', () => storageStats());
  // Progress and outcome are part of the state, so this does not wait for them.
  handle('update:check', () => {
    void updater.check();
    return { ok: true };
  });
  handle('update:install', async () => {
    if (updater.state().status !== 'ready') return { ok: false, error: 'No update is ready to install.' };
    // The new copy may start without the admin rights that armed the killswitch, and
    // could then not lift it. Launching lifts it anyway, so do it while we still can.
    await disarmKillswitchOnStart();
    await updater.install({ restart: true });
    quitApp();
    return { ok: true };
  });

  handle('diagnostics:generate', () => {
    const config = newConfig();
    const state = buildState();
    const logEntries = [];
    try {
      const logFile = state.logFile;
      if (fs.existsSync(logFile)) {
        const logContent = fs.readFileSync(logFile, 'utf8');
        const lines = logContent.split('\n');
        for (const line of lines.slice(-50)) {
          if (line.trim()) {
            try {
              logEntries.push(JSON.parse(line));
            } catch {
              logEntries.push({ raw: line });
            }
          }
        }
      }
    } catch {
      /* best effort */
    }
    const safeConfig = { ...state.settings };
    return {
      ok: true,
      version: state.version,
      platform: state.platform,
      running: state.running,
      torRunning: state.tor.running,
      torBootstrap: state.tor.bootstrap,
      proxyPoolSize: state.proxies.length,
      config: safeConfig,
      lastLogLines: logEntries,
    };
  });

  handle('window:titlebar-theme', theme => {
    if (!mainWindow) return { ok: true };

    const light = theme === 'light';

    try {
      mainWindow.setTitleBarOverlay({
        color: light ? '#e9ecef' : '#00000000',
        symbolColor: light ? '#3a3a3a' : '#ffffff',
        height: 46,
      });
    } catch {
      // Not every platform supports the overlay; the frame is drawn by the app anyway.
    }

    return { ok: true };
  });

  handle('window:remember-bounds:get', () => readWindowState().remember !== false);
  handle('window:remember-bounds:set', enabled => {
    const state = readWindowState();
    state.remember = Boolean(enabled);
    if (!enabled) delete state.bounds;
    writeWindowState(state);
    return { ok: true };
  });

  handle('clipboard:write', text => {
    clipboard.writeText(String(text ?? ''));
    return { ok: true };
  });

  handle('paths:open', target => {
    const config = newConfig();
    const file =
      target === 'log'
        ? logPath()
        : target === 'torlog'
          ? tor.LOG_FILE
          : config.file;

    if (fs.existsSync(file)) shell.showItemInFolder(file);
    else shell.openPath(config.dir);

    return { ok: true };
  });

  handle('config:export', () => {
    const config = newConfig();
    const data = {
      configVersion: config.get('configVersion', 1),
      settings: {
        interval: config.get('interval'),
        verify: config.get('verify'),
        leakCheck: config.get('leakCheck'),
        autoOff: config.get('autoOff'),
        autoStart: config.get('autoStart'),
        closeToTray: config.get('closeToTray'),
        torPort: config.get('torPort'),
      },
      proxies: config.get('proxies', []),
    };
    const exportPath = path.join(config.dir, 'config-export.json');
    fs.writeFileSync(exportPath, JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, path: exportPath };
  });

  // The renderer never reads files itself; the dialog and the parse live here.
  handle('config:import', async () => {
    const options = {
      title: 'Import configuration',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const picked = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);

    if (picked.canceled || !picked.filePaths[0]) return { ok: true, canceled: true };

    let incoming;
    try {
      incoming = JSON.parse(fs.readFileSync(picked.filePaths[0], 'utf8'));
    } catch {
      return { ok: false, error: 'That file is not valid JSON.' };
    }

    const settings =
      incoming && typeof incoming.settings === 'object' ? incoming.settings : incoming;
    if (!settings || typeof settings !== 'object') {
      return { ok: false, error: 'That file does not look like an iprotate configuration.' };
    }

    const config = newConfig();
    const backup = config.getAll();
    const warnings = [];
    let changed = 0;
    let autoStartChanged = false;

    try {
      for (const [key, check] of Object.entries(SETTING_VALIDATORS)) {
        if (!(key in settings)) continue;
        if (!check(settings[key])) {
          warnings.push(`Skipped invalid ${key}.`);
          continue;
        }
        config.set(key, settings[key]);
        changed += 1;
        if (key === 'autoStart') autoStartChanged = true;
      }

      // Keep the OS login item in step with an imported autoStart value.
      if (autoStartChanged) {
        if (!applyAutoStart(config.get('autoStart') === true).ok) {
          warnings.push('Could not update the auto-start entry.');
        }
      }

      if (Array.isArray(incoming.proxies)) {
        const proxies = incoming.proxies.filter(
          proxy => typeof proxy === 'string' && proxy.trim()
        );
        config.set('proxies', proxies);
        changed += 1;
      }
    } catch (err) {
      for (const [key, value] of Object.entries(backup)) config.set(key, value);
      return { ok: false, error: err.message || 'Import failed.' };
    }

    return { ok: true, warnings, changed };
  });
}

/* ----------------------------------------------------------- tray/close */

function closeActionValue() {
  const config = newConfig();
  const value = config.get('closeAction');
  // Only an explicit choice in the close prompt or Settings counts. The old
  // closeToTray boolean had no working control behind it, so it must not stop
  // the app from asking.
  if (value === 'tray' || value === 'quit') return value;
  return 'ask';
}

function trayIcon() {
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(__dirname, '..', '..', 'resources', 'icon.png'),
  ];

  for (const file of candidates) {
    try {
      const image = nativeImage.createFromPath(file);
      if (!image.isEmpty()) return image;
    } catch {
      /* try the next location */
    }
  }

  return null;
}

function showWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }

  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function refreshTray() {
  if (!appTray || appTray.isDestroyed()) return;

  const killswitch = newConfig().get('killswitch', false) === true;
  const label = TRAY_LABELS[uiLang] || TRAY_LABELS.en;

  appTray.setContextMenu(
    Menu.buildFromTemplate([
      { label: label.open, click: () => showWindow() },
      {
        label: label.change,
        click: async () => {
          await changeRotation();
        },
      },
      { type: 'separator' },
      {
        label: label.killswitch,
        type: 'checkbox',
        checked: killswitch,
        click: async item => {
          await setKillswitch(Boolean(item.checked));
          refreshTray();
        },
      },
      { type: 'separator' },
      { label: label.quit, click: () => quitApp() },
    ])
  );

  appTray.setToolTip('iprotate');
}

function createTray() {
  if (appTray && !appTray.isDestroyed()) return;

  try {
    const icon = trayIcon();
    appTray = icon ? new Tray(icon) : new Tray(nativeImage.createEmpty());
    appTray.setToolTip('iprotate');
    appTray.on('click', () => showWindow());
    appTray.on('double-click', () => showWindow());
    refreshTray();
  } catch {
    appTray = null;
  }
}

function hideToTray() {
  if (!mainWindow) return;

  // Without a tray icon there would be no way back to the app.
  if (!appTray) {
    quitApp();
    return;
  }

  pauseSpeedWatch();
  mainWindow.hide();

  try {
    appTray.displayBalloon({
      title: 'iprotate is still running',
      content: 'Rotation keeps going. Open iprotate from the tray.',
    });
  } catch {
    /* balloons are Windows-only and best effort */
  }
}

function quitApp() {
  isQuitting = true;
  stopSpeedWatch();
  clearTimeout(closePromptTimer);

  if (rotator) {
    try {
      rotator.kill();
    } catch {
      /* already gone */
    }
    rotator = null;
  }

  const config = newConfig();
  config.set('runningPid', null);
  restoreSystemProxyIfOurs();
  app.quit();
}

function askBeforeClose() {
  if (!mainWindow || closePromptPending) return;

  closePromptPending = true;
  mainWindow.webContents.send('app:close-request');

  clearTimeout(closePromptTimer);
  // Never leave a window that cannot be closed when the renderer is wedged.
  closePromptTimer = setTimeout(() => {
    closePromptPending = false;
    hideToTray();
  }, 15_000);
}

function saveWindowBounds() {
  if (!mainWindow) return;

  const state = readWindowState();
  if (state.remember === false) return;

  const current = mainWindow.getNormalBounds
    ? mainWindow.getNormalBounds()
    : mainWindow.getBounds();
  writeWindowState({ ...state, bounds: current });
}

/* ---------------------------------------------------------------- window */

function createWindow() {
  const saved = readWindowState();
  const bounds =
    saved.remember !== false &&
    saved.bounds && Number.isFinite(saved.bounds.width) && Number.isFinite(saved.bounds.height)
      ? saved.bounds
      : null;

  mainWindow = new BrowserWindow({
    width: bounds ? Math.max(1040, bounds.width) : 1320,
    height: bounds ? Math.max(700, bounds.height) : 860,
    ...(bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 1040,
    minHeight: 700,
    backgroundColor: '#0d1e42',
    title: 'iprotate',
    autoHideMenuBar: true,
    // No separate title bar: the app draws its own frame and the OS only paints the buttons.
    titleBarStyle: 'hidden',
    // Transparent, so the sky runs behind them.
    titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 46 },
    trafficLightPosition: { x: 18, y: 14 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', event => {
    saveWindowBounds();

    if (isQuitting) return;

    const action = closeActionValue();
    if (action === 'tray') {
      event.preventDefault();
      hideToTray();
      return;
    }
    if (action === 'quit') return;

    event.preventDefault();
    askBeforeClose();
  });
  mainWindow.on('show', () => resumeSpeedWatch());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (url.startsWith('file://') || (devUrl && url.startsWith(devUrl))) return;
    event.preventDefault();
    shell.openExternal(url);
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

if (!app.requestSingleInstanceLock()) {
  // exit() rather than quit(): quitting before `ready` can leave this process
  // (and its GPU/network children) alive, and those keep the disk cache open,
  // which makes the next launch fail with "Unable to move the cache".
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    registerIpc();
    createWindow();
    registerShortcuts();

    // The tray keeps the app reachable after the window is hidden.
    createTray();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });

    // Start with Windows is on by default; the setting is the single source of
    // truth, so a fresh install gets the login item without a hidden OS state.
    try {
      applyAutoStart(newConfig().get('autoStart', true) === true);
    } catch {
      /* best effort */
    }

    // Always hand the machine back a direct connection on launch: undo a proxy
    // or killswitch left behind by an unclean exit before anything else runs.
    restoreSystemProxyIfOurs(true);
    void disarmKillswitchOnStart();

    setTimeout(checkInBackground, UPDATE_DELAY_MS);
  });

  app.on('window-all-closed', () => {
    if (appTray && !appTray.isDestroyed()) appTray.destroy();
    appTray = null;
    app.quit();
  });

  // A downloaded update goes in when the app closes. Windows sends no `quit` while it
  // shuts down, so an installer is never started just to be cut off.
  app.on('quit', () => {
    if (updater.state().status === 'ready') updater.install({ restart: false }).catch(() => {});
  });

  // The GUI owns the rotation it started; don't leave a hidden child behind.
  app.on('before-quit', () => {
    isQuitting = true;
    stopSpeedWatch();
    unregisterShortcuts();

    if (!rotator) return;
    try {
      rotator.kill();
    } catch {
      /* already gone */
    }
    rotator = null;

    const config = newConfig();
    config.set('runningPid', null);
    restoreSystemProxyIfOurs();
  });
}