'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Config, DEFAULTS, deepMerge, migrateConfig } = require('../src/config');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-config-'));
}

test('starts from defaults when no config file exists', () => {
  const config = new Config({ dir: tempDir() });

  assert.equal(config.get('interval'), DEFAULTS.interval);
  assert.deepEqual(config.get('proxies'), []);
});

test('persists values and reloads them', () => {
  const dir = tempDir();
  const config = new Config({ dir });

  config.set('interval', 45);
  config.set('proxies', ['socks5h://127.0.0.1:9050']);

  const reloaded = new Config({ dir });

  assert.equal(reloaded.get('interval'), 45);
  assert.deepEqual(reloaded.get('proxies'), ['socks5h://127.0.0.1:9050']);
});

test('leaves no temporary files behind after a write', () => {
  const dir = tempDir();
  new Config({ dir }).set('interval', 30);

  const leftovers = fs.readdirSync(dir).filter(name => name.endsWith('.tmp'));
  assert.equal(leftovers.length, 0);
});

test('fills in defaults for keys missing from an older config', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ interval: 30 }));

  const config = new Config({ dir });

  assert.equal(config.get('interval'), 30);
  assert.equal(config.get('leakCheck'), DEFAULTS.leakCheck);
  assert.equal(config.get('autoOff'), DEFAULTS.autoOff);
});

test('quarantines an unreadable config instead of crashing', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'config.json'), '{ this is not json');

  const config = new Config({ dir });

  assert.equal(config.get('interval'), DEFAULTS.interval);
  assert.ok(fs.readdirSync(dir).some(name => name.includes('.corrupt-')));
});

test('drops proxy entries that are not strings', () => {
  const dir = tempDir();
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({ proxies: ['socks5h://host:1080', 42, null, '   '] })
  );

  assert.deepEqual(new Config({ dir }).get('proxies'), ['socks5h://host:1080']);
});

// NEW TESTS

test('deepMerge does not mutate DEFAULTS (it is frozen)', () => {
  const original = { ...DEFAULTS };
  deepMerge(DEFAULTS, { shortcuts: { rotate: 'a' } });
  // DEFAULTS should still be frozen/unchanged
  assert.deepEqual(DEFAULTS.shortcuts, original.shortcuts);
});

test('A config with a partial shortcuts object keeps the user\'s keys and gets the missing ones', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ shortcuts: { rotate: 'F10' } }));

  const config = new Config({ dir });
  const shortcuts = config.get('shortcuts');

  assert.equal(shortcuts.rotate, 'F10');
  assert.equal(shortcuts.killswitch, DEFAULTS.shortcuts.killswitch); // default
});

test('A config with no proxyTestResults gets the default', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({}));

  const config = new Config({ dir });
  const results = config.get('proxyTestResults');

  assert.ok(results !== undefined);
  assert.equal(results.lastTest, null);
  assert.equal(results.lastResult, null);
  assert.deepEqual(results.history, []);
});

test('migrateConfig leaves a version 1 config unchanged', () => {
  // Version 1 config - should stay unchanged since all keys already exist
  const v1Config = {
    configVersion: 1,
    interval: 60,
    autoStart: true,
    closeToTray: false,
    shortcuts: { rotate: 'F12' },
    proxyTestResults: { lastTest: null }
  };

  const result = migrateConfig(v1Config);
  assert.equal(result.configVersion, 1);
  assert.equal(result.interval, 60);
  assert.equal(result.autoStart, true);
  assert.equal(result.closeToTray, false);
  assert.equal(result.shortcuts.rotate, 'F12');
});

test('migrateConfig handles config with no version without throwing and fills defaults', () => {
  // No version - should set to 1 and fill defaults
  const noVersionConfig = {
    interval: 30
  };

  const result = migrateConfig(noVersionConfig);
  assert.equal(result.configVersion, 1);
  assert.equal(result.interval, 30);
  assert.equal(result.autoStart, true);  // default
  assert.equal(result.closeToTray, false); // default (now false)
});

test('migrateConfig handles higher version without throwing and without wiping data', () => {
  // Version 3 config - should pass through without throwing, keep existing data
  const v3Config = {
    configVersion: 3,
    interval: 90,
    autoStart: true,
    closeToTray: true,
    someNewKey: 'preserved'
  };

  const result = migrateConfig(v3Config);
  assert.equal(result.configVersion, 3);
  assert.equal(result.interval, 90);
  assert.equal(result.autoStart, true);
  assert.equal(result.closeToTray, true);
  assert.equal(result.someNewKey, 'preserved');
});

test('closeToTray defaults to false', () => {
  const config = new Config({ dir: tempDir() });
  assert.equal(config.get('closeToTray'), false);
});