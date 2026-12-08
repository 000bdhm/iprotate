'use strict';

const ui = require('../ui');

module.exports = program => {
  program
    .command('browser')
    .description('Show how to route a browser through Tor')
    .action(() => {
      ui.heading('Browser proxy setup');
      ui.muted('Rotation only affects processes that honour the proxy. Browsers need one of these:');

      ui.blank();
      ui.line(ui.style.accent('Firefox (recommended)'));
      ui.muted('1. Settings → Network Settings → Manual proxy configuration');
      ui.muted('2. SOCKS Host 127.0.0.1, Port 9050, SOCKS v5');
      ui.muted('3. Enable "Proxy DNS when using SOCKS v5"');

      ui.blank();
      ui.line(ui.style.accent('Chrome / Edge'));
      ui.muted('Install FoxyProxy or SwitchyOmega and add a SOCKS5 proxy on 127.0.0.1:9050');

      ui.blank();
      ui.line(ui.style.accent('Whole system'));
      ui.muted('iprotate proxy-on      route system settings through Tor');
      ui.muted('iprotate proxy-off     restore a direct connection');

      ui.blank();
      ui.muted('Verify the result at https://check.torproject.org');
    });
};
