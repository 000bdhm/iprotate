'use strict';

/**
 * Killswitch and split tunneling for the desktop app.
 *
 * The gateway is a local SOCKS endpoint, so "nothing leaks" means: Windows
 * Firewall blocks every outbound packet except loopback, the LAN, DNS and the
 * programs that carry the tunnel. Split tunneling is expressed in two ways:
 *   - apps get a firewall exception, so they keep going out directly
 *   - websites get a PAC file, so the system proxy routes only the chosen
 *     sites through the tunnel (or everything except them)
 *
 * Firewall changes need administrator rights, so each change runs once in an
 * elevated PowerShell helper and reports through a small result file.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const RULE_GROUP = 'iprotate killswitch';
const INTERNET_SETTINGS =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const PROFILES = ['domainprofile', 'privateprofile', 'publicprofile'];
const PAC_PORTS = [38999, 39000, 39001, 39002, 39003];

let pacServer = null;
let pacPort = null;
let pacBody = '';
let activeCache = { at: 0, value: null };

function isWindows() {
  return process.platform === 'win32';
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

/**
 * Reduce a site the user typed to a bare host: "https://Example.com/x" and
 * "*.example.com" both become "example.com".
 */
function cleanSite(site) {
  let value = String(site || '').trim().toLowerCase();
  if (!value) return '';

  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.replace(/[/?#].*$/, '');
  value = value.replace(/:\d+$/, '');
  value = value.replace(/^\*?\./, '');
  value = value.replace(/[^a-z0-9.*_-]/g, '');

  return value === '*' ? '' : value;
}

function buildPac({ port, mode, sites }) {
  const proxy = `SOCKS5 127.0.0.1:${port}`;
  const matched = mode === 'include' ? proxy : 'DIRECT';
  const fallback = mode === 'include' ? 'DIRECT' : proxy;

  const hosts = (sites || []).map(cleanSite).filter(Boolean);
  const rules = hosts.map(
    host =>
      `  if (host === ${JSON.stringify(host)} || shExpMatch(host, ${JSON.stringify(
        `*.${host}`
      )})) return ${JSON.stringify(matched)};`
  );

  return [
    '// iprotate split tunneling - generated automatically, edits are lost',
    'function FindProxyForURL(url, host) {',
    "  if (host === 'localhost' || isPlainHostName(host)) return 'DIRECT';",
    "  if (shExpMatch(host, '127.*') || shExpMatch(host, '10.*') || shExpMatch(host, '192.168.*') || shExpMatch(host, '172.1[6-9].*') || shExpMatch(host, '172.2[0-9].*') || shExpMatch(host, '172.3[01].*')) return 'DIRECT';",
    "  if (/(^|\\.)(local|lan|internal)$/.test(host)) return 'DIRECT';",
    ...rules,
    `  return '${fallback}';`,
    '}',
    '',
  ].join('\n');
}

async function ensurePacServer() {
  if (pacServer && pacPort) return pacPort;

  for (const port of PAC_PORTS) {
    const started = await new Promise(resolve => {
      const server = http.createServer((_request, response) => {
        response.writeHead(200, {
          'content-type': 'application/x-ns-proxy-autoconfig',
          'cache-control': 'no-store',
        });
        response.end(pacBody);
      });

      server.once('error', () => {
        try {
          server.close();
        } catch {
          /* it never listened */
        }
        resolve(null);
      });

      server.listen(port, '127.0.0.1', () => resolve(server));
    });

    if (started) {
      pacServer = started;
      pacPort = port;
      return port;
    }
  }

  return null;
}

function readAutoconfig() {
  if (!isWindows()) return null;
  return regGet('AutoConfigURL');
}

/**
 * Point Windows at our PAC file instead of a single proxy endpoint.
 * Returns the url the system will fetch.
 */
async function applyProxyAutoconfig({ port, mode, sites }) {
  if (!isWindows()) return { ok: false, error: 'Split tunneling needs Windows.' };

  pacBody = buildPac({ port, mode, sites });

  const listen = await ensurePacServer();
  if (!listen) {
    return { ok: false, error: 'Could not start the local split-tunnel config server.' };
  }

  const url = `http://127.0.0.1:${listen}/iprotate.pac`;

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
  if (!isWindows()) return { ok: true };

  regDelete('AutoConfigURL');
  if (pacServer) {
    try {
      pacServer.close();
    } catch {
      /* already closed */
    }
    pacServer = null;
    pacPort = null;
  }

  return { ok: true };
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

function enableKillswitch({ restoreFile, programs }) {
  if (!isWindows()) return { ok: false, error: 'The killswitch is only available on Windows.' };

  const allowed = [
    ...new Set((programs || []).filter(item => typeof item === 'string' && item.trim())),
  ];

  const lines = [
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
    `netsh advfirewall firewall delete rule name=all group=${ps(RULE_GROUP)} | Out-Null`,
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
    "foreach ($p in @('domainprofile', 'privateprofile', 'publicprofile')) { netsh advfirewall set $p firewallpolicy blockinbound,blockoutbound | Out-Null }",
  ];

  const result = elevate(lines, 'killswitch-on');
  activeCache = { at: Date.now(), value: result.ok ? true : null };
  return result;
}

function disableKillswitch({ restoreFile }) {
  if (!isWindows()) return { ok: false, error: 'The killswitch is only available on Windows.' };

  const resetPolicy =
    "foreach ($p in @('domainprofile','privateprofile','publicprofile')) { netsh advfirewall set $p firewallpolicy blockinbound,allowoutbound | Out-Null }";

  const lines = [
    `netsh advfirewall firewall delete rule name=all group=${ps(RULE_GROUP)} | Out-Null`,
    `if (Test-Path ${ps(restoreFile)}) {`,
    `  $saved = Get-Content ${ps(restoreFile)} -Raw | ConvertFrom-Json`,
    '  $count = 0',
    '  foreach ($prop in $saved.PSObject.Properties) { netsh advfirewall set $($prop.Name) firewallpolicy $($prop.Value) | Out-Null; $count++ }',
    `  if ($count -eq 0) { ${resetPolicy} }`,
    `  Remove-Item ${ps(restoreFile)} -Force -ErrorAction SilentlyContinue`,
    '} else {',
    `  ${resetPolicy}`,
    '}',
  ];

  const result = elevate(lines, 'killswitch-off');
  activeCache = { at: Date.now(), value: result.ok ? false : null };
  return result;
}

/**
 * Best-effort check that our block rules are present. `null` means the answer
 * is unknown (netsh could not be queried), so callers fall back to intent.
 */
function killswitchActive() {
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

module.exports = {
  isWindows,
  isAdmin,
  cleanSite,
  buildPac,
  readAutoconfig,
  applyProxyAutoconfig,
  clearProxyAutoconfig,
  enableKillswitch,
  disableKillswitch,
  killswitchActive,
};
