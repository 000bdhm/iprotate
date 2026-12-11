'use strict';

const animate = require('../animate');
const { Config } = require('../config');
const tor = require('../tor');
const ui = require('../ui');

function reportStatus(port) {
  const status = tor.status(port);

  if (!status.running) {
    ui.info(`Tor is not listening on port ${port}.`);
    ui.muted('Start it with: iprotate tor start');
    return;
  }

  ui.panel('Tor status', [
    ['Listening', `127.0.0.1:${status.port}`],
    ['PID', `${status.pid}`],
    ['Bootstrap', status.bootstrap === null ? 'unknown' : `${status.bootstrap}%`],
    ['Log', status.logFile],
  ]);
}

async function startTor(port) {
  const spinner = animate.spinner('Starting Tor…').start();

  try {
    const result = await tor.start(port, {
      onProgress: percent => {
        spinner.text = `Bootstrapping Tor… ${percent}%`;
      },
    });

    spinner.succeed(
      result.alreadyRunning ? `Tor is already running on port ${port}` : `Tor is ready on port ${port}`
    );
  } catch (err) {
    spinner.fail(err.message);
    if (err.hint) ui.muted(err.hint);
    process.exitCode = 1;
  }
}

function stopTor(port) {
  try {
    const result = tor.stop(port);

    if (result.stopped) ui.ok(`Tor stopped (pid ${result.pid})`);
    else ui.info(`Tor is not running on port ${port}`);
  } catch (err) {
    ui.fail(err.message);
    if (err.hint) ui.muted(err.hint);
    process.exitCode = 1;
  }
}

module.exports = program => {
  program
    .command('tor')
    .description('Manage the Tor process (bundled or system)')
    .argument('[action]', 'start | stop | restart | status', 'status')
    .action(async action => {
      const port = Number(new Config().get('torPort', 9050));

      switch (action) {
        case 'start':
          await startTor(port);
          return;

        case 'stop':
          stopTor(port);
          return;

        case 'restart':
          stopTor(port);
          await startTor(port);
          return;

        case 'status':
          reportStatus(port);
          return;

        default:
          ui.fail(`Unknown action "${action}".`);
          ui.muted('Available actions: start, stop, restart, status');
          process.exitCode = 1;
      }
    });
};
