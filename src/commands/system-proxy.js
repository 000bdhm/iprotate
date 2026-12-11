'use strict';

const path = require('node:path');
const animate = require('../animate');
const { Config } = require('../config');
const platform = require('../platform');
const ui = require('../ui');

const CLEANUP_SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'cleanup.ps1');

function parsePort(raw, fallback) {
  if (raw === undefined) return fallback;

  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return port;
}

module.exports = program => {
  program
    .command('proxy-on')
    .description('Route the whole system through a SOCKS5 proxy (Windows, GNOME on Linux)')
    .option('--host <host>', 'Proxy host', '127.0.0.1')
    .option('--port <port>', 'Proxy port (default: the configured Tor port)')
    .action(opts => {
      const config = new Config();
      let port;

      try {
        port = parsePort(opts.port, Number(config.get('torPort', 9050)));
      } catch (err) {
        ui.fail(err.message);
        process.exitCode = 1;
        return;
      }

      const spinner = animate.spinner('Applying system proxy…').start();

      try {
        const result = platform.applySystemProxy({ host: opts.host, port });
        spinner.succeed(`System proxy enabled: ${result.endpoint}`);

        for (const warning of result.warnings) ui.warn(warning);

        if (platform.registerLogoffCleanup(CLEANUP_SCRIPT)) {
          ui.muted('Logoff cleanup registered, so a crashed session cannot leave you offline.');
        }

        ui.muted('Verify at https://check.torproject.org');
        ui.muted('Undo with: iprotate proxy-off');
      } catch (err) {
        spinner.fail(err.message);
        if (err.hint) ui.muted(err.hint);
        process.exitCode = 1;
      }
    });

  program
    .command('proxy-off')
    .description('Restore a direct connection (Windows, GNOME on Linux)')
    .action(() => {
      const spinner = animate.spinner('Removing system proxy…').start();

      try {
        platform.resetSystemProxy();
        platform.clearLogoffCleanup();
        spinner.succeed('System proxy disabled, direct connection restored');
      } catch (err) {
        spinner.fail(err.message);
        if (err.hint) ui.muted(err.hint);
        process.exitCode = 1;
      }
    });
};
