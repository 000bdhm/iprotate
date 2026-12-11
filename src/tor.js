'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const BIN_DIR = path.join(PROJECT_ROOT, '.tor-bin');
const TOR_EXE = path.join(BIN_DIR, process.platform === 'win32' ? 'tor.exe' : 'tor');
const TORRC = path.join(BIN_DIR, 'torrc');
const DATA_DIR = path.join(PROJECT_ROOT, '.tor-data');
const LOG_FILE = path.join(DATA_DIR, 'tor.log');
const PID_FILE = path.join(DATA_DIR, 'tor.pid');

const DEFAULT_PORT = 9050;
const BOOTSTRAP_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 750;

const IS_WINDOWS = process.platform === 'win32';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class TorError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'TorError';
    this.hint = hint;
  }
}

function isExecutable(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    if (IS_WINDOWS) return true;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Look for a `tor` binary on PATH (Linux and macOS). */
function findOnPath() {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);

  for (const dir of dirs) {
    const candidate = path.join(dir, IS_WINDOWS ? 'tor.exe' : 'tor');
    if (isExecutable(candidate)) return candidate;
  }

  return null;
}

/**
 * The Tor binary to run: the bundled copy first, then one installed by the
 * system (for example `sudo apt install tor`).
 */
function findTorBinary() {
  if (isExecutable(TOR_EXE)) return TOR_EXE;
  return findOnPath();
}

function isInstalled() {
  return findTorBinary() !== null;
}

function installHint() {
  if (IS_WINDOWS) {
    return 'Run scripts\\setup.bat to install Tor, or place tor.exe (with its DLLs) in .tor-bin\\.';
  }
  return 'Install Tor with your package manager (for example: sudo apt install tor), or place a tor binary in .tor-bin/.';
}

/* ------------------------------------------------------- listening process */

function readTextFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Linux: find the socket inode that listens on the port, then the process that
 * owns it. Reading /proc avoids shell utilities that may not be installed.
 */
function linuxListeningPid(port) {
  const inodes = new Set();

  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const content = readTextFile(file);
    if (!content) continue;

    for (const row of content.split('\n').slice(1)) {
      const columns = row.trim().split(/\s+/);
      if (columns.length < 10) continue;

      const local = columns[1];
      const state = columns[3];
      const inode = columns[9];
      if (state !== '0A') continue; // 0A = LISTEN

      const localPort = Number.parseInt(local.slice(local.lastIndexOf(':') + 1), 16);
      if (localPort === Number(port)) inodes.add(inode);
    }
  }

  if (inodes.size === 0) return null;

  let processes = [];
  try {
    processes = fs.readdirSync('/proc');
  } catch {
    return null;
  }

  for (const entry of processes) {
    if (!/^\d+$/.test(entry)) continue;

    let fds;
    try {
      fds = fs.readdirSync(`/proc/${entry}/fd`);
    } catch {
      continue; // other users' processes are not readable
    }

    for (const fd of fds) {
      try {
        const link = fs.readlinkSync(`/proc/${entry}/fd/${fd}`);
        const match = link.match(/^socket:\[(\d+)\]$/);
        if (match && inodes.has(match[1])) return Number(entry);
      } catch {
        /* the fd may have closed while scanning */
      }
    }
  }

  return null;
}

/** Fallback for Linux systems without a readable /proc: ask `ss` or `lsof`. */
function ssListeningPid(port) {
  const ss = spawnSync('ss', ['-Hltnp'], { encoding: 'utf8', windowsHide: true });
  if (!ss.error && ss.status === 0 && ss.stdout) {
    for (const row of ss.stdout.split(/\r?\n/)) {
      const local = row.split(/\s+/)[3] || '';
      if (!local.endsWith(`:${port}`)) continue;

      const match = row.match(/pid=(\d+)/);
      if (match) return Number(match[1]);
    }
  }

  const lsof = spawnSync('lsof', ['-t', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (!lsof.error && lsof.status === 0 && lsof.stdout) {
    const pid = Number.parseInt(String(lsof.stdout).trim().split(/\s+/)[0], 10);
    if (Number.isInteger(pid) && pid > 0) return pid;
  }

  return null;
}

/**
 * Find the PID listening on a local TCP port.
 *
 * Parsing the OS output in JS avoids shelling out to `findstr`, which was
 * locale-sensitive and required a cmd.exe round trip for every check.
 */
function findListeningPid(port = DEFAULT_PORT) {
  if (IS_WINDOWS) {
    const result = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0 || !result.stdout) return null;

    for (const row of result.stdout.split(/\r?\n/)) {
      const columns = row.trim().split(/\s+/);
      if (columns.length < 5) continue;

      const [, local, , state, pid] = columns;
      if (state.toUpperCase() !== 'LISTENING') continue;

      const localPort = Number(local.slice(local.lastIndexOf(':') + 1));
      if (localPort === Number(port)) return Number(pid);
    }

    return null;
  }

  if (process.platform === 'linux' && fs.existsSync('/proc/net/tcp')) {
    const pid = linuxListeningPid(port);
    if (pid) return pid;
  }

  return ssListeningPid(port);
}

function readBootstrapProgress() {
  try {
    if (!fs.existsSync(LOG_FILE)) return null;

    const matches = [...fs.readFileSync(LOG_FILE, 'utf8').matchAll(/Bootstrapped (\d+)%/g)];
    if (matches.length === 0) return null;

    return Number(matches[matches.length - 1][1]);
  } catch {
    return null;
  }
}

function isRunning(port = DEFAULT_PORT) {
  return findListeningPid(port) !== null;
}

/** Tor refuses a data directory that other users can read. */
function prepareDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  if (!IS_WINDOWS) {
    try {
      fs.chmodSync(DATA_DIR, 0o700);
    } catch {
      /* a shared install may not allow it; Tor reports the problem itself */
    }
  }
}

/**
 * Start Tor and wait until it has bootstrapped, reporting progress as it goes.
 * Uses the bundled binary when present, otherwise the system one.
 */
async function start(port = DEFAULT_PORT, { onProgress } = {}) {
  if (isRunning(port)) {
    return { alreadyRunning: true, pid: findListeningPid(port) };
  }

  const binary = findTorBinary();
  if (!binary) {
    throw new TorError(
      `Tor was not found at ${TOR_EXE} or on PATH.`,
      installHint()
    );
  }

  prepareDataDir();
  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.writeFileSync(
    TORRC,
    [`SocksPort ${port}`, `DataDirectory ${DATA_DIR}`, `Log notice file ${LOG_FILE}`].join('\n')
  );

  // A stale log from a previous run would report 100% immediately.
  if (fs.existsSync(LOG_FILE)) fs.rmSync(LOG_FILE, { force: true });

  const child = spawn(binary, ['-f', TORRC], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });

  let spawnError = null;
  let exitedEarly = false;
  child.on('error', err => {
    spawnError = err;
  });
  child.on('exit', code => {
    if (code !== 0 && code !== null) exitedEarly = true;
  });
  child.unref();

  if (!child.pid) {
    throw new TorError('Tor could not be started.', installHint());
  }

  fs.writeFileSync(PID_FILE, String(child.pid));

  const startedAt = Date.now();
  let lastProgress = null;

  while (Date.now() - startedAt < BOOTSTRAP_TIMEOUT_MS) {
    if (spawnError) {
      throw new TorError(`Tor failed to start: ${spawnError.message}`, `Check the Tor log: ${LOG_FILE}`);
    }
    if (exitedEarly) {
      throw new TorError('Tor exited before finishing bootstrap.', `Check the Tor log: ${LOG_FILE}`);
    }

    await sleep(POLL_INTERVAL_MS);

    const progress = readBootstrapProgress();
    if (progress !== null && progress !== lastProgress) {
      lastProgress = progress;
      if (onProgress) onProgress(progress);
    }

    if (progress === 100 && isRunning(port)) {
      return { alreadyRunning: false, pid: findListeningPid(port), bootstrapped: true };
    }
  }

  throw new TorError(
    `Tor did not finish bootstrapping within ${BOOTSTRAP_TIMEOUT_MS / 1000}s.`,
    `Check the Tor log: ${LOG_FILE}`
  );
}

function stop(port = DEFAULT_PORT) {
  let pid = findListeningPid(port);

  if (!pid && fs.existsSync(PID_FILE)) {
    const recorded = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    if (Number.isInteger(recorded) && recorded > 0) pid = recorded;
  }

  if (!pid) {
    if (fs.existsSync(PID_FILE)) fs.rmSync(PID_FILE, { force: true });
    return { stopped: false };
  }

  if (IS_WINDOWS) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch (err) {
      if (fs.existsSync(PID_FILE)) fs.rmSync(PID_FILE, { force: true });
      throw new TorError(
        `Could not stop the Tor process (pid ${pid}): ${err.message}`,
        `Stop it yourself: kill ${pid}`
      );
    }
  }

  if (fs.existsSync(PID_FILE)) fs.rmSync(PID_FILE, { force: true });

  return { stopped: true, pid };
}

function status(port = DEFAULT_PORT) {
  const pid = findListeningPid(port);

  return {
    running: pid !== null,
    pid,
    port,
    bootstrap: pid === null ? null : readBootstrapProgress(),
    logFile: LOG_FILE,
  };
}

module.exports = {
  DEFAULT_PORT,
  BIN_DIR,
  TOR_EXE,
  DATA_DIR,
  LOG_FILE,
  TorError,
  findTorBinary,
  isInstalled,
  isRunning,
  findListeningPid,
  readBootstrapProgress,
  start,
  stop,
  status,
};
