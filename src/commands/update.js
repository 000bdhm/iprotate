'use strict';

const animate = require('../animate');
const { Config } = require('../config');
const { CURRENT_VERSION } = require('../version');
const { checkForUpdates } = require('../update-checker');
const ui = require('../ui');

function showSettings(config) {
  const repo = config.get('githubRepo');
  const alwaysYes = config.get('updateAlwaysYes');
  const alwaysNo = config.get('updateAlwaysNo');

  ui.panel('Update settings', [
    ['Repository', repo || 'not set'],
    ['Installed', `v${CURRENT_VERSION}`],
    ['Behaviour', alwaysYes ? 'always allowed' : alwaysNo ? 'disabled' : 'prompt once a day'],
  ]);

  ui.blank();
  ui.muted('iprotate update check          check now');
  ui.muted('iprotate update enable         enable prompts');
  ui.muted('iprotate update disable        disable checks');
  ui.muted('iprotate update set-repo <o/r> set the GitHub repository');
}

module.exports = program => {
  program
    .command('update')
    .description('Check for a newer release or change update settings')
    .argument('[action]', 'check | enable | disable | set-repo')
    .argument('[value]', 'Value for set-repo, e.g. owner/repo')
    .action(async (action, value) => {
      const config = new Config();

      switch (action) {
        case 'check': {
          const spinner = animate.spinner('Checking for updates…').start();
          const info = await checkForUpdates(config, { force: true });
          spinner.stop();

          if (!info) {
            ui.ok(`Up to date (v${CURRENT_VERSION}).`);
            return;
          }

          ui.heading(`Update available: v${CURRENT_VERSION} → v${info.version}`);
          if (info.name) ui.muted(info.name);
          ui.muted(info.url);
          return;
        }

        case 'enable':
          config.set('updateAlwaysNo', false);
          ui.ok('Update checks enabled.');
          return;

        case 'disable':
          config.set('updateAlwaysNo', true);
          config.set('updateAlwaysYes', false);
          ui.ok('Update checks disabled.');
          return;

        case 'set-repo':
          if (!value || !/^[\w.-]+\/[\w.-]+$/.test(value)) {
            ui.fail('Expected owner/repo, e.g. 000bdhm/iprotate');
            process.exitCode = 1;
            return;
          }
          config.set('githubRepo', value);
          ui.ok(`Update checks will use ${value}`);
          return;

        default:
          showSettings(config);
      }
    });
};
