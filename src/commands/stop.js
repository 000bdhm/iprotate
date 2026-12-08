'use strict';

const { Config } = require('../config');
const { isProcessAlive, readProcessCommandLine } = require('../platform');
const { classifyRotationProcess } = require('../process-guard');
const ui = require('../ui');

/**
 * Stop the rotation recorded in the config, but only after checking that the
 * pid still belongs to iprotate. The dependencies are injectable so the
 * dangerous path (never signal a reused pid) can be tested without spawning
 * anything.
 */
function stopRecordedRotation({
  config,
  isAlive = isProcessAlive,
  readCommandLine = readProcessCommandLine,
  kill = pid => process.kill(pid),
} = {}) {
  const pid = Number(config.get('runningPid'));

  if (!Number.isInteger(pid) || pid <= 0) return { status: 'none' };

  const alive = isAlive(pid);
  const state = classifyRotationProcess({
    alive,
    commandLine: alive ? readCommandLine(pid) : null,
  });

  if (state === 'stale') {
    config.set('runningPid', null);
    return { status: 'stale', pid };
  }

  if (state === 'reused') {
    // Clearing the record is the whole point: the pid now belongs to something
    // else, so keeping it would only risk signalling that process later.
    config.set('runningPid', null);
    return { status: 'reused', pid };
  }

  try {
    kill(pid);
  } catch (err) {
    return { status: 'failed', pid, error: err.message };
  }

  config.update({ runningPid: null, rotationStartedAt: null });

  return { status: 'stopped', pid, verified: state === 'current' };
}

module.exports = program => {
  program
    .command('stop')
    .description('Stop a running rotation')
    .action(() => {
      const config = new Config();
      const result = stopRecordedRotation({ config });

      switch (result.status) {
        case 'none':
          ui.info('No rotation is running.');
          return;
        case 'stale':
          ui.info(`The recorded process (pid ${result.pid}) is no longer running.`);
          return;
        case 'reused':
          ui.fail(`Refusing to stop pid ${result.pid}: that process is not iprotate.`);
          ui.muted('The saved pid was stale and has been cleared. Stop the rotation manually if it is still running.');
          process.exitCode = 1;
          return;
        case 'failed':
          ui.fail(`Could not stop rotation (pid ${result.pid}): ${result.error}`);
          process.exitCode = 1;
          return;
        default:
          if (!result.verified) {
            ui.warn(`Could not confirm pid ${result.pid} is iprotate; stopped it anyway.`);
          }
          ui.ok(`Stopped rotation (pid ${result.pid}).`);
      }
    });
};

module.exports.stopRecordedRotation = stopRecordedRotation;
