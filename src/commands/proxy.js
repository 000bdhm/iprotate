'use strict';

const { Config } = require('../config');
const { ProxyManager } = require('../proxy-manager');
const ui = require('../ui');

const USAGE = {
  add: 'iprotate proxy add <url>',
  remove: 'iprotate proxy remove <url>',
  list: 'iprotate proxy list',
  clear: 'iprotate proxy clear',
};

function listProxies(config) {
  const proxies = config.get('proxies', []);

  if (proxies.length === 0) {
    ui.info('No proxies configured.');
    ui.muted('Add one: iprotate proxy add socks5h://127.0.0.1:9050');
    return;
  }

  ui.heading(`Saved proxies (${proxies.length})`);
  for (const [index, proxy] of proxies.entries()) {
    ui.line(`${ui.style.muted(`${String(index + 1).padStart(2)}.`)} ${ui.style.accent(proxy)}`);
  }
}

function addProxy(config, url) {
  const manager = new ProxyManager({ config });

  try {
    const { added, proxy } = manager.add(url);

    if (added) ui.ok(`Added ${ui.style.accent(proxy)}`);
    else ui.info(`Already configured: ${proxy}`);
  } catch (err) {
    ui.fail(err.message);
    ui.muted('Examples: socks5h://host:1080   http://user:pass@host:8080   host:1080');
    process.exitCode = 1;
  }
}

function removeProxy(config, url) {
  const manager = new ProxyManager({ config });

  if (manager.remove(url)) ui.ok(`Removed ${url}`);
  else {
    ui.warn(`Not in the saved list: ${url}`);
    process.exitCode = 1;
  }
}

module.exports = program => {
  program
    .command('proxy')
    .description('Manage the saved proxy pool (add, remove, list, clear)')
    .argument('[action]', 'add | remove | list | clear', 'list')
    .argument('[url]', 'Proxy URL, e.g. socks5h://host:port')
    .action((action, url) => {
      const config = new Config();

      switch (action) {
        case 'add':
          if (!url) {
            ui.fail('Missing proxy URL.');
            ui.muted(`Usage: ${USAGE.add}`);
            process.exitCode = 1;
            return;
          }
          addProxy(config, url);
          return;

        case 'remove':
          if (!url) {
            ui.fail('Missing proxy URL.');
            ui.muted(`Usage: ${USAGE.remove}`);
            process.exitCode = 1;
            return;
          }
          removeProxy(config, url);
          return;

        case 'clear': {
          const count = config.get('proxies', []).length;
          new ProxyManager({ config }).clear();
          ui.ok(`Cleared ${count} saved ${count === 1 ? 'proxy' : 'proxies'}.`);
          return;
        }

        case 'list':
          listProxies(config);
          return;

        default:
          ui.fail(`Unknown action "${action}".`);
          ui.muted('Available actions: add, remove, list, clear');
          process.exitCode = 1;
      }
    });
};
