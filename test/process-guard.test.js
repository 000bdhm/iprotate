'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { classifyRotationProcess } = require('../src/process-guard');

test('a dead pid is stale', () => {
  assert.equal(classifyRotationProcess({ alive: false, commandLine: null }), 'stale');
});

test('a live pid whose command line names iprotate is current', () => {
  assert.equal(
    classifyRotationProcess({
      alive: true,
      commandLine: '"C:\\Program Files\\nodejs\\node.exe" C:\\code\\iprotate\\bin\\iprotate.js start',
    }),
    'current'
  );
});

test('a live pid that belongs to another program is reused, never current', () => {
  assert.equal(
    classifyRotationProcess({ alive: true, commandLine: '"C:\\Windows\\explorer.exe"' }),
    'reused'
  );
});

test('a live pid with an unreadable command line is unverified, not current', () => {
  assert.equal(classifyRotationProcess({ alive: true, commandLine: null }), 'unverified');
  assert.equal(classifyRotationProcess({ alive: true, commandLine: '   ' }), 'unverified');
});

test('the marker can be tightened for a renamed binary', () => {
  assert.equal(
    classifyRotationProcess({ alive: true, commandLine: 'node bin/rotate.js', marker: 'rotate.js' }),
    'current'
  );
});
