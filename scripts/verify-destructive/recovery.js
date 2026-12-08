'use strict';

if (process.env.IPROTATE_ALLOW_DESTRUCTIVE !== '1') {
  console.error('Refusing to run: this harness mutates real Windows proxy settings.');
  console.error('Set IPROTATE_ALLOW_DESTRUCTIVE=1 to proceed.');
  process.exit(2);
}

/**
 * Real-host crash-recovery proof.
 *
 * Runs `startupRecovery` against the REAL `src/platform.js` and the REAL
 * Windows registry (HKCU Internet Settings), snapshotting the user's proxy
 * settings first and restoring them at the end no matter what happens.
 */

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const platform = require('../../src/platform');
const { startupRecovery } = require('../../desktop/src/main/crash-recovery');

const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const results = [];
let failures = 0;

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` :: ${detail}` : ''}`);
}

function readValue(name) {
  const result = spawnSync('reg', ['query', KEY, '/v', name], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) return null;
  const match = String(result.stdout).match(/REG_\w+\s+(.+)/);
  return match ? match[1].trim() : null;
}

function snapshot() {
  return {
    ProxyEnable: readValue('ProxyEnable'),
    ProxyServer: readValue('ProxyServer'),
    ProxyOverride: readValue('ProxyOverride'),
    AutoConfigURL: readValue('AutoConfigURL'),
  };
}

function regAdd(name, type, data) {
  execFileSync('reg', ['add', KEY, '/v', name, '/t', type, '/d', String(data), '/f'], { stdio: 'ignore' });
}

function regDelete(name) {
  spawnSync('reg', ['delete', KEY, '/v', name, '/f'], { stdio: 'ignore', windowsHide: true });
}

function restoreSnapshot(saved) {
  if (saved.ProxyEnable !== null) {
    const decimal = /^0x/i.test(saved.ProxyEnable) ? Number.parseInt(saved.ProxyEnable, 16) : Number(saved.ProxyEnable);
    regAdd('ProxyEnable', 'REG_DWORD', Number.isInteger(decimal) ? decimal : 0);
  }
  if (saved.ProxyServer !== null) regAdd('ProxyServer', 'REG_SZ', saved.ProxyServer);
  else regDelete('ProxyServer');
  if (saved.ProxyOverride !== null) regAdd('ProxyOverride', 'REG_SZ', saved.ProxyOverride);
  else regDelete('ProxyOverride');
  if (saved.AutoConfigURL !== null) regAdd('AutoConfigURL', 'REG_SZ', saved.AutoConfigURL);
}

function dir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-real-'));
}

function writePair(base, backup) {
  fs.writeFileSync(base.marker, JSON.stringify({ started: true, timestamp: Date.now() }));
  fs.writeFileSync(base.backup, JSON.stringify({ timestamp: Date.now(), ...backup }));
}

const before = snapshot();
console.log('BEFORE', JSON.stringify(before));

try {
  // ---------------------------------------------------------------- success
  {
    const base = { marker: path.join(dir(), '.running-marker'), backup: path.join(dir(), '.proxy-backup.json') };
    // Exactly what the app itself saves: applySystemProxy() derives socks=host:port.
    writePair(base, { server: 'socks=127.0.0.1:9050', enabled: true });

    const result = startupRecovery({ fs, platform, markerPath: base.marker, backupPath: base.backup });
    const after = snapshot();

    record('restore succeeds through real applySystemProxy', result.restored === true, JSON.stringify(result));
    record(
      'registry ProxyServer is the saved rotation endpoint',
      after.ProxyServer === 'socks=127.0.0.1:9050',
      `ProxyServer=${after.ProxyServer}`
    );
    record('registry ProxyEnable turned on', /0x1$/i.test(String(after.ProxyEnable)), `ProxyEnable=${after.ProxyEnable}`);
    record('ProxyOverride replaced with the bypass list', String(after.ProxyOverride).includes('127.*'), `ProxyOverride=${after.ProxyOverride}`);
    record('files deleted only after success', !fs.existsSync(base.marker) && !fs.existsSync(base.backup));
  }

  // ------------------------------------------------------- genuine failure
  {
    const base = { marker: path.join(dir(), '.running-marker'), backup: path.join(dir(), '.proxy-backup.json') };
    writePair(base, { server: 'socks=127.0.0.1:9050', enabled: true });

    // Make the real writer fail: with REG unreachable the platform code throws
    // its own PlatformError, which is the production failure path.
    const realPath = process.env.PATH;
    const probe = spawnSync('REG', ['/v', 'x'], { env: { ...process.env, PATH: path.join(os.tmpdir(), 'no-such-dir') } });
    process.env.PATH = path.join(os.tmpdir(), 'no-such-dir');
    const result = startupRecovery({ fs, platform, markerPath: base.marker, backupPath: base.backup });
    process.env.PATH = realPath;

    record('REG is genuinely unreachable for the failure probe', probe.error?.code === 'ENOENT' || probe.status === null, `probe=${probe.error?.code || probe.status}`);
    record('restore reports failure', result.restored === false, JSON.stringify(result));
    record('error is surfaced, not swallowed', /Could not write the Windows Internet Settings proxy/.test(result.restoreError || ''), `restoreError=${result.restoreError}`);
    record('marker survives a failed restore', fs.existsSync(base.marker));
    record('backup survives a failed restore', fs.existsSync(base.backup));

    // And the retry on the next launch can now succeed.
    const retry = startupRecovery({ fs, platform, markerPath: base.marker, backupPath: base.backup });
    record('next launch retries and succeeds', retry.restored === true && !fs.existsSync(base.backup), JSON.stringify(retry));
  }

  // ------------------------------------------------- restore-to-disabled
  {
    const base = { marker: path.join(dir(), '.running-marker'), backup: path.join(dir(), '.proxy-backup.json') };
    writePair(base, { server: null, enabled: false });

    const result = startupRecovery({ fs, platform, markerPath: base.marker, backupPath: base.backup });
    const after = snapshot();

    record('disabled backup takes the proxy back off', result.restored === true, JSON.stringify(result));
    record('ProxyEnable is off', /0x0$/i.test(String(after.ProxyEnable)), `ProxyEnable=${after.ProxyEnable}`);
    record('ProxyServer removed', after.ProxyServer === null, `ProxyServer=${after.ProxyServer}`);
  }
} finally {
  restoreSnapshot(before);
  const after = snapshot();
  const same = JSON.stringify(after) === JSON.stringify(before);
  record('user proxy settings restored', same, JSON.stringify(after));
}

console.log(failures === 0 ? 'RESULT: ALL PASS' : `RESULT: ${failures} FAILURE(S)`);
process.exitCode = failures === 0 ? 0 : 1;
