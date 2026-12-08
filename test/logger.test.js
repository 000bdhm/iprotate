'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Logger } = require('../src/logger');

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-log-'));
  return { dir, file: path.join(dir, 'rotation.log'), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('writes one JSON object per line', () => {
  const paths = scratch();
  const logger = new Logger(paths.file);

  logger.log({ event: 'rotation', ip: '203.0.113.9' });
  logger.close();

  const line = fs.readFileSync(paths.file, 'utf8').trim();
  const record = JSON.parse(line);

  assert.equal(record.event, 'rotation');
  assert.equal(record.ip, '203.0.113.9');
  assert.ok(record.time, 'every line is timestamped');

  paths.cleanup();
});

test('rotates to a single .1 file once the cap is reached and stays bounded', () => {
  const paths = scratch();
  const logger = new Logger(paths.file, { maxBytes: 200 });

  for (let index = 0; index < 20; index += 1) {
    logger.log({ event: 'rotation', rotation: index, ip: '203.0.113.9' });
  }

  assert.equal(fs.existsSync(`${paths.file}.1`), true, 'the previous file is kept');
  assert.ok(fs.statSync(paths.file).size <= 200);
  assert.ok(fs.statSync(`${paths.file}.1`).size <= 200);

  // A second rotation replaces the old archive instead of piling up files.
  const loggerAgain = new Logger(paths.file, { maxBytes: 200 });
  for (let index = 0; index < 20; index += 1) loggerAgain.log({ event: 'rotation', ip: '198.51.100.1' });

  assert.deepEqual(fs.readdirSync(paths.dir).sort(), ['rotation.log', 'rotation.log.1']);

  paths.cleanup();
});

test('a broken log path disables logging instead of throwing', () => {
  const logger = new Logger(null);
  assert.doesNotThrow(() => logger.log({ event: 'rotation' }));
});

test('no debug output unless enabled', () => {
  const logger = new Logger(null, { debug: false });
  assert.equal(logger.debugEnabled, false);
});
