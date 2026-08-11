#!/usr/bin/env node

const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk');

const PROJECT_ROOT = path.resolve(__dirname);
const TOR_BIN_DIR = path.join(PROJECT_ROOT, '.tor-bin');
const TOR_PATH = path.join(TOR_BIN_DIR, 'tor.exe');
const TOR_DIR = TOR_BIN_DIR;
const TOR_DATA_DIR = path.join(PROJECT_ROOT, '.tor-data');
const PID_FILE = path.join(TOR_DATA_DIR, 'tor.pid');

function isTorRunning(port) {
  port = port || 9050;
  try {
    const result = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, { encoding: 'utf8', shell: 'cmd.exe' });
    return result.trim().length > 0;
  } catch {
    return false;
  }
}

function readTorProgress(torLog) {
  try {
    if (!fs.existsSync(torLog)) return null;
    const log = fs.readFileSync(torLog, 'utf8');
    const matches = [...log.matchAll(/Bootstrapped (\d+)%/g)];
    if (matches.length === 0) return null;
    return `${parseInt(matches[matches.length - 1][1], 10)}%`;
  } catch {
    return null;
  }
}

function startTor(port) {
  port = port || 9050;

  if (isTorRunning(port)) {
    console.log(chalk.yellow('Tor is already running'));
    return true;
  }

  if (!fs.existsSync(TOR_PATH)) {
    console.log(chalk.red('tor.exe not found at ' + TOR_PATH));
    console.log(chalk.gray('Run setup.bat to install Tor, or place tor.exe in .tor-bin/'));
    return false;
  }

  if (!fs.existsSync(TOR_DATA_DIR)) {
    fs.mkdirSync(TOR_DATA_DIR, { recursive: true });
  }

  console.log(chalk.cyan('Starting Tor...'));

  const torLog = path.join(TOR_DATA_DIR, 'tor.log');
  if (fs.existsSync(torLog)) {
    fs.unlinkSync(torLog);
  }

  const torrcPath = path.join(TOR_DIR, 'torrc');
  fs.writeFileSync(torrcPath, [
    `SocksPort ${port}`,
    `DataDirectory ${TOR_DATA_DIR}`,
    `Log notice file ${torLog}`
  ].join('\n'));

  const tor = spawn(TOR_PATH, [
    '-f', torrcPath
  ], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });

  tor.unref();
  fs.writeFileSync(PID_FILE, String(tor.pid));

  console.log(chalk.cyan('Waiting for Tor to bootstrap (can take a minute or two on first run)...'));

  const startedAt = Date.now();
  const BOOTSTRAP_TIMEOUT_MS = 120000;
  let lastProgress = null;

  while (Date.now() - startedAt < BOOTSTRAP_TIMEOUT_MS) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);

    const progress = readTorProgress(torLog);
    if (progress && progress !== lastProgress) {
      lastProgress = progress;
      console.log(chalk.gray(`  Tor ${progress}...`));
    }

    if (isTorRunning(port) && lastProgress === '100%') {
      console.log(chalk.green('Tor is bootstrapped and running'));
      return true;
    }
  }

  console.log(chalk.red(`Tor did not finish bootstrapping within ${BOOTSTRAP_TIMEOUT_MS / 1000}s`));
  console.log(chalk.gray(`Check the log: ${torLog}`));
  return false;
}

function stopTor() {
  try {
    const result = execSync('netstat -ano | findstr :9050 | findstr LISTENING', { encoding: 'utf8', shell: 'cmd.exe' });
    const pid = result.trim().split(/\s+/).pop();
    execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore', shell: 'cmd.exe' });
    console.log(chalk.green('Tor stopped'));
  } catch {
    console.log(chalk.yellow('Tor is not running'));
  }

  if (fs.existsSync(PID_FILE)) {
    fs.unlinkSync(PID_FILE);
  }
}

function torStatus() {
  if (isTorRunning()) {
    console.log(chalk.green('Tor is running'));
    try {
      const logPath = path.join(TOR_DATA_DIR, 'tor.log');
      if (fs.existsSync(logPath)) {
        const log = fs.readFileSync(logPath, 'utf8');
        const bootstrapLine = log.split('\n').find(l => l.includes('100%'));
        if (bootstrapLine) {
          console.log(chalk.cyan('Bootstrapped: 100%'));
        }
      }
    } catch {}
  } else {
    console.log(chalk.red('Tor is not running'));
  }
}

module.exports = { isTorRunning, startTor, stopTor, torStatus, TOR_PATH };

if (require.main === module) {
  const command = process.argv[2];

  switch (command) {
    case 'start':
      startTor();
      break;
    case 'stop':
      stopTor();
      break;
    case 'restart':
      stopTor();
      setTimeout(startTor, 2000);
      break;
    case 'status':
      torStatus();
      break;
    default:
      console.log(chalk.bold('\n  Tor Manager'));
      console.log(chalk.white('  ─────────────────────────────'));
      console.log('  node tor.js start    Start Tor');
      console.log('  node tor.js stop     Stop Tor');
      console.log('  node tor.js restart  Restart Tor');
      console.log('  node tor.js status   Check status\n');
  }
}
