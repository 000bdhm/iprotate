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

const PROGRAM_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.msc']);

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

module.exports = {
  PROGRAM_EXTENSIONS,
  isProgram,
  isShortcut,
  samePath,
  resolveProgram,
  resolvePrograms,
  scanStartMenu,
  parseRunning,
  listRunning,
  encodeScript,
};
