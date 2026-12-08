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

function assertWindows(action) {
  if (isWindows()) return;
  throw new PlatformError(
    `${action} is only supported on Windows.`,
    'Set the proxy in your OS or browser network settings, or run iprotate on Windows.'
  );
}

/**
 * Run a Windows utility without a shell, so values such as a proxy host can
 * never be interpreted as command syntax.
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

/**
 * Point the Windows system proxy (WinHTTP + Internet Settings) at a SOCKS5
 * endpoint. WinHTTP needs elevation; the per-user Internet Settings do not, so
 * a missing elevation is reported as a warning rather than a hard failure.
 */
function applySystemProxy({ host = '127.0.0.1', port = 9050, endpoint } = {}) {
  assertWindows('The system proxy');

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

/**
 * Remove every trace of the system proxy and restore direct connections.
 */
function resetSystemProxy() {
  assertWindows('Resetting the system proxy');

  run('netsh', ['winhttp', 'reset', 'proxy']);
  regAdd('ProxyEnable', 'REG_DWORD', '0');
  regDelete('ProxyServer');
  regDelete('ProxyOverride');
}

/**
 * Register a logoff script so a crashed session never leaves the machine
 * routed through a dead proxy.
 */
function registerLogoffCleanup(scriptPath) {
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
  isWindows,
  assertWindows,
  applySystemProxy,
  resetSystemProxy,
  registerLogoffCleanup,
  clearLogoffCleanup,
  isProcessAlive,
  readProcessCommandLine,
};
