'use strict';

const { Command } = require('commander');
const { CURRENT_VERSION } = require('./version');
const ui = require('./ui');

const COMMANDS = [
  require('./commands/start'),
  require('./commands/stop'),
  require('./commands/status'),
  require('./commands/test-ip'),
  require('./commands/proxy'),
  require('./commands/tor'),
  require('./commands/config-cmd'),
  require('./commands/browser'),
  require('./commands/system-proxy'),
  require('./commands/update'),
];

const HOMEPAGE = 'https://github.com/000bdhm/iprotate';

function buildProgram() {
  const program = new Command();

  program
    .name('iprotate')
    .description('Rotate your outbound IP across Tor or a pool of SOCKS5/HTTP proxies.')
    .version(CURRENT_VERSION, '-V, --version', 'Print the version and exit')
    .configureHelp({ sortSubcommands: false })
    .showHelpAfterError('Run "iprotate --help" for usage.')
    .showSuggestionAfterError();

  for (const register of COMMANDS) register(program);

  program.addHelpText('before', ui.banner(CURRENT_VERSION));
  program.addHelpText(
    'after',
    [
      '',
      `  ${ui.style.heading('Examples')}`,
      `    iprotate proxy add socks5h://127.0.0.1:9050`,
      `    iprotate start -i 60 -v`,
      `    iprotate start -f proxies.txt --no-tor`,
      `    iprotate test socks5h://host:1080`,
      `    iprotate proxy-on`,
      '',
      `  ${ui.style.muted(`Documentation  ${HOMEPAGE}`)}`,
      '',
    ].join('\n')
  );

  return program;
}

module.exports = { buildProgram, CURRENT_VERSION, HOMEPAGE };
