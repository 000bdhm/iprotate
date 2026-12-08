'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ProxyManager, normalizeProxyUrl, ProxyError } = require('../src/proxy-manager');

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

test('normalises shorthand host:port to SOCKS5 with remote DNS', () => {
  assert.equal(normalizeProxyUrl('127.0.0.1:9050'), 'socks5h://127.0.0.1:9050');
  assert.equal(normalizeProxyUrl(' proxy.example.com:1080 '), 'socks5h://proxy.example.com:1080');
});

test('keeps explicit schemes and credentials', () => {
  assert.equal(normalizeProxyUrl('http://user:pass@host:8080'), 'http://user:pass@host:8080');
  assert.equal(normalizeProxyUrl('SOCKS5://10.0.0.1:1080'), 'socks5://10.0.0.1:1080');
  assert.equal(normalizeProxyUrl('socks4://host:1080'), 'socks4://host:1080');
});

test('rejects malformed and unsupported proxies', () => {
  assert.throws(() => normalizeProxyUrl('ftp://host:21'), ProxyError);
  assert.throws(() => normalizeProxyUrl('host-without-port'), ProxyError);
  assert.throws(() => normalizeProxyUrl('host:99999'), ProxyError);
  assert.throws(() => normalizeProxyUrl(''), ProxyError);
});

test('deduplicates proxies and persists the pool', () => {
  const config = fakeConfig();
  const manager = new ProxyManager({ config });

  assert.equal(manager.add('127.0.0.1:9050').added, true);
  assert.equal(manager.add('socks5h://127.0.0.1:9050').added, false);
  assert.deepEqual(config.data.proxies, ['socks5h://127.0.0.1:9050']);
});

test('removes proxies by value and reports misses', () => {
  const manager = new ProxyManager({ config: fakeConfig() });
  manager.add('socks5h://a:1080');
  manager.add('socks5h://b:1080');

  assert.equal(manager.remove('a:1080'), true);
  assert.equal(manager.remove('a:1080'), false);
  assert.deepEqual(manager.list(), ['socks5h://b:1080']);
});

test('hands out proxies round-robin', () => {
  const manager = new ProxyManager({ config: fakeConfig() });
  manager.add('socks5h://a:1080');
  manager.add('socks5h://b:1080');

  assert.equal(manager.next(), 'socks5h://a:1080');
  assert.equal(manager.next(), 'socks5h://b:1080');
  assert.equal(manager.next(), 'socks5h://a:1080');
});

test('skips failed proxies and retries the pool once it is exhausted', () => {
  const manager = new ProxyManager({ config: fakeConfig() });
  manager.add('socks5h://a:1080');
  manager.add('socks5h://b:1080');

  manager.markFailed('socks5h://a:1080');
  assert.equal(manager.next(), 'socks5h://b:1080');

  manager.markFailed('socks5h://b:1080');
  assert.equal(manager.next(), 'socks5h://a:1080');
});

test('ignores the legacy persisted Tor entry when loading config', () => {
  const config = fakeConfig({ proxies: ['socks5://127.0.0.1:9050', 'socks5h://user-proxy:1080'] });
  const manager = new ProxyManager({ config });

  manager.loadFromConfig(9050);

  assert.deepEqual(manager.list(), ['socks5h://user-proxy:1080']);
});

test('hydrates from the saved pool so adding does not overwrite it', () => {
  const config = fakeConfig({ proxies: ['socks5h://saved:1080'] });
  const manager = new ProxyManager({ config });

  assert.deepEqual(manager.list(), ['socks5h://saved:1080']);

  manager.add('socks5h://new:1080');

  assert.deepEqual(config.data.proxies, ['socks5h://saved:1080', 'socks5h://new:1080']);
});

test('transient proxies are never written back to the config', () => {
  const config = fakeConfig({ proxies: [] });
  const manager = new ProxyManager({ config });

  manager.addTransient('socks5h://127.0.0.1:9050');

  assert.deepEqual(manager.list(), ['socks5h://127.0.0.1:9050']);
  assert.deepEqual(config.data.proxies, []);
});

test('records per-proxy health and persists it', () => {
  const config = fakeConfig();
  const manager = new ProxyManager({ config });
  manager.add('socks5h://a:1080');

  manager.markFailed('socks5h://a:1080');
  manager.markFailed('socks5h://a:1080');
  assert.equal(manager.statsFor('socks5h://a:1080').failures, 2);

  manager.recordSuccess('socks5h://a:1080', { latencyMs: 87.6 });

  const stats = manager.statsFor('socks5h://a:1080');
  assert.equal(stats.failures, 0, 'a success clears the consecutive failure count');
  assert.equal(stats.successes, 1);
  assert.equal(stats.lastLatencyMs, 88);
  assert.equal(config.data.proxyStats['socks5h://a:1080'].successes, 1);
});

test('reloads saved health so a restart keeps preferring the working proxy', () => {
  const config = fakeConfig({
    proxies: ['socks5h://a:1080', 'socks5h://b:1080'],
    proxyStats: { 'socks5h://a:1080': { failures: 3, successes: 1 } },
  });

  const manager = new ProxyManager({ config });

  assert.equal(manager.statsFor('socks5h://a:1080').failures, 3);
  assert.equal(manager.statsFor('socks5h://b:1080').failures, 0);
  // b is healthier, so it is handed out first even though a comes first in the pool.
  assert.equal(manager.next(), 'socks5h://b:1080');
});

test('forgets health for proxies that leave the pool', () => {
  const config = fakeConfig();
  const manager = new ProxyManager({ config });
  manager.add('socks5h://a:1080');
  manager.add('socks5h://b:1080');

  manager.markFailed('socks5h://b:1080');
  manager.remove('b:1080');

  assert.equal(manager.statsFor('socks5h://b:1080').failures, 0);
  assert.equal(config.data.proxyStats['socks5h://b:1080'], undefined);
});

test('verify reports the exit address, or null when the proxy is dead', async () => {
  const manager = new ProxyManager({ config: fakeConfig() });

  // No network in tests: a bad proxy URL fails fast, which is the contract.
  assert.equal(await manager.verify('socks5h://127.0.0.1:1'), null);
});
