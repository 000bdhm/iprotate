'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Rotator, MAX_BACKOFF_FACTOR } = require('../src/rotator');

function fakeConfig(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: (key, fallback) => (data[key] === undefined ? fallback : data[key]),
    set: (key, value) => {
      data[key] = value;
      return value;
    },
    update: patch => {
      Object.assign(data, patch);
      return data;
    },
  };
}

function fakeSpinner() {
  return {
    text: '',
    start() {
      return this;
    },
    succeed() {},
    warn() {},
    fail() {},
    stop() {},
  };
}

function build(overrides = {}) {
  const config = overrides.config || fakeConfig();
  const calls = [];

  const proxyManager = {
    next: () => 'socks5h://a:1080',
    verify: async () => ({ ip: '203.0.113.9', countryCode: 'NL', country: 'Netherlands' }),
    recordSuccess: (proxy, meta) => calls.push({ type: 'success', proxy, meta }),
    markFailed: proxy => calls.push({ type: 'failed', proxy }),
    ...(overrides.proxyManager || {}),
  };

  const logger = {
    entries: [],
    log: entry => logger.entries.push(entry),
    close: () => {},
  };

  const rotator = new Rotator({
    interval: 1000,
    proxyManager,
    logger,
    config,
    verify: false,
    leakCheck: true,
    createSpinner: fakeSpinner,
    ...(overrides.rotator || {}),
  });

  return { rotator, config, proxyManager, logger, calls };
}

test('no failure means no extra delay', () => {
  const { rotator } = build();
  assert.equal(rotator.retryDelay(), 1000);
});

test('each consecutive failure doubles the delay, capped at the maximum factor', () => {
  const { rotator } = build();

  rotator.consecutiveFailures = 1;
  assert.equal(rotator.retryDelay(), 2000);

  rotator.consecutiveFailures = 2;
  assert.equal(rotator.retryDelay(), 4000);

  rotator.consecutiveFailures = 3;
  assert.equal(rotator.retryDelay(), 8000);

  rotator.consecutiveFailures = 20;
  assert.equal(rotator.retryDelay(), 1000 * MAX_BACKOFF_FACTOR);
});

test('a verified proxy is not checked a second time', async () => {
  const { rotator, proxyManager, calls, config } = build({ rotator: { verify: true, leakCheck: false } });

  let checks = 0;
  rotator.checkWithRetry = async () => {
    checks += 1;
    return { ip: '198.51.100.7' };
  };

  const info = await rotator.rotate();

  assert.equal(checks, 0, 'the verification request already reported the address');
  assert.equal(info.ip, '203.0.113.9');

  const successes = calls.filter(call => call.type === 'success');
  assert.equal(successes.length, 1, 'one success recorded, not two');
  assert.equal(successes[0].proxy, 'socks5h://a:1080');
  assert.equal(typeof successes[0].meta.latencyMs, 'number');
  assert.equal(
    successes[0].meta.persist,
    false,
    'the rotation persists proxy health in its own single write'
  );
  assert.equal(config.data.lastIp, '203.0.113.9');
  assert.equal(config.data.consecutiveFailures, 0);
});

test('the leak check reuses the address the rotation verified', async () => {
  const { rotator } = build();
  rotator.getDirectIp = async () => '203.0.113.9';

  assert.equal(await rotator.checkDnsLeak('203.0.113.9'), true);

  rotator.getDirectIp = async () => '198.51.100.1';
  assert.equal(await rotator.checkDnsLeak('203.0.113.9'), false);

  assert.equal(await rotator.checkDnsLeak(null), false);
});

test('a failed rotation counts, marks the proxy and persists the reason', async () => {
  const { rotator, config, calls, logger } = build({ rotator: { verify: false } });
  rotator.checkWithRetry = async () => {
    throw new Error('All IP echo services failed');
  };
  rotator.getDirectIp = async () => '198.51.100.1';

  const info = await rotator.rotate();

  assert.equal(info, null);
  assert.equal(rotator.consecutiveFailures, 1);
  assert.equal(config.data.consecutiveFailures, 1);
  assert.equal(config.data.lastError, 'All IP echo services failed');
  assert.equal(typeof config.data.lastErrorAt, 'number');
  assert.deepEqual(calls, [{ type: 'failed', proxy: 'socks5h://a:1080' }]);
  assert.equal(logger.entries.at(-1).event, 'rotation_failed');
  assert.equal(logger.entries.at(-1).consecutiveFailures, 1);
  assert.equal(rotator.retryDelay(), 2000);
});

test('a later success clears the failure state', async () => {
  const { rotator, config } = build({
    config: fakeConfig({ consecutiveFailures: 4, lastError: 'boom', lastErrorAt: 123 }),
    rotator: { leakCheck: false },
  });
  rotator.checkWithRetry = async () => {
    throw new Error('still down');
  };

  await rotator.rotate();
  assert.equal(config.data.consecutiveFailures, 5);

  rotator.checkWithRetry = async () => ({ ip: '203.0.113.9', countryCode: 'NL' });
  await rotator.rotate();

  assert.equal(rotator.consecutiveFailures, 0);
  assert.equal(config.data.consecutiveFailures, 0);
  assert.equal(config.data.lastError, null);
});

test('an empty pool is recorded as a failure instead of failing silently', async () => {
  const { rotator, config } = build({ proxyManager: { next: () => null } });

  const info = await rotator.rotate();

  assert.equal(info, null);
  assert.equal(config.data.consecutiveFailures, 1);
  assert.equal(config.data.lastError, 'No proxies available');
});

test('a rotation writes the config once instead of once per setting', async () => {
  const { rotator } = build({ rotator: { leakCheck: false } });
  rotator.checkWithRetry = async () => ({ ip: '203.0.113.9', countryCode: 'NL' });

  let writes = 0;
  const original = rotator.config.update;
  rotator.config.update = patch => {
    writes += 1;
    return original(patch);
  };

  await rotator.rotate();

  assert.equal(writes, 1);
});
