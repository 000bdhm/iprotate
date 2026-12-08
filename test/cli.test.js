'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildProgram } = require('../src/cli');
const pkg = require('../package.json');

test('registers every documented command', () => {
  const names = buildProgram().commands.map(command => command.name()).sort();

  assert.deepEqual(
    names,
    [
      'browser',
      'config',
      'proxy',
      'proxy-off',
      'proxy-on',
      'start',
      'status',
      'stop',
      'test',
      'tor',
      'update',
    ].sort()
  );
});

test('exposes the package version', () => {
  const program = buildProgram();
  assert.equal(program.version(), pkg.version);
  assert.equal(program.name(), 'iprotate');
});

test('help shows the product header exactly once', () => {
  const program = buildProgram();
  let output = '';
  program.configureOutput({ writeOut: text => (output += text) });
  program.outputHelp();

  assert.equal(output.match(/iprotate v/g).length, 1);
  assert.match(output, /Usage: iprotate/);
});

test('start documents the safety-critical flags', () => {
  const start = buildProgram().commands.find(command => command.name() === 'start');
  const flags = start.options.map(option => option.long);

  for (const flag of ['--interval', '--proxy', '--file', '--verify', '--no-tor', '--no-auto-off']) {
    assert.ok(flags.includes(flag), `start should support ${flag}`);
  }
});
