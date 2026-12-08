'use strict';

const { Config } = require('../config');
const ui = require('../ui');

const KEY_DESCRIPTIONS = {
  interval: 'Seconds between rotations',
  verify: 'Check a proxy is reachable before using it',
  leakCheck: 'Compare the proxied address with a direct request',
  autoOff: 'Restore the system proxy when rotation stops',
  torPort: 'Tor SOCKS port',
  githubRepo: 'owner/repo used for update checks',
};

function parseValue(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function formatValue(value) {
  if (Array.isArray(value)) return `${value.length} saved`;
  if (value === null) return 'not set';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

module.exports = program => {
  program
    .command('config')
    .description('Show or change settings')
    .argument('[key]', 'Setting name')
    .argument('[value]', 'New value')
    .action((key, value) => {
      const config = new Config();

      if (!key) {
        const settings = config.getAll();

        ui.heading('Configuration');
        ui.muted(config.file);
        ui.blank();

        for (const [name, current] of Object.entries(settings)) {
          const description = KEY_DESCRIPTIONS[name] ? `  ${ui.style.muted(KEY_DESCRIPTIONS[name])}` : '';
          ui.line(
            `${ui.style.label(name.padEnd(14))}${ui.style.value(formatValue(current).padEnd(14))}${description}`
          );
        }
        return;
      }

      if (value === undefined) {
        ui.line(`${ui.style.label(key)}  ${ui.style.value(formatValue(config.get(key)))}`);
        return;
      }

      config.set(key, parseValue(value));
      ui.ok(`Set ${key} = ${formatValue(config.get(key))}`);
    });
};
