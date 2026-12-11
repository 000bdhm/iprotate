'use strict';

/**
 * Killswitch and split tunneling for the Linux desktop.
 *
 * The gateway is a local SOCKS endpoint, so "nothing leaks" means: an nftables
 * output chain drops every packet except loopback, the LAN, DNS, the tunnel
 * port and the apps the user lets out. With system-wide routing off the chain
 * only filters the selected app cgroups instead of the whole machine.
 *
 * Three limits are worth stating up front, because they shape the code:
 *   - Linux firewalls cannot match an executable path, so a bypass app is put
 *     in its own cgroup (a systemd user scope) and the firewall allows that
 *     cgroup. The app must be started from iprotate.
 *   - Firewall rules need root, so every change runs once through `pkexec` and
 *     reports through a small result file, like the Windows helper.
 *   - Only desktops that follow the GNOME proxy settings use the PAC file.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const pac = require('./pac');
const pacServer = require('./pac-server');

const TABLE = 'iprotate';
const TUNNEL_PORT_DEFAULT = 9050;
const LAN_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];
const CGROUP_ROOT = '/sys/fs/cgroup/cgroup.controllers';
const RESULT_DIR = path.join(os.tmpdir(), 'iprotate-protection');

let activeCache = { at: 0, value: null };

function isLinux() {
  return process.platform === 'linux';
}

function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
  });
  return {
    ok: !result.error && result.status === 0,
    out: `${result.stdout || ''}${result.stderr || ''}`.trim(),
    error: result.error || null,
  };
}

// Probing for a tool is cheap but not free, and the state poll runs often.
const commandCache = new Map();

function commandWorks(command) {
  if (!command) return false;
  if (commandCache.has(command)) return commandCache.get(command);

  const works = run(command, ['--version']).ok;
  commandCache.set(command, works);
  return works;
}

function hasNft() {
  return commandWorks('nft');
}

function hasPkexec() {
  return commandWorks('pkexec');
}

function hasCgroupV2() {
  try {
    return fs.existsSync(CGROUP_ROOT);
  } catch {
    return false;
  }
}

/** Everything the killswitch needs on this machine. */
function isAvailable() {
  return isLinux() && hasNft() && hasPkexec() && hasCgroupV2();
}

/**
 * The killswitch can run either as root or through a pkexec prompt. `admin`
 * therefore means "we can obtain the rights", not "we already have them".
 */
function isAdmin() {
  if (!isLinux()) return false;
  if (typeof process.getuid === 'function' && process.getuid() === 0) return true;
  return hasPkexec();
}

/* ------------------------------------------------------------ firewall */

function safeCgroupPath(value) {
  const clean = String(value || '').replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_./@:-]+$/.test(clean) ? clean : null;
}

/**
 * The ruleset as nftables text. Pure, so it can be tested without root.
 *
 * `systemWide` (the default) drops everything and allows the tunnel paths.
 * With system-wide routing off, only the selected app cgroups are filtered:
 * the base chain accepts as before, and each app jumps into its own chain that
 * keeps loopback, LAN, DNS and the local tunnel port open and drops the rest.
 */
function buildRuleset({
  port = TUNNEL_PORT_DEFAULT,
  uid = null,
  cgroups = [],
  appCgroups = [],
  systemWide = true,
} = {}) {
  const listenPort = Number(port) || TUNNEL_PORT_DEFAULT;

  const cgroupRule = entry => {
    if (!entry || typeof entry !== 'object') return null;

    const cgroup = safeCgroupPath(entry.path);
    if (!cgroup) return null;

    const level = Number(entry.level) || cgroup.split('/').filter(Boolean).length;
    return { cgroup, level };
  };

  if (systemWide === false) {
    const apps = (Array.isArray(appCgroups) ? appCgroups : []).map(cgroupRule).filter(Boolean);

    const lines = [
      `table inet ${TABLE} {`,
      '  chain output {',
      '    type filter hook output priority 0; policy accept;',
      ...apps.map(
        (rule, index) =>
          `    socket cgroupv2 level ${rule.level} "${rule.cgroup}" jump app${index + 1}`
      ),
      '  }',
    ];

    for (let index = 1; index <= apps.length; index += 1) {
      lines.push(
        `  chain app${index} {`,
        '    oifname "lo" accept',
        '    ip daddr 127.0.0.0/8 accept',
        '    ip6 daddr ::1 accept',
        `    ip daddr { ${LAN_V4.join(', ')} } accept`,
        '    udp dport 53 accept',
        '    tcp dport 53 accept',
        '    ct state established,related accept',
        '    drop',
        '  }'
      );
    }

    lines.push('}', '');
    return lines.join('\n');
  }

  const lines = [
    `table inet ${TABLE} {`,
    '  chain output {',
    '    type filter hook output priority 0; policy drop;',
    '    oifname "lo" accept',
    '    ip daddr 127.0.0.0/8 accept',
    '    ip6 daddr ::1 accept',
    `    ip daddr { ${LAN_V4.join(', ')} } accept`,
    '    udp dport 53 accept',
    '    tcp dport 53 accept',
    '    ct state established,related accept',
  ];

  // The tunnel itself: the app's own user may reach the local SOCKS port.
  if (Number.isInteger(uid) && uid >= 0) {
    lines.push(`    meta skuid ${uid} tcp dport ${listenPort} accept`);
    lines.push(`    meta skuid ${uid} udp dport ${listenPort} accept`);
  } else {
    lines.push(`    tcp dport ${listenPort} accept`);
  }

  for (const entry of Array.isArray(cgroups) ? cgroups : []) {
    const rule = cgroupRule(entry);
    if (!rule) continue;

    lines.push(`    socket cgroupv2 level ${rule.level} "${rule.cgroup}" accept`);
  }

  lines.push('  }', '}', '');

  return lines.join('\n');
}

/** Absolute path of nft, so pkexec never has to search PATH for it. */
function nftPath() {
  const result = spawnSync('sh', ['-c', 'command -v nft'], { encoding: 'utf8', windowsHide: true });
  const found = String(result.stdout || '').trim();
  return found.startsWith('/') ? found : null;
}

/**
 * Run nft as root through pkexec. The password prompt is the polkit agent's
 * job; the deb build ships a policy so the prompt explains what it is for.
 */
function elevatedNft(args) {
  const binary = nftPath();
  if (!binary) {
    return {
      ok: false,
      error: 'nftables was not found, so the firewall cannot be changed.',
      hint: 'Install nftables (for example: sudo apt install nftables).',
    };
  }

  const result = spawnSync('pkexec', [binary, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  });

  const detail = `${result.stderr || ''}${result.stdout || ''}`.trim();
  if (!result.error && result.status === 0) return { ok: true, detail };

  if (/not authorized|dismissed|authentication|not permitted to gain/i.test(detail)) {
    return {
      ok: false,
      detail,
      error: 'The firewall change was not approved.',
      hint: detail || 'Approve the administrator prompt, or run iprotate as root.',
    };
  }

  return {
    ok: false,
    detail,
    error: detail || 'nftables refused the ruleset.',
    hint: result.error ? result.error.message : null,
  };
}

function enableKillswitch({
  port = TUNNEL_PORT_DEFAULT,
  uid = null,
  cgroups = [],
  appCgroups = [],
  systemWide = true,
} = {}) {
  if (!isLinux()) return { ok: false, error: 'The Linux killswitch needs Linux.' };
  if (!hasNft()) {
    return {
      ok: false,
      error: 'nftables was not found, so the killswitch cannot be armed.',
      hint: 'Install nftables (for example: sudo apt install nftables).',
    };
  }
  if (!hasPkexec()) {
    return {
      ok: false,
      error: 'pkexec was not found, so the killswitch cannot ask for administrator rights.',
      hint: 'Install polkit, or start iprotate as root.',
    };
  }

  fs.mkdirSync(RESULT_DIR, { recursive: true });

  const rulesFile = path.join(RESULT_DIR, 'killswitch.nft');
  fs.writeFileSync(
    rulesFile,
    buildRuleset({ port, uid, cgroups, appCgroups, systemWide }),
    'utf8'
  );

  let result = elevatedNft(['-f', rulesFile]);

  // A crash can leave the table behind. Replace it, then apply once more.
  if (!result.ok && /exist/i.test(result.detail || '')) {
    elevatedNft(['delete', 'table', 'inet', TABLE]);
    result = elevatedNft(['-f', rulesFile]);
  }

  activeCache = { at: Date.now(), value: result.ok ? true : null };
  return result.ok ? { ok: true } : { ok: false, error: result.error, hint: result.hint };
}

function disableKillswitch() {
  if (!isLinux()) return { ok: false, error: 'The Linux killswitch needs Linux.' };

  const result = elevatedNft(['delete', 'table', 'inet', TABLE]);

  // An absent table means the firewall is already open again.
  if (!result.ok && /no such file|does not exist|could not process/i.test(result.detail || '')) {
    activeCache = { at: Date.now(), value: false };
    return { ok: true };
  }

  activeCache = { at: Date.now(), value: result.ok ? false : null };
  return result.ok ? { ok: true } : { ok: false, error: result.error, hint: result.hint };
}

/**
 * Read-only check: true when our table exists, null when the answer cannot be
 * read without root (the caller then falls back to the saved intent).
 */
function killswitchActive() {
  if (!isLinux()) return false;
  if (Date.now() - activeCache.at < 30_000) return activeCache.value;

  const result = run('nft', ['list', 'table', 'inet', TABLE]);

  if (result.ok) {
    activeCache = { at: Date.now(), value: true };
    return true;
  }

  activeCache = {
    at: Date.now(),
    value: /permitted|not allowed/i.test(result.out) ? null : false,
  };

  return activeCache.value;
}

/* ---------------------------------------------------------------- gnome */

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

  return value.replace(/^'(.*)'$/, '$1');
}

function setGnomeProxy(values) {
  let ok = true;
  for (const [schema, key, value] of values) {
    ok = gsettings(['set', schema, key, value]) !== null && ok;
  }
  return ok;
}

function readAutoconfig() {
  if (!isLinux()) return null;

  const url = gsettingsGet('org.gnome.system.proxy', 'autoconfig-url');
  return url || null;
}

async function applyProxyAutoconfig({ port, mode, sites }) {
  if (!isLinux()) return { ok: false, error: 'Split tunneling needs Linux here.' };
  if (!hasGsettings()) {
    return {
      ok: false,
      error: 'Split tunneling by site needs a GNOME desktop (gsettings).',
      hint: 'Other desktops need the proxy set by hand.',
    };
  }

  const listen = await pacServer.serve(pac.buildPac({ port, mode, sites }));
  if (!listen) {
    return { ok: false, error: 'Could not start the local split-tunnel config server.' };
  }

  const url = pacServer.url();
  const updated = setGnomeProxy([
    ['org.gnome.system.proxy', 'mode', 'auto'],
    ['org.gnome.system.proxy', 'autoconfig-url', url],
  ]);

  if (!updated) {
    return { ok: false, error: 'Could not write the GNOME proxy settings.' };
  }

  return { ok: true, url };
}

function clearProxyAutoconfig() {
  if (!isLinux()) return { ok: true };

  pacServer.close();

  if (hasGsettings()) {
    setGnomeProxy([
      ['org.gnome.system.proxy', 'autoconfig-url', ''],
      ['org.gnome.system.proxy', 'mode', 'none'],
    ]);
  }

  return { ok: true };
}

/** Put back the PAC URL (or none) that existed before this session. */
function restoreAutoconfig(url) {
  if (!isLinux()) return { ok: false, error: 'The Linux autoconfig restore needs Linux.' };
  if (!hasGsettings()) return { ok: false, error: 'gsettings was not found.' };

  if (!url) {
    const ok = setGnomeProxy([
      ['org.gnome.system.proxy', 'autoconfig-url', ''],
      ['org.gnome.system.proxy', 'mode', 'none'],
    ]);
    return ok ? { ok: true } : { ok: false, error: 'Could not clear the GNOME proxy settings.' };
  }

  const ok = setGnomeProxy([
    ['org.gnome.system.proxy', 'mode', 'auto'],
    ['org.gnome.system.proxy', 'autoconfig-url', url],
  ]);

  return ok ? { ok: true } : { ok: false, error: 'Could not restore the GNOME proxy settings.' };
}

/* ------------------------------------------------------- split by app */

function slug(value) {
  return (
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'app'
  );
}

function readUnits(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed && parsed.units) ? parsed.units.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function saveUnits(file, units) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ units }, null, 2), 'utf8');
  } catch {
    /* the exception list is best effort */
  }
}

/**
 * Start a program in its own systemd user scope, so the firewall can allow
 * that cgroup while everything else stays blocked. Linux has no way to match
 * an executable path in nftables, so this launch is what creates the exception.
 */
function launchOutsideTunnel(program, { unitsFile } = {}) {
  if (!isLinux()) {
    return { ok: false, error: 'Launching outside the tunnel is only needed on Linux.' };
  }
  if (typeof program !== 'string' || !program.trim()) {
    return { ok: false, error: 'No app given.' };
  }

  const target = program.trim();
  if (!path.isAbsolute(target)) {
    return { ok: false, error: `${target} is not a full path to an app.` };
  }

  try {
    if (!fs.statSync(target).isFile()) return { ok: false, error: `${target} is not a file.` };
  } catch {
    return { ok: false, error: `${target} was not found.` };
  }

  if (!commandWorks('systemd-run')) {
    return {
      ok: false,
      error: 'systemd-run was not found, so the app cannot be started in its own scope.',
      hint: 'Split tunneling by app needs a systemd user session.',
    };
  }

  const unit = `iprotate-bypass-${slug(path.basename(target))}`;

  try {
    const child = spawn(
      'systemd-run',
      ['--user', '--scope', '--collect', `--unit=${unit}`, '--', target],
      { detached: true, stdio: 'ignore' }
    );
    child.unref();
  } catch (err) {
    return { ok: false, error: err.message || 'Could not start the app.' };
  }

  if (unitsFile) {
    const units = readUnits(unitsFile);
    if (!units.includes(unit)) saveUnits(unitsFile, [...units, unit].slice(-40));
  }

  return { ok: true, unit };
}

function unitCgroup(unit) {
  const result = spawnSync(
    'systemctl',
    ['--user', 'show', '-p', 'ControlGroup', '--value', unit],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 }
  );

  if (result.error || result.status !== 0) return null;

  const value = String(result.stdout || '').trim();
  const cgroup = safeCgroupPath(value);
  return cgroup || null;
}

/**
 * Read one process's cgroup from /proc. Only the cgroup v2 line ("0::/path")
 * is understood; the v1 format has no single path to match.
 */
function parseCgroupLine(text) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const parts = line.split(':');
    if (parts.length < 3) continue;
    if (parts[0] !== '0' || parts[1] !== '') continue;

    return safeCgroupPath(parts.slice(2).join(':'));
  }

  return null;
}

function pidCgroup(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return null;

  try {
    return parseCgroupLine(fs.readFileSync(`/proc/${Number(pid)}/cgroup`, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The cgroups of given processes, e.g. Tor. Tor must reach its relays, so its
 * cgroup is allowed like a bypass app; otherwise arming the killswitch cuts
 * the tunnel it is meant to protect.
 */
function listPidCgroups(pids = []) {
  if (!isLinux()) return [];

  const cgroups = [];
  for (const pid of pids) {
    const cgroup = pidCgroup(pid);
    if (!cgroup) continue;

    cgroups.push({ path: cgroup, level: cgroup.split('/').filter(Boolean).length, pid: Number(pid) });
  }

  return cgroups;
}

/** The cgroups to allow, from the apps launched outside the tunnel. */
function listBypassCgroups(unitsFile) {
  if (!isLinux() || !unitsFile) return [];

  const cgroups = [];
  for (const unit of readUnits(unitsFile)) {
    const cgroup = unitCgroup(unit);
    if (!cgroup) continue;

    cgroups.push({ path: cgroup, level: cgroup.split('/').filter(Boolean).length, unit });
  }

  return cgroups;
}

module.exports = {
  TABLE,
  isLinux,
  hasNft,
  hasPkexec,
  hasCgroupV2,
  isAvailable,
  isAdmin,
  buildRuleset,
  enableKillswitch,
  disableKillswitch,
  killswitchActive,
  readAutoconfig,
  applyProxyAutoconfig,
  clearProxyAutoconfig,
  restoreAutoconfig,
  launchOutsideTunnel,
  listBypassCgroups,
  unitCgroup,
  parseCgroupLine,
  pidCgroup,
  listPidCgroups,
};
