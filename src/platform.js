'use strict';

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const INTERNET_SETTINGS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const LOGOFF_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Group Policy\\Scripts\\Logoff\\0';

const BYPASS_LIST = [
  'localhost',
  '127.*',
  '10.*',
  '172.16.*',
  '172.17.*',
  '172.18.*',
  '172.19.*',
  '172.20.*',
  '172.21.*',
  '172.22.*',
  '172.23.*',
  '172.24.*',
  '172.25.*',
  '172.26.*',
  '172.27.*',
  '172.28.*',
  '172.29.*',
  '172.30.*',
  '172.31.*',
  '192.168.*',
].join(';');

// Hosts that must stay on the local network when GNOME follows our proxy.
const GNOME_IGNORE_HOSTS = [
  'localhost',
  '127.0.0.0/8',
  '::1',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
];

class PlatformError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'PlatformError';
    this.hint = hint;
  }
}

function isWindows() {
  return process.platform === 'win32';
}

function isLinux() {
  return process.platform === 'linux';
}

/** Platforms where iprotate can change the system-wide proxy. */
function supportsSystemProxy() {
  return isWindows() || isLinux();
}

function assertWindows(action) {
  if (isWindows()) return;
  throw new PlatformError(
    `${action} is only supported on Windows.`,
    'Set the proxy in your OS or browser network settings, or run iprotate on Windows.'
  );
}

/**
 * Run a utility without a shell, so values such as a proxy host can never be
 * interpreted as command syntax.
 */
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'ignore', windowsHide: true });
  return !result.error && result.status === 0;
}

function regAdd(valueName, type, data) {
  return run('REG', ['ADD', INTERNET_SETTINGS_KEY, '/v', valueName, '/t', type, '/d', data, '/f']);
}

function regDelete(valueName) {
  return run('REG', ['DELETE', INTERNET_SETTINGS_KEY, '/v', valueName, '/f']);
}

/* --------------------------------------------------------------- gsettings */

/** Run gsettings and return its stdout, or null when it is not available. */
function gsettings(args) {
  const result = spawnSync('gsettings', args, { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) return null;
  return String(result.stdout || '');
}

function hasGsettings() {
  return gsettings(['get', 'org.gnome.system.proxy', 'mode']) !== null;
}

function gsettingsGet(schema, key) {
  const raw = gsettings(['get', schema, key]);
  if (raw === null) return null;

  const value = raw.trim();
  if (!value) return null;

  // gsettings quotes strings: 'manual'
  return value.replace(/^'(.*)'$/, '$1');
}

/**
 * Split `socks=host:port` / `http=host:port` into its parts, falling back to
 * the local Tor endpoint.
 */
function parseEndpoint(endpoint, host = '127.0.0.1', port = 9050) {
  if (typeof endpoint === 'string') {
    const match = endpoint.trim().match(/^(socks|http|https)=(.+):(\d+)$/);
    if (match) {
      return {
        kind: match[1],
        host: match[2].replace(/^\[|\]$/g, ''),
        port: Number(match[3]),
      };
    }
  }

  return { kind: 'socks', host, port };
}

/* --------------------------------------------------------------- Windows */

/**
 * Point the Windows system proxy (WinHTTP + Internet Settings) at a SOCKS5
 * endpoint. WinHTTP needs elevation; the per-user Internet Settings do not, so
 * a missing elevation is reported as a warning rather than a hard failure.
 */
function applyWindowsProxy(endpoint, host, port) {
  // An explicit endpoint lets the caller follow a remote proxy (socks=/http=),
  // not just the local Tor port.
  const proxy = endpoint || `socks=${host}:${port}`;
  const warnings = [];

  if (!run('netsh', ['winhttp', 'set', 'proxy', `proxy-server=${proxy}`, `bypass-list=${BYPASS_LIST}`])) {
    warnings.push('WinHTTP proxy was not set (this usually needs an elevated shell).');
  }

  const updatedSettings =
    regAdd('ProxyEnable', 'REG_DWORD', '1') &&
    regAdd('ProxyServer', 'REG_SZ', proxy) &&
    regAdd('ProxyOverride', 'REG_SZ', BYPASS_LIST);

  if (!updatedSettings) {
    throw new PlatformError('Could not write the Windows Internet Settings proxy.', 'Re-run from an elevated shell.');
  }

  return { endpoint: proxy, host, port, warnings };
}

function resetWindowsProxy() {
  run('netsh', ['winhttp', 'reset', 'proxy']);
  regAdd('ProxyEnable', 'REG_DWORD', '0');
  regDelete('ProxyServer');
  regDelete('ProxyOverride');
}

/* ----------------------------------------------------------------- Linux */

/**
 * Point the GNOME/desktop proxy settings at the endpoint. This covers GNOME
 * apps, Flatpak and browsers that read the desktop setting; terminal programs
 * still need http_proxy/https_proxy/all_proxy, so that is reported as a
 * warning instead of silently doing nothing.
 */
function applyLinuxProxy(endpoint, host, port) {
  const target = parseEndpoint(endpoint, host, port);
  const proxy = endpoint || `${target.kind}=${target.host}:${target.port}`;

  if (!hasGsettings()) {
    throw new PlatformError(
      'Could not find gsettings, so the desktop proxy was not changed.',
      'Install gsettings (GNOME) or set http_proxy/https_proxy/all_proxy yourself.'
    );
  }

  let updated;

  if (target.kind === 'socks') {
    updated =
      gsettings(['set', 'org.gnome.system.proxy.socks', 'host', target.host]) !== null &&
      gsettings(['set', 'org.gnome.system.proxy.socks', 'port', String(target.port)]) !== null;
  } else {
    updated =
      gsettings(['set', 'org.gnome.system.proxy.http', 'host', target.host]) !== null &&
      gsettings(['set', 'org.gnome.system.proxy.http', 'port', String(target.port)]) !== null &&
      gsettings(['set', 'org.gnome.system.proxy.https', 'host', target.host]) !== null &&
      gsettings(['set', 'org.gnome.system.proxy.https', 'port', String(target.port)]) !== null &&
      gsettings(['set', 'org.gnome.system.proxy', 'use-same-proxy', 'true']) !== null;
  }

  updated =
    updated &&
    gsettings(['set', 'org.gnome.system.proxy', 'ignore-hosts', `[${GNOME_IGNORE_HOSTS.map(entry => `'${entry}'`).join(', ')}]`]) !== null &&
    gsettings(['set', 'org.gnome.system.proxy', 'mode', 'manual']) !== null;

  if (!updated) {
    throw new PlatformError(
      'Could not write the GNOME proxy settings.',
      'Check that gsettings can reach your desktop session.'
    );
  }

  return {
    endpoint: proxy,
    host: target.host,
    port: target.port,
    warnings: [
      'Only apps that follow the desktop proxy setting use this route. Terminal programs need http_proxy, https_proxy and all_proxy.',
    ],
  };
}

function resetLinuxProxy() {
  if (!hasGsettings()) return;
  gsettings(['set', 'org.gnome.system.proxy', 'mode', 'none']);
}

/* ------------------------------------------------------------ public API */

function applySystemProxy({ host = '127.0.0.1', port = 9050, endpoint } = {}) {
  if (isWindows()) return applyWindowsProxy(endpoint, host, port);
  if (isLinux()) return applyLinuxProxy(endpoint, host, port);

  throw new PlatformError(
    'The system proxy is only supported on Windows and Linux.',
    'Set the proxy in your OS or browser network settings.'
  );
}

/**
 * Remove every trace of the system proxy and restore direct connections.
 */
function resetSystemProxy() {
  if (isWindows()) return resetWindowsProxy();
  if (isLinux()) return resetLinuxProxy();

  throw new PlatformError(
    'Resetting the system proxy is only supported on Windows and Linux.',
    'Set the proxy in your OS or browser network settings.'
  );
}

/** Read the current system proxy so it can be saved and restored. */
function readSystemProxy() {
  if (isLinux()) {
    const mode = gsettingsGet('org.gnome.system.proxy', 'mode');
    if (mode !== 'manual') return { enabled: false, server: null, supported: true };

    const host = gsettingsGet('org.gnome.system.proxy.socks', 'host');
    const port = gsettingsGet('org.gnome.system.proxy.socks', 'port');
    const server = host && port ? `socks=${host}:${port}` : null;

    return { enabled: Boolean(server), server, supported: true };
  }

  if (!isWindows()) return { enabled: false, server: null, supported: false };

  const read = name => {
    const result = spawnSync('reg', ['query', INTERNET_SETTINGS_KEY, '/v', name], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return result.status === 0 ? result.stdout : '';
  };

  const enabled = /0x1\b/.test(read('ProxyEnable'));
  const server = (read('ProxyServer').match(/ProxyServer\s+REG_SZ\s+(.+)/) || [])[1];

  return { enabled, server: server ? server.trim() : null, supported: true };
}

/**
 * Register a logoff script so a crashed session never leaves the machine
 * routed through a dead proxy.
 */
function registerLogoffCleanup(scriptPath) {
  // Linux has no per-user logoff hook; the app's own exit path undoes the proxy.
  if (isLinux()) return false;

  assertWindows('Logoff cleanup');

  const command = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"`;
  return (
    run('REG', ['ADD', LOGOFF_KEY, '/v', 'Script', '/t', 'REG_SZ', '/d', command, '/f']) &&
    run('REG', ['ADD', LOGOFF_KEY, '/v', 'IsPowershell', '/t', 'REG_DWORD', '/d', '1', '/f'])
  );
}

function clearLogoffCleanup() {
  if (!isWindows()) return false;
  return run('REG', ['DELETE', LOGOFF_KEY, '/f']);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return err.code === 'EPERM';
  }
}

/**
 * Read the full command line of a process, so a recorded pid can be checked
 * against what it actually is. Returns null when it cannot be determined.
 */
function readProcessCommandLine(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;

  try {
    if (process.platform === 'win32') {
      // Get-CimInstance is available on every supported Windows version, unlike
      // wmic, which is deprecated and removed on newer builds.
      const result = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 10_000 }
      );

      if (result.error || result.status !== 0) return null;

      const line = String(result.stdout || '').trim();
      return line || null;
    }

    if (process.platform === 'linux') {
      const raw = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      const line = raw.split('\0').join(' ').trim();
      return line || null;
    }

    const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10_000,
    });

    if (result.error || result.status !== 0) return null;

    const line = String(result.stdout || '').trim();
    return line || null;
  } catch {
    return null;
  }
}

module.exports = {
  PlatformError,
  BYPASS_LIST,
  GNOME_IGNORE_HOSTS,
  isWindows,
  isLinux,
  supportsSystemProxy,
  assertWindows,
  parseEndpoint,
  applySystemProxy,
  resetSystemProxy,
  readSystemProxy,
  registerLogoffCleanup,
  clearLogoffCleanup,
  isProcessAlive,
  readProcessCommandLine,
};
