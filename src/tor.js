'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const BIN_DIR = path.join(PROJECT_ROOT, '.tor-bin');
const TOR_EXE = path.join(BIN_DIR, 'tor.exe');
const TORRC = path.join(BIN_DIR, 'torrc');
const DATA_DIR = path.join(PROJECT_ROOT, '.tor-data');
const LOG_FILE = path.join(DATA_DIR, 'tor.log');
const PID_FILE = path.join(DATA_DIR, 'tor.pid');

const DEFAULT_PORT = 9050;
const BOOTSTRAP_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 750;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class TorError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'TorError';
    this.hint = hint;
  }
}

/**
 * Find the PID listening on a local TCP port.
 *
 * Parsing `netstat -ano` in JS avoids shelling out to `findstr`, which was
 * locale-sensitive and required a cmd.exe round trip for every check.
 */
function findListeningPid(port = DEFAULT_PORT) {
  if (process.platform !== 'win32') return null;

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

/**
 * Start Tor from the bundled `.tor-bin/tor.exe` and wait until it has
 * bootstrapped, reporting progress as it goes.
 */
async function start(port = DEFAULT_PORT, { onProgress } = {}) {
  if (process.platform !== 'win32') {
    throw new TorError('Tor auto-start is only supported on Windows.', 'Start Tor yourself and use --tor-port.');
  }

  if (isRunning(port)) {
    return { alreadyRunning: true, pid: findListeningPid(port) };
  }

  if (!fs.existsSync(TOR_EXE)) {
    throw new TorError(
      `tor.exe not found at ${TOR_EXE}`,
      'Run scripts\\setup.bat to install Tor, or place tor.exe (with its DLLs) in .tor-bin\\.'
    );
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.writeFileSync(
    TORRC,
    [`SocksPort ${port}`, `DataDirectory ${DATA_DIR}`, `Log notice file ${LOG_FILE}`].join('\n')
  );

  // A stale log from a previous run would report 100% immediately.
  if (fs.existsSync(LOG_FILE)) fs.rmSync(LOG_FILE, { force: true });

  const child = spawn(TOR_EXE, ['-f', TORRC], {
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
    throw new TorError('Tor could not be started.', 'Check that tor.exe is present and runnable.');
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
  if (process.platform !== 'win32') {
    throw new TorError('Stopping Tor is only supported on Windows.', 'Stop the Tor process yourself.');
  }

  let pid = findListeningPid(port);

  if (!pid && fs.existsSync(PID_FILE)) {
    const recorded = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    if (Number.isInteger(recorded) && recorded > 0) pid = recorded;
  }

  if (!pid) {
    if (fs.existsSync(PID_FILE)) fs.rmSync(PID_FILE, { force: true });
    return { stopped: false };
  }

  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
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
  isRunning,
  findListeningPid,
  readBootstrapProgress,
  start,
  stop,
  status,
};
