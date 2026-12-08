'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { stopRecordedRotation } = require('../src/commands/stop');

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

const IPROTATE_CMD = 'node C:\\code\\iprotate\\bin\\iprotate.js start';

test('does nothing when no pid is recorded', () => {
  const config = fakeConfig();
  const result = stopRecordedRotation({ config, kill: () => assert.fail('must not signal anything') });

  assert.deepEqual(result, { status: 'none' });
});

test('clears a stale record without signalling the pid', () => {
  const config = fakeConfig({ runningPid: 4242 });
  const killed = [];
  const result = stopRecordedRotation({
    config,
    isAlive: () => false,
    kill: pid => killed.push(pid),
  });

  assert.deepEqual(result, { status: 'stale', pid: 4242 });
  assert.deepEqual(killed, []);
  assert.equal(config.data.runningPid, null);
});

test('refuses to stop a pid that belongs to another process', () => {
  const config = fakeConfig({ runningPid: 4242 });
  const killed = [];
  const result = stopRecordedRotation({
    config,
    isAlive: () => true,
    readCommandLine: () => '"C:\\Windows\\System32\\svchost.exe"',
    kill: pid => killed.push(pid),
  });

  assert.deepEqual(result, { status: 'reused', pid: 4242 });
  assert.deepEqual(killed, [], 'a reused pid must never be signalled');
  assert.equal(config.data.runningPid, null, 'the stale record is cleared');
});

test('stops a confirmed iprotate process and clears the record', () => {
  const config = fakeConfig({ runningPid: 4242, rotationStartedAt: 1700000000000 });
  const killed = [];
  const result = stopRecordedRotation({
    config,
    isAlive: () => true,
    readCommandLine: () => IPROTATE_CMD,
    kill: pid => killed.push(pid),
  });

  assert.deepEqual(result, { status: 'stopped', pid: 4242, verified: true });
  assert.deepEqual(killed, [4242]);
  assert.equal(config.data.runningPid, null);
  assert.equal(config.data.rotationStartedAt, null);
});

test('stops anyway but reports it when the command line cannot be read', () => {
  const config = fakeConfig({ runningPid: 4242 });
  const killed = [];
  const result = stopRecordedRotation({
    config,
    isAlive: () => true,
    readCommandLine: () => null,
    kill: pid => killed.push(pid),
  });

  assert.deepEqual(result, { status: 'stopped', pid: 4242, verified: false });
  assert.deepEqual(killed, [4242]);
});

test('keeps the pid when the kill itself fails, so the user can retry', () => {
  const config = fakeConfig({ runningPid: 4242 });
  const result = stopRecordedRotation({
    config,
    isAlive: () => true,
    readCommandLine: () => IPROTATE_CMD,
    kill: () => {
      throw new Error('EPERM');
    },
  });

  assert.equal(result.status, 'failed');
  assert.equal(result.error, 'EPERM');
  assert.equal(config.data.runningPid, 4242);
});
