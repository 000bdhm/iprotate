'use strict';

/**
 * Finding programs to add to the split-tunnel list.
 *
 * Three sources feed the picker so nobody has to hunt for an .exe:
 *   - running apps   (processes that own a visible window)
 *   - installed apps (Start Menu shortcuts, resolved to their target)
 *   - dropped files  (an .exe, or a .lnk shortcut that points at one)
 *
 * Everything that touches the system is passed in, so the logic can be tested
 * on any platform.
 */

const nodePath = require('node:path');
const os = require('node:os');

const PROGRAM_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.msc']);
const DESKTOP_EXTENSION = '.desktop';

// Start Menu folders are full of shortcuts that are not apps.
const NOISE_NAME = /uninstall|readme|release notes|licen[cs]e|documentation|\bhelp\b|website|support|manual|changelog|what'?s new/i;

const MAX_DEPTH = 4;

function isProgram(file, pathModule = nodePath) {
  return typeof file === 'string' && PROGRAM_EXTENSIONS.has(pathModule.extname(file).toLowerCase());
}

function isShortcut(file, pathModule = nodePath) {
  return typeof file === 'string' && pathModule.extname(file).toLowerCase() === '.lnk';
}

/** Windows paths are case-insensitive, so compare them that way. */
function samePath(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function dedupe(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const key = entry.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

function byName(a, b) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

/**
 * Turn one thing the user gave us (an .exe or a .lnk) into the program path
 * to allow. Returns null when it is not something we can allow.
 */
function resolveProgram(file, { fs, path = nodePath, readShortcut }) {
  if (typeof file !== 'string' || !file.trim()) return null;

  let target = file.trim();
  if (isShortcut(target, path)) {
    try {
      target = (readShortcut(target) || '').trim();
    } catch {
      return null;
    }
  }

  if (!target || !isProgram(target, path)) return null;

  try {
    if (!fs.existsSync(target)) return null;
  } catch {
    return null;
  }

  return target;
}

/** Resolve a batch of dropped or picked paths. */
function resolvePrograms(files, deps) {
  const found = new Map();
  let skipped = 0;

  for (const file of files || []) {
    const program = resolveProgram(file, deps);
    if (program) found.set(program.toLowerCase(), program);
    else skipped += 1;
  }

  const apps = [...found.values()];

  return { apps, skipped };
}

function walk(dir, deps, depth, found) {
  const { fs, path = nodePath } = deps;
  if (depth > MAX_DEPTH) return;

  let items;
  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const item of items) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, deps, depth + 1, found);
    else if (isShortcut(item.name, path)) found.push(full);
  }
}

/**
 * List the apps in the Start Menu folders as { name, path }, where name is
 * the shortcut's label and path is the program it launches.
 */
function scanStartMenu(deps) {
  const { dirs = [], path = nodePath } = deps;
  const shortcuts = [];
  for (const dir of dirs) walk(dir, deps, 0, shortcuts);

  const entries = [];
  for (const shortcut of shortcuts) {
    const name = path.basename(shortcut, path.extname(shortcut));
    if (NOISE_NAME.test(name)) continue;

    const program = resolveProgram(shortcut, deps);
    if (!program) continue;

    entries.push({ name, path: program });
  }

  return dedupe(entries).sort(byName);
}

/* ------------------------------------------------------------ running */

const RUNNING_SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$win = $env:windir + "\\*"',
  'Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -and ($_.Path -notlike $win) } |',
  '  ForEach-Object {',
  '    $label = $null',
  '    try { $label = $_.MainModule.FileVersionInfo.FileDescription } catch {}',
  '    if (-not $label) { $label = $_.ProcessName }',
  '    [pscustomobject]@{ name = $label; path = $_.Path }',
  '  } | ConvertTo-Json -Compress',
].join('\n');

/** PowerShell wants -EncodedCommand as base64 of UTF-16LE, which dodges all quoting. */
function encodeScript(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function parseRunning(output, exclude = []) {
  const text = String(output || '').trim();
  if (!text) return [];

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }

  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const skip = new Set(exclude.map(item => String(item).toLowerCase()));

  const entries = rows
    .filter(row => row && typeof row.path === 'string' && isProgram(row.path))
    .filter(row => !skip.has(row.path.toLowerCase()))
    .map(row => ({
      name: String(row.name || nodePath.basename(row.path, nodePath.extname(row.path))).trim(),
      path: row.path,
    }));

  return dedupe(entries).sort(byName);
}

/**
 * Programs that currently have a window open. `execFile` is the promisified
 * child_process.execFile; failures resolve to an empty list, because the
 * installed list and Browse still work without it.
 */
async function listRunning(execFile, { exclude = [] } = {}) {
  try {
    const { stdout } = await execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeScript(RUNNING_SCRIPT)],
      { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }
    );
    return parseRunning(stdout, exclude);
  } catch {
    return [];
  }
}

/* ---------------------------------------------------------------- linux */

const DESKTOP_NOISE = /^(uninstall|readme|release notes|licen[cs]e|documentation|manual|changelog)/i;
const FIELD_CODES = /%[fFuUdDnNickvm%]/g;

function isDesktopEntry(file, pathModule = nodePath) {
  return typeof file === 'string' && pathModule.extname(file).toLowerCase() === DESKTOP_EXTENSION;
}

/**
 * Split an `.desktop` Exec line into arguments. Field codes such as `%U` are
 * removed, and quoted arguments keep their spaces.
 */
function parseDesktopExec(execLine) {
  const cleaned = String(execLine || '').replace(FIELD_CODES, ' ').trim();
  if (!cleaned) return [];

  const argv = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;

  while ((match = pattern.exec(cleaned)) !== null) {
    const value = match[1] !== undefined ? match[1] : match[2] !== undefined ? match[2] : match[3];
    if (value) argv.push(value);
  }

  return argv;
}

/** Read the [Desktop Entry] section of a .desktop file. */
function parseDesktopFile(text) {
  const fields = {};
  let inEntry = true;

  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('[')) {
      inEntry = line.trim() === '[Desktop Entry]';
      continue;
    }
    if (!inEntry) continue;

    const index = line.indexOf('=');
    if (index <= 0) continue;
    fields[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }

  return {
    name: fields.Name || '',
    exec: fields.Exec || '',
    hidden: fields.Hidden === 'true',
    noDisplay: fields.NoDisplay === 'true',
  };
}

/**
 * Turn an Exec argument list into the program to allow. Handles `env VAR=1
 * cmd`, bare command names on PATH and Flatpak app ids.
 */
function resolveExecutable(argv, deps) {
  if (!Array.isArray(argv) || argv.length === 0) return null;

  const { fs, path = nodePath, pathDirs = [] } = deps;
  const isFile = candidate => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  };

  let command = argv[0];

  // `env VAR=1 cmd` is a common way to start a GUI app.
  if (path.basename(command) === 'env') {
    let index = 1;
    while (index < argv.length && argv[index].includes('=')) index += 1;
    if (index >= argv.length) return null;
    command = argv[index];
  }

  // A Flatpak entry runs `flatpak run <app-id>`; the exported wrapper is the
  // program that owns the process, so prefer it when it exists.
  if (path.basename(command) === 'flatpak' && argv.includes('run')) {
    const id = argv[argv.indexOf('run') + 1];
    if (id) {
      for (const base of [
        '/var/lib/flatpak/exports/bin',
        path.join(os.homedir(), '.local', 'share', 'flatpak', 'exports', 'bin'),
      ]) {
        const wrapper = path.join(base, id);
        if (isFile(wrapper)) return wrapper;
      }
    }
  }

  if (command.includes('/')) return isFile(command) ? command : null;

  for (const dir of pathDirs) {
    const candidate = path.join(dir, command);
    if (isFile(candidate)) return candidate;
  }

  return null;
}

function readLinuxDesktop(file, deps) {
  const { fs, path = nodePath } = deps;

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }

  const entry = parseDesktopFile(text);
  if (entry.hidden || entry.noDisplay) return null;

  const program = resolveExecutable(parseDesktopExec(entry.exec), deps);
  if (!program) return null;

  const name = (entry.name || path.basename(file, path.extname(file))).trim();
  return { name, path: program };
}

function desktopFiles(dir, deps, depth, found) {
  const { fs, path = nodePath } = deps;
  if (depth > 2) return;

  let items;
  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const item of items) {
    if (item.name.startsWith('.')) continue;

    const full = path.join(dir, item.name);
    if (item.isDirectory()) desktopFiles(full, deps, depth + 1, found);
    else if (isDesktopEntry(item.name, path)) found.push(full);
  }
}

/**
 * List the apps in the system, user and Flatpak application folders as
 * { name, path }, where path is the program the entry launches.
 */
function scanDesktopDirs(deps) {
  const { fs, path = nodePath, dirs = [] } = deps;
  const entries = [];

  for (const dir of dirs) {
    const files = [];
    desktopFiles(dir, deps, 0, files);

    for (const file of files) {
      if (DESKTOP_NOISE.test(path.basename(file))) continue;

      const entry = readLinuxDesktop(file, deps);
      if (entry) entries.push(entry);
    }
  }

  return dedupe(entries).sort(byName);
}

/** Resolve a dropped path on Linux: a .desktop file or an executable. */
function resolveLinuxProgram(file, deps) {
  const { fs, path = nodePath } = deps;
  if (typeof file !== 'string' || !file.trim()) return null;

  const target = file.trim();
  if (isDesktopEntry(target, path)) {
    const entry = readLinuxDesktop(target, deps);
    return entry ? entry.path : null;
  }

  try {
    if (!fs.statSync(target).isFile()) return null;
  } catch {
    return null;
  }

  return target;
}

function resolveLinuxPrograms(files, deps) {
  const found = new Map();
  let skipped = 0;

  for (const file of files || []) {
    const program = resolveLinuxProgram(file, deps);
    if (program) found.set(program, program);
    else skipped += 1;
  }

  return { apps: [...found.values()], skipped };
}

/**
 * Programs that own a graphical session right now. A process counts as a GUI
 * app when its environment has DISPLAY or WAYLAND_DISPLAY.
 */
function listRunningLinux({ fs, exclude = [] } = {}) {
  let processes;
  try {
    processes = fs.readdirSync('/proc');
  } catch {
    return [];
  }

  const skip = new Set(exclude.map(item => String(item).toLowerCase()));
  const entries = [];

  for (const entry of processes) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue;

    let executable;
    try {
      executable = fs.readlinkSync(`/proc/${entry}/exe`);
    } catch {
      continue;
    }

    if (!executable || executable.endsWith(' (deleted)')) continue;

    let environ = '';
    try {
      environ = fs.readFileSync(`/proc/${entry}/environ`, 'utf8');
    } catch {
      continue;
    }

    if (!environ.includes('DISPLAY=') && !environ.includes('WAYLAND_DISPLAY=')) continue;
    if (skip.has(executable.toLowerCase())) continue;

    const base = executable.split('/').pop() || '';
    if (!base || /^(electron|node|iprotate)(\s|$)/.test(base)) continue;

    entries.push({ name: base.replace(/\.(bin|AppImage)$/i, ''), path: executable });
  }

  return dedupe(entries).sort(byName);
}

module.exports = {
  PROGRAM_EXTENSIONS,
  DESKTOP_EXTENSION,
  isProgram,
  isShortcut,
  isDesktopEntry,
  samePath,
  resolveProgram,
  resolvePrograms,
  scanStartMenu,
  parseRunning,
  listRunning,
  encodeScript,
  parseDesktopExec,
  parseDesktopFile,
  resolveExecutable,
  scanDesktopDirs,
  resolveLinuxProgram,
  resolveLinuxPrograms,
  listRunningLinux,
};
