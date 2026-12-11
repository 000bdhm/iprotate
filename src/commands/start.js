'use strict';

const path = require('node:path');
const animate = require('../animate');
const { Config } = require('../config');
const { Logger } = require('../logger');
const { ProxyManager } = require('../proxy-manager');
const { Rotator } = require('../rotator');
const tor = require('../tor');
const ui = require('../ui');

const MIN_INTERVAL_SECONDS = 5;

function parseInterval(value) {
  const seconds = Number.parseInt(value, 10);

  if (!Number.isFinite(seconds) || String(seconds) !== String(value).trim()) {
    throw new Error(`Invalid interval "${value}". Pass a whole number of seconds, e.g. -i 60.`);
  }
  if (seconds < MIN_INTERVAL_SECONDS) {
    throw new Error(`Interval must be at least ${MIN_INTERVAL_SECONDS} seconds.`);
  }

  return seconds;
}

async function buildPool(proxyManager, config, { proxy, file, torPort }) {
  if (proxy) {
    proxyManager.add(proxy);
    return;
  }

  if (file) {
    const result = await proxyManager.loadFromFile(file);

    ui.info(`Loaded ${result.loaded} proxies from ${path.basename(file)} (${result.total} in pool)`);
    for (const rejected of result.rejected) ui.warn(`Skipped ${rejected}`);
    return;
  }

  proxyManager.loadFromConfig(torPort);
}

module.exports = program => {
  program
    .command('start')
    .description('Start rotating your outbound IP')
    .option('-i, --interval <seconds>', 'Seconds between rotations (default: 120, or saved config)')
    .option('-p, --proxy <url>', 'Use a single proxy, e.g. socks5h://host:port')
    .option('-f, --file <path>', 'Load a proxy pool from a file (one per line)')
    .option('-v, --verify', 'Check each proxy is reachable before using it')
    .option('-l, --log <path>', 'Write a JSON Lines log to this path')
    .option('--no-log', 'Disable the rotation log')
    .option('--no-leak-check', 'Skip the DNS leak check')
    .option('--no-auto-off', 'Leave the system proxy untouched on exit')
    .option('--no-tor', 'Never start Tor')
    .option('--tor-port <port>', 'Tor SOCKS port (default: 9050)')
    .action(async opts => {
      const config = new Config();

      const intervalSeconds = opts.interval
        ? parseInterval(opts.interval)
        : Math.max(1, Number(config.get('interval', 120)) || 120);
      const interval = Math.max(intervalSeconds, MIN_INTERVAL_SECONDS) * 1000;

      const torPort = Number.parseInt(opts.torPort, 10) || Number(config.get('torPort', 9050));
      const logPath = opts.log === false ? null : opts.log || path.join(config.dir, 'iprotate.log');

      const logger = new Logger(logPath);
      const proxyManager = new ProxyManager({ config, logger });

      await buildPool(proxyManager, config, { proxy: opts.proxy, file: opts.file, torPort });

      // Tor is only used when the user has no proxies of their own, so a saved
      // pool never gets mixed with a locally derived endpoint.
      const usingTor = proxyManager.size === 0 && opts.tor !== false;
      if (usingTor) proxyManager.addTransient(`socks5h://127.0.0.1:${torPort}`);

      if (proxyManager.size === 0) {
        ui.fail('No proxies configured.');
        ui.muted('Add one:      iprotate proxy add socks5h://host:port');
        ui.muted('Or load many: iprotate start -f proxies.txt');
        process.exitCode = 1;
        return;
      }

      if (usingTor) {
        const spinner = animate.spinner('Starting Tor…').start();

        try {
          const result = await tor.start(torPort, {
            onProgress: percent => {
              spinner.text = `Bootstrapping Tor… ${percent}%`;
            },
          });

          spinner.succeed(
            result.alreadyRunning ? `Tor is already running on port ${torPort}` : `Tor is ready on port ${torPort}`
          );
        } catch (err) {
          spinner.fail(err.message);
          if (err.hint) ui.muted(err.hint);
          ui.muted('To rotate without Tor: iprotate start --no-tor');
          process.exitCode = 1;
          return;
        }
      }

      config.update({
        interval: interval / 1000,
        runningPid: process.pid,
        rotationStartedAt: Date.now(),
        consecutiveFailures: 0,
        lastError: null,
        lastErrorAt: null,
      });

      const rotator = new Rotator({
        interval,
        proxyManager,
        logger,
        config,
        verify: Boolean(opts.verify) || Boolean(config.get('verify', false)),
        leakCheck: opts.leakCheck && config.get('leakCheck', true) !== false,
        autoOff: opts.autoOff && config.get('autoOff', true) !== false,
      });

      rotator.start();
    });
};
