'use strict';

/**
 * Killswitch and split tunneling for the desktop app.
 *
 * The gateway is a local SOCKS endpoint, so "nothing leaks" means the OS
 * firewall blocks every outbound packet except loopback, the LAN, DNS and the
 * programs that carry the tunnel. Split tunneling is expressed in two ways:
 *   - apps get a firewall exception, so they keep going out directly
 *   - websites get a PAC file, so the system proxy routes only the chosen
 *     sites through the tunnel (or everything except them)
 *
 * The killswitch follows the system-wide routing choice: with system-wide on it
 * blocks the whole machine, and with it off it only blocks the selected apps,
 * so the rest of the desktop keeps its normal connection.
 *
 * Windows uses Windows Firewall and the Internet Settings registry keys.
 * Linux uses nftables through pkexec and the GNOME proxy settings. The PAC
 * script itself is shared, so a site list behaves the same on both.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pac = require('./pac');
const pacServer = require('./pac-server');
const linux = require('./protection-linux');

const RULE_GROUP = 'iprotate killswitch';
const INTERNET_SETTINGS =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const PROFILES = ['domainprofile', 'privateprofile', 'publicprofile'];

let activeCache = { at: 0, value: null };

function isWindows() {
  return process.platform === 'win32';
}

function isLinux() {
  return process.platform === 'linux';
}

/** Platforms where the protection features can run at all. */
function supported() {
  return isWindows() || isLinux();
}

/** Extra capability probe: on Linux this checks nftables, pkexec and cgroups. */
function isAvailable() {
  if (isWindows()) return true;
  if (isLinux()) return linux.isAvailable();
  return false;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  return {
    ok: !result.error && result.status === 0,
    out: `${result.stdout || ''}${result.stderr || ''}`.trim(),
    error: result.error || null,
  };
}

function isAdmin() {
  if (isLinux()) return linux.isAdmin();
  if (!isWindows()) return false;
  return run('net', ['session']).ok;
}

/* ------------------------------------------------------------ registry */

function regSet(name, type, data) {
  return run('REG', [
    'ADD',
    INTERNET_SETTINGS,
    '/v',
    name,
    '/t',
    type,
    '/d',
    String(data),
    '/f',
  ]).ok;
}

function regDelete(name) {
  return run('REG', ['DELETE', INTERNET_SETTINGS, '/v', name, '/f']).ok;
}

function regGet(name) {
  const result = run('REG', ['QUERY', INTERNET_SETTINGS, '/v', name]);
  if (!result.ok) return null;

  const match = result.out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`));
  return match ? match[1].trim() : null;
}

/* ---------------------------------------------------------------- pac */

const { cleanSite, buildPac, PAC_PORTS } = pac;

function readAutoconfig() {
  if (isLinux()) return linux.readAutoconfig();
  if (!isWindows()) return null;
  return regGet('AutoConfigURL');
}

/**
 * Point the OS at our PAC file instead of a single proxy endpoint.
 * Returns the url the system will fetch.
 */
async function applyProxyAutoconfig(options) {
  if (isLinux()) return linux.applyProxyAutoconfig(options);
  if (!isWindows()) return { ok: false, error: 'Split tunneling needs Windows or Linux.' };

  const { port, mode, sites } = options;

  const listen = await pacServer.serve(buildPac({ port, mode, sites }));
  if (!listen) {
    return { ok: false, error: 'Could not start the local split-tunnel config server.' };
  }

  const url = pacServer.url();

  if (!regSet('ProxyEnable', 'REG_DWORD', '0')) {
    return { ok: false, error: 'Could not write the Windows proxy settings.' };
  }
  regDelete('ProxyServer');
  if (!regSet('AutoConfigURL', 'REG_SZ', url)) {
    return { ok: false, error: 'Could not write the Windows proxy settings.' };
  }

  // WinHTTP has no PAC support, so keep it on a direct route while WinINET
  // follows the PAC file.
  run('netsh', ['winhttp', 'reset', 'proxy']);

  return { ok: true, url };
}

function clearProxyAutoconfig() {
  if (isLinux()) return linux.clearProxyAutoconfig();
  if (!isWindows()) return { ok: true };

  regDelete('AutoConfigURL');
  pacServer.close();

  return { ok: true };
}

/** Put back the PAC URL (or none) that existed before this session. */
function restoreAutoconfig(url) {
  if (isLinux()) return linux.restoreAutoconfig(url);
  if (!isWindows()) return { ok: false, error: 'Nothing to restore on this platform.' };

  if (!url) return regDelete('AutoConfigURL') ? { ok: true } : { ok: false, error: 'Could not clear the proxy autoconfig.' };
  return regSet('AutoConfigURL', 'REG_SZ', url)
    ? { ok: true }
    : { ok: false, error: 'Could not restore the proxy autoconfig.' };
}

/* ------------------------------------------------------------ firewall */

function ps(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Run a PowerShell body once, elevated. The body writes "OK" or "ERR <msg>"
 * to a result file we read back, because an elevated child has no usable
 * stdout pipe.
 */
function elevate(lines, name) {
  const dir = path.join(os.tmpdir(), 'iprotate-protection');
  fs.mkdirSync(dir, { recursive: true });

  const script = path.join(dir, `${name}.ps1`);
  const report = path.join(dir, `${name}.result`);
  try {
    fs.rmSync(report, { force: true });
  } catch {
    /* nothing to remove */
  }

  const body = [
    '$ErrorActionPreference = "Stop"',
    `$result = ${ps(report)}`,
    'try {',
    ...lines.map(line => `  ${line}`),
    '  Set-Content -Path $result -Value "OK" -Encoding ASCII',
    '} catch {',
    '  Set-Content -Path $result -Value ("ERR " + $_.Exception.Message) -Encoding ASCII',
    '}',
    '',
  ].join('\r\n');

  fs.writeFileSync(script, body, 'utf8');

  const inner =
    "Start-Process -FilePath 'powershell.exe' " +
    `-ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',${ps(script)}) ` +
    '-Verb RunAs -Wait -WindowStyle Hidden';

  const started = run('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    inner,
  ]);

  let output = '';
  try {
    output = fs.readFileSync(report, 'utf8').replace(/^\uFEFF/, '').trim();
  } catch {
    /* the helper never finished */
  }

  if (output.startsWith('OK')) return { ok: true };
  if (output.startsWith('ERR')) return { ok: false, error: output.slice(3).trim() };

  return {
    ok: false,
    error: 'The firewall change was not approved.',
    hint:
      started.out ||
      'Windows asked for administrator rights. Approve the prompt, or run iprotate as administrator.',
  };
}

function allowRule(name, extra) {
  return `netsh advfirewall firewall add rule name="iprotate killswitch ${name}" dir=out action=allow ${extra} group="${RULE_GROUP}" enable=yes profile=any | Out-Null`;
}

function blockRule(name, program) {
  return `netsh advfirewall firewall add rule name="iprotate killswitch ${name}" dir=out action=block program="${program}" group="${RULE_GROUP}" enable=yes profile=any | Out-Null`;
}

const RESET_POLICY =
  "foreach ($p in @('domainprofile','privateprofile','publicprofile')) { netsh advfirewall set $p firewallpolicy blockinbound,allowoutbound | Out-Null }";

/** Save the current inbound/outbound policy once, so disarming can undo it. */
function saveProfileLines(restoreFile) {
  return [
    `if (-not (Test-Path ${ps(restoreFile)})) {`,
    '  $profiles = [ordered]@{}',
    `  foreach ($p in @(${PROFILES.map(ps).join(', ')})) {`,
    '    $text = (netsh advfirewall show $p firewallpolicy | Out-String)',
    "    $m = [regex]::Match($text, 'Firewall\\s+Policy\\s+(\\S+)')",
    '    if ($m.Success) { $profiles[$p] = $m.Groups[1].Value }',
    '  }',
    `  if ($profiles.Count -gt 0) { ($profiles | ConvertTo-Json) | Set-Content -Path ${ps(
      restoreFile
    )} -Encoding UTF8 }`,
    '}',
  ];
}

function restoreProfileLines(restoreFile) {
  return [
    `if (Test-Path ${ps(restoreFile)}) {`,
    `  $saved = Get-Content ${ps(restoreFile)} -Raw | ConvertFrom-Json`,
    '  $count = 0',
    '  foreach ($prop in $saved.PSObject.Properties) { netsh advfirewall set $($prop.Name) firewallpolicy $($prop.Value) | Out-Null; $count++ }',
    `  if ($count -eq 0) { ${RESET_POLICY} }`,
    `  Remove-Item ${ps(restoreFile)} -Force -ErrorAction SilentlyContinue`,
    '}',
  ];
}

/**
 * The PowerShell body for the Windows killswitch. Pure, so the two scopes can
 * be tested without touching a firewall.
 *
 * - system-wide: every profile blocks outbound; the tunnel programs are the
 *   only exceptions.
 * - per app (system-wide routing off): any leftover system-wide block is
 *   lifted, then only the selected programs get a block rule, so the rest of
 *   the machine keeps working. Windows Firewall does not filter loopback, so
 *   the app can still reach the local SOCKS tunnel.
 */
function windowsKillswitchLines({ restoreFile, programs = [], apps = [], systemWide = true }) {
  const allowed = [
    ...new Set((programs || []).filter(item => typeof item === 'string' && item.trim())),
  ];
  const blocked = [
    ...new Set((apps || []).filter(item => typeof item === 'string' && item.trim())),
  ];

  const lines = [];
  if (systemWide === false) {
    // Undo a previous system-wide arm, then remember the unchanged policy so a
    // later disarm has something harmless to restore.
    lines.push(...restoreProfileLines(restoreFile), ...saveProfileLines(restoreFile));
  } else {
    lines.push(...saveProfileLines(restoreFile));
  }

  lines.push(`netsh advfirewall firewall delete rule name=all group=${ps(RULE_GROUP)} | Out-Null`);

  if (systemWide === false) {
    lines.push(...blocked.map((program, index) => blockRule(`app ${index + 1}`, program)));
  } else {
    lines.push(
      allowRule('loopback', 'remoteip=127.0.0.1'),
      allowRule('loopback6', 'remoteip=::1'),
      allowRule('lan', 'remoteip=LocalSubnet'),
      allowRule('dns-udp', 'protocol=UDP remoteport=53'),
      allowRule('dns-tcp', 'protocol=TCP remoteport=53'),
      ...allowed.map(
        (program, index) =>
          `netsh advfirewall firewall add rule name="iprotate killswitch app ${
            index + 1
          }" dir=out action=allow program="${program}" group="${RULE_GROUP}" enable=yes profile=any | Out-Null`
      ),
      "foreach ($p in @('domainprofile', 'privateprofile', 'publicprofile')) { netsh advfirewall set $p firewallpolicy blockinbound,blockoutbound | Out-Null }"
    );
  }

  return lines;
}

function enableWindowsKillswitch({ restoreFile, programs, apps, systemWide }) {
  const lines = windowsKillswitchLines({ restoreFile, programs, apps, systemWide });

  const result = elevate(lines, 'killswitch-on');
  activeCache = { at: Date.now(), value: result.ok ? true : null };
  return result;
}

function disableWindowsKillswitch({ restoreFile }) {
  const lines = [
    `netsh advfirewall firewall delete rule name=all group=${ps(RULE_GROUP)} | Out-Null`,
    `if (Test-Path ${ps(restoreFile)}) {`,
    ...restoreProfileLines(restoreFile).slice(1, -1),
    '} else {',
    `  ${RESET_POLICY}`,
    '}',
  ];

  const result = elevate(lines, 'killswitch-off');
  activeCache = { at: Date.now(), value: result.ok ? false : null };
  return result;
}

function enableKillswitch(options = {}) {
  if (isLinux()) return linux.enableKillswitch(options);
  if (!isWindows()) return { ok: false, error: 'The killswitch needs Windows or Linux.' };

  return enableWindowsKillswitch(options);
}

function disableKillswitch(options = {}) {
  if (isLinux()) return linux.disableKillswitch();
  if (!isWindows()) return { ok: false, error: 'The killswitch needs Windows or Linux.' };

  return disableWindowsKillswitch(options);
}

/**
 * Best-effort check that our block rules are present. `null` means the answer
 * is unknown (the firewall could not be queried), so callers fall back to the
 * saved intent.
 */
function killswitchActive() {
  if (isLinux()) return linux.killswitchActive();
  if (!isWindows()) return false;
  if (Date.now() - activeCache.at < 30_000) return activeCache.value;

  const result = run('netsh', [
    'advfirewall',
    'firewall',
    'show',
    'rule',
    'name=all',
  ]);

  activeCache = {
    at: Date.now(),
    value: result.ok ? /iprotate killswitch/i.test(result.out) : null,
  };

  return activeCache.value;
}

/* ------------------------------------------------------- split by app */

/**
 * Start an app outside the tunnel. Linux has no executable-path firewall
 * match, so the app is put in its own cgroup that the ruleset allows.
 * Windows allows the program path directly and needs no launch.
 */
function launchOutsideTunnel(program, options = {}) {
  if (isLinux()) return linux.launchOutsideTunnel(program, options);

  return {
    ok: false,
    error: isWindows()
      ? 'On Windows the app is allowed directly; nothing to launch.'
      : 'Launching outside the tunnel is only needed on Linux.',
  };
}

function listBypassCgroups(unitsFile) {
  return isLinux() ? linux.listBypassCgroups(unitsFile) : [];
}

/**
 * Cgroups of running processes that must keep network access (Tor).
 * See protection-linux.js: without this, arming the killswitch cuts the tunnel.
 */
function listPidCgroups(pids) {
  return isLinux() ? linux.listPidCgroups(pids) : [];
}

module.exports = {
  isWindows,
  isLinux,
  supported,
  isAvailable,
  isAdmin,
  cleanSite,
  buildPac,
  PAC_PORTS,
  readAutoconfig,
  applyProxyAutoconfig,
  clearProxyAutoconfig,
  restoreAutoconfig,
  windowsKillswitchLines,
  enableKillswitch,
  disableKillswitch,
  killswitchActive,
  launchOutsideTunnel,
  listBypassCgroups,
  listPidCgroups,
};
