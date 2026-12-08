'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { startupRecovery, saveProxyStateOnStart } = require('../desktop/src/main/crash-recovery');

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-recovery-'));
  return {
    dir,
    markerPath: path.join(dir, '.running-marker'),
    backupPath: path.join(dir, '.proxy-backup.json'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function writePair(paths, backup) {
  fs.writeFileSync(paths.markerPath, JSON.stringify({ started: true, timestamp: Date.now() }));
  fs.writeFileSync(
    paths.backupPath,
    JSON.stringify({ timestamp: Date.now(), ...backup })
  );
}

/** A platform module shaped like src/platform.js: no setSystemProxy. */
function realPlatform() {
  const calls = [];
  return {
    calls,
    isWindows: () => true,
    applySystemProxy: options => calls.push({ applied: options }),
    resetSystemProxy: () => calls.push({ reset: true }),
  };
}

test('restores through applySystemProxy, which src/platform.js really exports', () => {
  const paths = scratch();
  const platform = realPlatform();
  writePair(paths, { server: 'socks=127.0.0.1:9050', enabled: true });

  const result = startupRecovery({ fs, platform, markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.restored, true);
  assert.equal(result.restoreError, null);
  assert.deepEqual(platform.calls, [{ applied: { endpoint: 'socks=127.0.0.1:9050' } }]);
  assert.equal(fs.existsSync(paths.markerPath), false);
  assert.equal(fs.existsSync(paths.backupPath), false);

  paths.cleanup();
});

test('turns the proxy off again when it was off before the crash', () => {
  const paths = scratch();
  const platform = realPlatform();
  writePair(paths, { server: null, enabled: false });

  const result = startupRecovery({ fs, platform, markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.restored, true);
  assert.deepEqual(platform.calls, [{ reset: true }]);
  assert.equal(fs.existsSync(paths.backupPath), false);

  paths.cleanup();
});

test('keeps the marker and backup when the restore fails, so the next launch can retry', () => {
  const paths = scratch();
  const platform = {
    isWindows: () => true,
    applySystemProxy: () => {
      throw new Error('needs an elevated shell');
    },
    resetSystemProxy: () => {},
  };
  writePair(paths, { server: 'socks=127.0.0.1:9050', enabled: true });

  const result = startupRecovery({ fs, platform, markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.restored, false);
  assert.equal(result.restoreError, 'needs an elevated shell');
  assert.equal(result.clearedBackup, false);
  assert.equal(result.clearedMarker, false);
  assert.equal(fs.existsSync(paths.markerPath), true, 'the marker must survive a failed restore');
  assert.equal(fs.existsSync(paths.backupPath), true, 'the backup must survive a failed restore');

  paths.cleanup();
});

test('never silently succeeds when the platform module lacks a usable restore API', () => {
  const paths = scratch();
  writePair(paths, { server: 'socks=127.0.0.1:9050', enabled: true });

  const result = startupRecovery({ fs, platform: { isWindows: () => true }, markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.restored, false);
  assert.match(result.restoreError, /applySystemProxy|resetSystemProxy|not a function/);
  assert.equal(fs.existsSync(paths.backupPath), true);

  paths.cleanup();
});

test('still honours an injected setSystemProxy adapter', () => {
  const paths = scratch();
  const calls = [];
  writePair(paths, { server: 'socks=127.0.0.1:9050', enabled: true });

  const result = startupRecovery({
    fs,
    platform: { isWindows: () => true, setSystemProxy: server => calls.push(server) },
    markerPath: paths.markerPath,
    backupPath: paths.backupPath,
  });

  assert.equal(result.restored, true);
  assert.deepEqual(calls, ['socks=127.0.0.1:9050']);

  paths.cleanup();
});

test('clears a marker with no backup', () => {
  const paths = scratch();
  fs.writeFileSync(paths.markerPath, JSON.stringify({ started: true }));

  const result = startupRecovery({ fs, platform: realPlatform(), markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.markerExisted, true);
  assert.equal(result.backupExisted, false);
  assert.equal(result.restored, false);
  assert.equal(result.clearedMarker, true);
  assert.equal(fs.existsSync(paths.markerPath), false);

  paths.cleanup();
});

test('clears a backup left behind by a clean exit', () => {
  const paths = scratch();
  fs.writeFileSync(paths.backupPath, JSON.stringify({ server: null, enabled: false }));

  const result = startupRecovery({ fs, platform: realPlatform(), markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.markerExisted, false);
  assert.equal(result.backupExisted, true);
  assert.equal(result.clearedBackup, true);
  assert.equal(fs.existsSync(paths.backupPath), false);

  paths.cleanup();
});

test('does nothing when neither file exists', () => {
  const paths = scratch();

  const result = startupRecovery({ fs, platform: realPlatform(), markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.restored, false);
  assert.equal(result.clearedMarker, false);
  assert.equal(result.clearedBackup, false);

  paths.cleanup();
});

test('discards an unreadable backup instead of retrying it forever', () => {
  const paths = scratch();
  fs.writeFileSync(paths.markerPath, '{}');
  fs.writeFileSync(paths.backupPath, '{ not json');

  const result = startupRecovery({ fs, platform: realPlatform(), markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(result.restored, false);
  assert.match(result.restoreError, /unreadable/);
  assert.equal(fs.existsSync(paths.backupPath), false);

  paths.cleanup();
});

test('treats a non-Windows host as nothing to restore and clears stale files', () => {
  const paths = scratch();
  const calls = [];
  writePair(paths, { server: 'socks=127.0.0.1:9050', enabled: true });

  const result = startupRecovery({
    fs,
    platform: { isWindows: () => false, applySystemProxy: () => calls.push('applied') },
    markerPath: paths.markerPath,
    backupPath: paths.backupPath,
  });

  assert.equal(result.restored, true);
  assert.deepEqual(calls, []);
  assert.equal(fs.existsSync(paths.backupPath), false);

  paths.cleanup();
});

test('saves the original proxy state once and writes the marker', () => {
  const paths = scratch();
  const platform = realPlatform();
  let reads = 0;
  const readSystemProxy = () => {
    reads += 1;
    return { server: 'socks=10.0.0.1:1080', enabled: true };
  };

  const first = saveProxyStateOnStart({ fs, platform, readSystemProxy, markerPath: paths.markerPath, backupPath: paths.backupPath });
  const second = saveProxyStateOnStart({ fs, platform, readSystemProxy, markerPath: paths.markerPath, backupPath: paths.backupPath });

  assert.equal(first.backupSaved, true);
  assert.equal(first.markerWritten, true);
  assert.equal(second.backupSaved, false, 'never overwrite the original backup');
  assert.equal(reads, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.backupPath, 'utf8')).server, 'socks=10.0.0.1:1080');

  paths.cleanup();
});
