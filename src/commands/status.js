'use strict';

const { Config } = require('../config');
const { isProcessAlive } = require('../platform');
const { formatCountryCode } = require('../network');
const tor = require('../tor');
const ui = require('../ui');

module.exports = program => {
  program
    .command('status')
    .description('Show rotation state, current address and proxy')
    .action(() => {
      const config = new Config();
      const pid = Number(config.get('runningPid'));
      const running = isProcessAlive(pid);

      const lastRotation = config.get('lastRotation');
      const lastIp = config.get('lastIp');
      const countryCode = formatCountryCode(config.get('lastCountryCode'));
      const country = config.get('lastCountry');
      const currentProxy = config.get('currentProxy');

      const rows = [['State', running ? `running (pid ${pid})` : 'stopped']];

      if (lastIp) {
        rows.push(['Address', `${lastIp}${countryCode ? `  ${countryCode}` : ''}`]);
        if (country) rows.push(['Country', country]);
      }
      if (currentProxy) rows.push(['Proxy', currentProxy]);
      if (lastRotation) rows.push(['Last rotation', new Date(lastRotation).toLocaleString()]);

      const consecutiveFailures = Number(config.get('consecutiveFailures')) || 0;
      if (consecutiveFailures > 0) {
        rows.push(['Failures', `${consecutiveFailures} in a row`]);
      }

      const lastError = config.get('lastError');
      if (lastError) {
        const lastErrorAt = Number(config.get('lastErrorAt')) || 0;
        rows.push([
          'Last error',
          `${lastError}${lastErrorAt ? `  (${new Date(lastErrorAt).toLocaleString()})` : ''}`,
        ]);
      }

      rows.push(['Pool size', `${config.get('proxies', []).length} saved`]);
      rows.push(['Interval', `${config.get('interval', 120)}s`]);

      const torStatus = process.platform === 'win32' ? tor.status(config.get('torPort', 9050)) : null;
      if (torStatus) {
        rows.push([
          'Tor',
          torStatus.running
            ? `running on ${torStatus.port}${torStatus.bootstrap === 100 ? ' (bootstrapped)' : ''}`
            : `not running on ${torStatus.port}`,
        ]);
      }

      ui.panel('IP rotation status', rows);
      ui.muted(config.file);
    });
};
