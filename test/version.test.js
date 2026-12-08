'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compareVersions, isNewer, parseVersion, CURRENT_VERSION } = require('../src/version');

test('parses plain and v-prefixed versions', () => {
  assert.deepEqual(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: null });
  assert.deepEqual(parseVersion('v2.0.0'), { major: 2, minor: 0, patch: 0, prerelease: null });
  assert.deepEqual(parseVersion('1.0.0-beta.2').prerelease, 'beta.2');
  assert.equal(parseVersion('not-a-version'), null);
});

test('orders versions by major, minor and patch', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('1.2.4', '1.2.3'), 1);
  assert.equal(compareVersions('1.3.0', '1.2.9'), 1);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.1'), -1);
});

test('treats a release as newer than its pre-releases', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0-rc.2', '1.0.0-rc.1'), 1);
});

test('isNewer compares against the running version by default', () => {
  assert.equal(isNewer('999.0.0'), true);
  assert.equal(isNewer('0.0.1'), false);
  assert.equal(isNewer(CURRENT_VERSION), false);
});

test('invalid input is rejected rather than silently accepted', () => {
  assert.throws(() => compareVersions('latest', '1.0.0'), /Invalid version/);
});
