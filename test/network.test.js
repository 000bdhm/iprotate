'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { looksLikeIp, formatCountryCode, createAgent } = require('../src/network');

test('recognises IPv4 addresses', () => {
  assert.equal(looksLikeIp('203.0.113.7'), true);
  assert.equal(looksLikeIp('  198.51.100.4  '), true);
});

test('rejects invalid IPv4 octets and non-addresses', () => {
  assert.equal(looksLikeIp('999.1.1.1'), false);
  assert.equal(looksLikeIp('203.0.113'), false);
  assert.equal(looksLikeIp(''), false);
  assert.equal(looksLikeIp('<html>blocked</html>'), false);
  assert.equal(looksLikeIp(undefined), false);
});

test('recognises IPv6 addresses', () => {
  assert.equal(looksLikeIp('2001:db8::1'), true);
  assert.equal(looksLikeIp('::1'), true);
});

test('normalises country codes and ignores junk', () => {
  assert.equal(formatCountryCode('de'), 'DE');
  assert.equal(formatCountryCode('US'), 'US');
  assert.equal(formatCountryCode('DEU'), '');
  assert.equal(formatCountryCode(null), '');
});

test('builds a SOCKS agent for socks proxies and an HTTP agent otherwise', () => {
  const socks = createAgent('socks5h://127.0.0.1:9050');
  const http = createAgent('http://127.0.0.1:8080');

  assert.equal(socks.constructor.name, 'SocksProxyAgent');
  assert.equal(http.constructor.name, 'HttpsProxyAgent');
  assert.equal(createAgent(null), undefined);
});
