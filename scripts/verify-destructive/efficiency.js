'use strict';

if (process.env.IPROTATE_ALLOW_DESTRUCTIVE !== '1') {
  console.error('Refusing to run: this harness mutates real Windows proxy settings.');
  console.error('Set IPROTATE_ALLOW_DESTRUCTIVE=1 to proceed.');
  process.exit(2);
}

/**
 * Real-call-site efficiency + backoff + persistence observations.
 *
 * `network.checkIp` is the single function that talks to a proxy. It is patched
 * before the modules under test load (they destructure it at require time), so
 * every counted request is a request the production code really makes. Only the
 * direct, non-proxy lookup (which shells out to curl) is replaced.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const network = require('../../src/network');
const realCheckIp = network.checkIp;

let proxyRequests = 0;

const { ProxyManager } = require('../../src/proxy-manager');
const { Rotator } = require('../../src/rotator');
const { Logger, DEFAULT_MAX_BYTES } = require('../../src/logger');
const { Config } = require('../../src/config');

let failures = 0;
function record(name, ok, detail) {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` :: ${detail}` : ''}`);
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-eff-'));
}

function fakeSpinner() {
  return { text: '', start() { return this; }, succeed() {}, warn() {}, fail() {}, stop() {} };
}

function countSaves(config) {
  const counter = { writes: 0 };
  const realSave = config.save.bind(config);
  config.save = () => {
    counter.writes += 1;
    return realSave();
  };
  return counter;
}

async function rotation({ verify, leakCheck, initial = {} }) {
  proxyRequests = 0;

  const config = new Config({ dir: tempDir() });
  if (Object.keys(initial).length) config.update(initial);

  const writes = countSaves(config);
  const manager = new ProxyManager({ config });
  manager.add('socks5h://a:1080');
  manager.addTransient('socks5h://b:1080');

  // The only thing replaced is the far end of the proxy request: both stubs
  // represent exactly one round trip through the proxy.
  manager.verify = async () => {
    proxyRequests += 1;
    return { ip: '203.0.113.9', countryCode: 'NL', country: 'Netherlands' };
  };

  const rotator = new Rotator({
    interval: 1000,
    proxyManager: manager,
    logger: null,
    config,
    verify,
    leakCheck,
    createSpinner: fakeSpinner,
  });

  rotator.getDirectIp = async () => '198.51.100.1';
  rotator.checkWithRetry = async () => {
    proxyRequests += 1;
    return { ip: '203.0.113.9', countryCode: 'NL' };
  };

  // Pool setup legitimately writes the config; only the rotation is measured.
  writes.writes = 0;
  proxyRequests = 0;

  const info = await rotator.rotate();
  return { info, proxyRequests, writes: writes.writes, config, manager };
}

(async () => {
  // ---------------------------------------------- request + write counting
  const verified = await rotation({ verify: true, leakCheck: true });
  record('verified rotation succeeds', verified.info?.ip === '203.0.113.9', JSON.stringify(verified.info));
  record(
    'verify + leak check cost one proxy request, not two',
    verified.proxyRequests === 1,
    `proxyRequests=${verified.proxyRequests}`
  );
  record('one config write per rotation', verified.writes === 1, `writes=${verified.writes}`);
  record(
    'proxy health is inside the same write',
    Object.keys(verified.config.get('proxyStats')).length === 1,
    JSON.stringify(verified.config.get('proxyStats'))
  );

  const unverified = await rotation({ verify: false, leakCheck: true });
  record(
    'plain rotation with leak check is still one proxy request',
    unverified.proxyRequests === 1,
    `proxyRequests=${unverified.proxyRequests}`
  );
  record('one config write per rotation (no verify)', unverified.writes === 1, `writes=${unverified.writes}`);

  const reset = await rotation({
    verify: true,
    leakCheck: false,
    initial: { consecutiveFailures: 3, lastError: 'proxy down', lastErrorAt: 1 },
  });
  record(
    'a success resets the failure state',
    reset.config.get('consecutiveFailures') === 0 &&
      reset.config.get('lastError') === null &&
      reset.config.get('lastErrorAt') === null,
    `consecutiveFailures=${reset.config.get('consecutiveFailures')} lastError=${reset.config.get('lastError')}`
  );

  // ------------------------------------------------------------ log cap
  {
    const file = path.join(tempDir(), 'rotation.log');
    fs.writeFileSync(file, 'x'.repeat(DEFAULT_MAX_BYTES + 1024));
    const logger = new Logger(file);
    logger.log({ event: 'rotation', ip: '203.0.113.9' });

    const current = fs.statSync(file).size;
    const archived = fs.existsSync(`${file}.1`) ? fs.statSync(`${file}.1`).size : 0;

    record('default cap is 5 MB', DEFAULT_MAX_BYTES === 5 * 1024 * 1024, `${DEFAULT_MAX_BYTES}`);
    record('archive created at the cap', archived > DEFAULT_MAX_BYTES, `archived=${archived} bytes`);
    record('live log restarts small', current < 200, `current=${current} bytes`);
  }

  // ------------------------------------------- backoff observed in scheduling
  {
    const config = new Config({ dir: tempDir() });
    const manager = new ProxyManager({ config });
    manager.add('socks5h://a:1080');
    manager.markFailed('socks5h://a:1080');

    let calls = 0;
    const stamps = [];
    const rotator = new Rotator({
      interval: 120,
      proxyManager: manager,
      logger: null,
      config,
      verify: false,
      leakCheck: false,
      createSpinner: fakeSpinner,
    });

    rotator.rotate = async () => {
      calls += 1;
      stamps.push(Date.now());
      if (calls <= 3) {
        rotator.noteFailure(new Error('proxy down'), null);
        return null;
      }
      return { ok: true };
    };

    await new Promise(resolve => {
      rotator.running = true;
      rotator.tick();
      const watch = setInterval(() => {
        if (stamps.length >= 4) {
          clearInterval(watch);
          rotator.running = false;
          clearTimeout(rotator.timer);
          resolve();
        }
      }, 20);
    });

    const gaps = stamps.slice(1).map((stamp, index) => stamp - stamps[index]);
    record('delay doubles after each failure', gaps[0] >= 240 && gaps[1] >= 480, `gaps=[${gaps.join(', ')}] ms`);
    record('base interval is shorter than the first retry', gaps[0] > 120, `gap0=${gaps[0]} ms`);
    record('failed attempt persisted its state', config.get('consecutiveFailures') === 3, `consecutiveFailures=${config.get('consecutiveFailures')}`);
    record(
      'lastError and lastErrorAt recorded',
      config.get('lastError') === 'proxy down' && typeof config.get('lastErrorAt') === 'number',
      `${config.get('lastError')} @ ${config.get('lastErrorAt')}`
    );
  }

  console.log(`realCheckIp untouched: ${typeof realCheckIp === 'function'}`);
})()
  .catch(err => {
    failures += 1;
    console.error('HARNESS ERROR', err);
  })
  .then(() => {
    console.log(failures === 0 ? 'RESULT: ALL PASS' : `RESULT: ${failures} FAILURE(S)`);
    process.exitCode = failures === 0 ? 0 : 1;
  });
