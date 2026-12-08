'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildPac, cleanSite } = require('../desktop/src/main/protection');

test('cleanSite reduces whatever the user typed to a bare host', () => {
  assert.equal(cleanSite('https://Example.com/path?q=1'), 'example.com');
  assert.equal(cleanSite('*.example.com'), 'example.com');
  assert.equal(cleanSite('example.com:8443'), 'example.com');
  assert.equal(cleanSite('  '), '');
  assert.equal(cleanSite('*'), '');
});

test('include mode tunnels the listed sites and sends the rest direct', () => {
  const pac = buildPac({ port: 9050, mode: 'include', sites: ['https://example.com/x'] });

  assert.match(pac, /SOCKS5 127\.0\.0\.1:9050/);
  assert.match(pac, /return "SOCKS5 127\.0\.0\.1:9050";/);
  assert.match(pac, /shExpMatch\(host, "\*\.example\.com"\)/);
  assert.match(pac, /return 'DIRECT';/);
});

test('exclude mode tunnels everything except the listed sites', () => {
  const pac = buildPac({ port: 9050, mode: 'exclude', sites: ['bank.example'] });

  assert.match(pac, /return "DIRECT";/);
  assert.match(pac, /if \(host === "bank\.example"/);
});

test('local names and private ranges always stay direct', () => {
  const pac = buildPac({ port: 9050, mode: 'include', sites: [] });

  assert.match(pac, /isPlainHostName\(host\)/);
  assert.match(pac, /127\.\*/);
  assert.match(pac, /192\.168\.\*/);
});

test('site names cannot break out of the generated script', () => {
  const pac = buildPac({ port: 9050, mode: 'include', sites: ['evil"; alert(1); "'] });

  assert.doesNotMatch(pac, /alert\(1\)/);
  assert.equal(cleanSite('evil"; alert(1); "'), 'evilalert1');
});
