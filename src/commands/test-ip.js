'use strict';

const animate = require('../animate');
const { checkIp, formatCountryCode } = require('../network');
const ui = require('../ui');

module.exports = program => {
  program
    .command('test')
    .description('Check which address a proxy exits from')
    .argument('[proxy]', 'Proxy URL, e.g. socks5h://127.0.0.1:9050')
    .option('-p, --proxy <url>', 'Proxy URL (alternative to the positional argument)')
    .action(async (proxyArg, opts) => {
      const proxy = proxyArg || opts.proxy;

      if (!proxy) {
        ui.fail('No proxy given.');
        ui.muted('Usage: iprotate test socks5h://host:port');
        process.exitCode = 1;
        return;
      }

      const spinner = animate.spinner('Checking address…').start();

      try {
        const result = await checkIp(proxy);
        const countryCode = formatCountryCode(result.countryCode);

        spinner.succeed(`Exit address: ${ui.style.accent(result.ip)}${countryCode ? `  ${countryCode}` : ''}`);

        if (result.country) ui.muted(`Country: ${result.country}`);
        if (result.org) ui.muted(`Org:     ${result.org}`);
        ui.muted(`Proxy:   ${proxy}`);
      } catch (err) {
        spinner.fail(`Could not reach the address service: ${err.message}`);
        process.exitCode = 1;
      }
    });
};
