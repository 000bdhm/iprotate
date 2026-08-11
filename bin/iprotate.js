#!/usr/bin/env node

const { Command } = require('commander');
const chalk = require('chalk');
const { Rotator } = require('../src/rotator');
const { Config } = require('../src/config');
const { ProxyManager } = require('../src/proxy-manager');
const { Logger } = require('../src/logger');
const pkg = require('../package.json');

const program = new Command();

program
  .name('iprotate')
  .description('Secure IP rotation CLI - rotates your IP via proxy')
  .version(pkg.version);

program
  .command('start')
  .description('Start IP rotation (default: every 2 minutes)')
  .option('-i, --interval <seconds>', 'Rotation interval in seconds', '120')
  .option('-p, --proxy <url>', 'Single proxy URL (socks5h://host:port or http://host:port)')
  .option('-f, --file <path>', 'Proxy list file (one proxy per line)')
  .option('-v, --verify', 'Verify proxy before using', false)
  .option('-l, --log <path>', 'Log file path')
  .option('--no-leak-check', 'Disable DNS leak check')
  .option('--no-auto-off', 'Disable auto proxy-off on exit/shutdown')
  .option('--no-tor', 'Skip auto-starting Tor')
  .option('--tor-port <port>', 'Tor SOCKS port', '9050')
  .action(async (opts) => {
    const config = new Config();
    const logger = new Logger(opts.log);
    const proxyManager = new ProxyManager(config, logger);
    const { isTorRunning, startTor } = require('../tor');

    const torPort = parseInt(opts.torPort);
    const useTor = opts.tor !== false;

    if (opts.proxy) {
      proxyManager.addProxy(opts.proxy);
    } else if (opts.file) {
      await proxyManager.loadFromFile(opts.file);
    } else {
      const savedProxies = config.get('proxies', []);
      // Ignore the old auto-Tor default (local-DNS socks5) that used to be
      // persisted; the Tor proxy is derived and should never be saved.
      const staleDefault = `socks5://127.0.0.1:${torPort}`;
      const userProxies = savedProxies.filter(p => p !== staleDefault);
      if (userProxies.length > 0) {
        userProxies.forEach(p => proxyManager.addProxy(p));
      } else if (useTor) {
        proxyManager.proxies.push(`socks5h://127.0.0.1:${torPort}`);
      } else {
        console.log(chalk.red('No proxies configured. Add one first:'));
        console.log(chalk.white('  iprotate proxy add socks5h://host:port'));
        process.exit(1);
      }
    }

    if (useTor && !isTorRunning(torPort)) {
      const started = startTor(torPort);
      if (!started) {
        console.log(chalk.red('Failed to start Tor. You can:'));
        console.log(chalk.white('  iprotate proxy add socks5h://otherhost:port'));
        console.log(chalk.white('  iprotate start --no-tor'));
        process.exit(1);
      }
    }

    const rotator = new Rotator({
      interval: parseInt(opts.interval) * 1000,
      proxyManager,
      logger,
      config,
      verify: opts.verify,
      leakCheck: opts.leakCheck,
      autoCleanup: opts.autoOff
    });

    config.set('runningPid', process.pid);
    rotator.start();
  });

program
  .command('stop')
  .description('Stop running rotation')
  .action(() => {
    const config = new Config();
    const pid = config.get('runningPid');
    if (pid) {
      try {
        process.kill(pid);
        console.log(chalk.green(`Stopped rotation process (PID: ${pid})`));
        config.set('runningPid', null);
      } catch {
        console.log(chalk.yellow('Rotation process not running'));
        config.set('runningPid', null);
      }
    } else {
      console.log(chalk.yellow('No rotation process running'));
    }
  });

program
  .command('status')
  .description('Show current rotation status')
  .action(async () => {
    const { flagEmoji } = require('../src/network');
    const config = new Config();
    const pid = config.get('runningPid');
    const currentProxy = config.get('currentProxy');
    const lastRotation = config.get('lastRotation');
    const lastIp = config.get('lastIp');
    const lastCountryCode = config.get('lastCountryCode');
    const lastCountry = config.get('lastCountry');
    const proxyCount = config.get('proxies', []).length;

    console.log(chalk.bold('\n  IP Rotation Status'));
    console.log(chalk.white('  ─────────────────────────────'));
    console.log(`  Running:      ${pid ? chalk.green('Yes') : chalk.red('No')}`);
    if (pid) console.log(`  PID:          ${chalk.cyan(pid)}`);
    if (lastIp) {
      const flag = flagEmoji(lastCountryCode);
      console.log(`  IP:           ${flag} ${chalk.cyan(lastIp)}${lastCountry ? chalk.gray(`  (${lastCountry})`) : ''}`);
    }
    if (currentProxy) console.log(`  Current:      ${chalk.cyan(currentProxy)}`);
    if (lastRotation) console.log(`  Last rotate:  ${chalk.cyan(new Date(lastRotation).toLocaleTimeString())}`);
    console.log(`  Proxies:      ${chalk.cyan(proxyCount)}`);
    console.log();
  });

program
  .command('test')
  .description('Test current IP through a proxy')
  .option('-p, --proxy <url>', 'Proxy URL to test')
  .action(async (opts) => {
    const { checkIp, flagEmoji } = require('../src/network');
    const spinner = require('ora')('Checking IP...').start();

    try {
      const result = await checkIp(opts.proxy);
      const flag = flagEmoji(result.countryCode);
      spinner.succeed(`Current IP: ${flag} ${chalk.cyan(result.ip)}`);
      if (result.country) console.log(`  Country: ${chalk.cyan(result.country)}`);
      if (result.org) console.log(`  Org: ${chalk.cyan(result.org)}`);
    } catch (err) {
      spinner.fail(`Failed to check IP: ${err.message}`);
    }
  });

program
  .command('proxy')
  .description('Manage proxy list')
  .argument('[action]', 'add, remove, list, clear')
  .argument('[url]', 'Proxy URL (socks5h://host:port or http://host:port)')
  .action(async (action, url) => {
    const config = new Config();

    if (!action) action = 'list';

    switch (action) {
      case 'add': {
        if (!url) {
          console.log(chalk.red('Usage: iprotate proxy add <url>'));
          console.log(chalk.white('  Example: iprotate proxy add socks5h://127.0.0.1:9050'));
          console.log(chalk.white('  Example: iprotate proxy add http://user:pass@proxy.com:8080'));
          return;
        }
        const { ProxyManager } = require('../src/proxy-manager');
        const normalized = new ProxyManager(config, null).normalizeProxy(url);
        const proxies = config.get('proxies', []);
        if (proxies.includes(normalized)) {
          console.log(chalk.yellow(`Proxy already configured: ${normalized}`));
          return;
        }
        proxies.push(normalized);
        config.set('proxies', proxies);
        console.log(chalk.green(`Added proxy: ${normalized}`));
        break;
      }
      case 'remove': {
        if (!url) {
          console.log(chalk.red('Usage: iprotate proxy remove <url>'));
          return;
        }
        let proxies = config.get('proxies', []);
        proxies = proxies.filter(p => p !== url);
        config.set('proxies', proxies);
        console.log(chalk.green(`Removed proxy: ${url}`));
        break;
      }
      case 'clear': {
        config.set('proxies', []);
        console.log(chalk.green('Cleared all proxies'));
        break;
      }
      case 'list':
      default: {
        const proxies = config.get('proxies', []);
        if (proxies.length === 0) {
          console.log(chalk.yellow('No proxies configured'));
        } else {
          console.log(chalk.bold('\n  Configured Proxies'));
          console.log(chalk.white('  ─────────────────────────────'));
          proxies.forEach((p, i) => {
            console.log(`  ${chalk.cyan(i + 1)}. ${p}`);
          });
          console.log();
        }
        break;
      }
    }
  });

program
  .command('config')
  .description('Show or set configuration')
  .argument('[key]', 'Config key')
  .argument('[value]', 'Config value')
  .action((key, value) => {
    const config = new Config();

    if (!key) {
      const all = config.getAll();
      console.log(chalk.bold('\n  Configuration'));
      console.log(chalk.white('  ─────────────────────────────'));
      Object.entries(all).forEach(([k, v]) => {
        if (k !== 'proxies') {
          console.log(`  ${chalk.cyan(k)}: ${JSON.stringify(v)}`);
        }
      });
      console.log(`  ${chalk.cyan('proxies')}: ${config.get('proxies', []).length} configured`);
      console.log();
      return;
    }

    if (!value) {
      console.log(`${chalk.cyan(key)}: ${JSON.stringify(config.get(key))}`);
      return;
    }

    try {
      config.set(key, JSON.parse(value));
    } catch {
      config.set(key, value);
    }
    console.log(chalk.green(`Set ${key} = ${value}`));
  });

program
  .command('browser')
  .description('Show browser proxy setup instructions')
  .action(() => {
    console.log(chalk.bold('\n  Browser Proxy Setup'));
    console.log(chalk.white('  ─────────────────────────────'));
    console.log(chalk.white('  The CLI rotation only affects CLI tools (curl, node, etc.)'));
    console.log(chalk.white('  To route your browser through Tor:\n'));
    console.log(chalk.cyan('  Firefox:'));
    console.log('    1. Settings → Network Settings → Manual proxy');
    console.log('    2. SOCKS Host: 127.0.0.1  Port: 9050');
    console.log('    3. Check "Proxy DNS when using SOCKS v5"\n');
    console.log(chalk.cyan('  Chrome (via extension):'));
    console.log('    Install "FoxyProxy" → Add SOCKS5 proxy:');
    console.log('    Host: 127.0.0.1  Port: 9050\n');
    console.log(chalk.cyan('  System-wide (recommended):'));
    console.log('    iprotate proxy-on\n');
    console.log(chalk.cyan('  Verify at: https://check.torproject.org'));
    console.log();
  });

program
  .command('update')
  .description('Check for updates or configure update settings')
  .argument('[action]', 'check, enable, disable, set-repo')
  .argument('[value]', 'Value for set-repo (owner/repo)')
  .action(async (action, value) => {
    const config = new Config();
    const updateChecker = require('../src/update-checker');

    switch (action) {
      case 'check': {
        const spinner = require('ora')('Checking for updates...').start();
        const info = await updateChecker.checkForUpdates(config);
        spinner.stop();
        if (info) {
          console.log(chalk.bold.cyan(`\n  Update available: v${updateChecker.CURRENT_VERSION} -> v${info.version}`));
          if (info.name) console.log(chalk.white(`  ${info.name}`));
          console.log(chalk.gray(`  ${info.url}\n`));
        } else {
          console.log(chalk.green(`\n  Up to date (v${updateChecker.CURRENT_VERSION}).\n`));
        }
        break;
      }
      case 'enable':
        config.set('updateAlwaysNo', false);
        console.log(chalk.green('  Update checks enabled.'));
        break;
      case 'disable':
        config.set('updateAlwaysNo', true);
        config.set('updateAlwaysYes', false);
        console.log(chalk.gray('  Update checks disabled.'));
        break;
      case 'set-repo':
        if (!value) {
          console.log(chalk.red('  Usage: iprotate update set-repo owner/repo'));
          break;
        }
        config.set('githubRepo', value);
        console.log(chalk.green(`  GitHub repo set to: ${value}`));
        break;
      default: {
        const repo = config.get('githubRepo');
        const alwaysYes = config.get('updateAlwaysYes');
        const alwaysNo = config.get('updateAlwaysNo');
        console.log(chalk.bold('\n  Update Settings'));
        console.log(chalk.white('  ─────────────────────────────'));
        console.log(`  ${chalk.cyan('Repository')}:    ${repo || chalk.gray('not set (run: iprotate update set-repo owner/repo)')}`);
        console.log(`  ${chalk.cyan('Current version')}: ${updateChecker.CURRENT_VERSION}`);
        console.log(`  ${chalk.cyan('Auto-update')}:    ${alwaysYes ? chalk.green('always yes') : alwaysNo ? chalk.red('disabled') : chalk.yellow('prompt each time')}`);
        console.log();
        console.log('  Commands:');
        console.log('    iprotate update              Show this info');
        console.log('    iprotate update check        Check for new version');
        console.log('    iprotate update enable       Enable update prompts');
        console.log('    iprotate update disable      Disable update checks');
        console.log('    iprotate update set-repo     Set GitHub repo (owner/repo)');
        console.log();
        break;
      }
    }
  });

program
  .command('proxy-on')
  .description('Enable system-wide SOCKS5 proxy (Tor)')
  .option('--port <port>', 'SOCKS5 port', '9050')
  .option('--host <host>', 'SOCKS5 host', '127.0.0.1')
  .action(async (opts) => {
    const { execSync } = require('child_process');
    const spinner = require('ora')('Enabling system proxy...').start();

    try {
      const host = opts.host;
      const port = opts.port;
      const proxyUrl = `socks=${host}:${port}`;

      // Set WinHTTP proxy
      execSync(`netsh winhttp set proxy proxy-server="${proxyUrl}" bypass-list="localhost;127.*;10.*;192.168.*"`, { stdio: 'ignore' });
      spinner.text = 'Setting Internet Settings...';

      // Set IE/System proxy via registry
      const regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
      execSync(`REG ADD "${regPath}" /v ProxyEnable /t REG_DWORD /d 1 /f`, { stdio: 'ignore' });
      execSync(`REG ADD "${regPath}" /v ProxyServer /t REG_SZ /d "${proxyUrl}" /f`, { stdio: 'ignore' });
      execSync(`REG ADD "${regPath}" /v ProxyOverride /t REG_SZ /d "localhost;127.*;10.*;192.168.*" /f`, { stdio: 'ignore' });

      spinner.text = 'Notifying system...';

      // Set env vars for current session
      process.env.HTTP_PROXY = `socks5h://${host}:${port}`;
      process.env.HTTPS_PROXY = `socks5h://${host}:${port}`;
      process.env.ALL_PROXY = `socks5h://${host}:${port}`;

      spinner.succeed('System proxy ENABLED');
      console.log(chalk.gray(`  SOCKS5: ${host}:${port}`));
      console.log(chalk.gray('  Verify: https://check.torproject.org'));
      console.log(chalk.gray('  Disable: iprotate proxy-off'));
      console.log();
    } catch (err) {
      spinner.fail(`Failed to enable proxy: ${err.message}`);
    }
  });

program
  .command('proxy-off')
  .description('Disable system-wide proxy, restore direct connection')
  .action(async () => {
    const { execSync } = require('child_process');
    const spinner = require('ora')('Disabling system proxy...').start();

    try {
      // Clear WinHTTP proxy
      execSync('netsh winhttp reset proxy', { stdio: 'ignore' });
      spinner.text = 'Clearing Internet Settings...';

      // Clear IE/System proxy
      const regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
      execSync(`REG ADD "${regPath}" /v ProxyEnable /t REG_DWORD /d 0 /f`, { stdio: 'ignore' });
      execSync(`REG DELETE "${regPath}" /v ProxyServer /f`, { stdio: 'ignore' });
      execSync(`REG DELETE "${regPath}" /v ProxyOverride /f`, { stdio: 'ignore' });

      // Clear env vars
      delete process.env.HTTP_PROXY;
      delete process.env.HTTPS_PROXY;
      delete process.env.ALL_PROXY;

      spinner.succeed('System proxy DISABLED');
      console.log(chalk.gray('  Direct connection restored'));
      console.log();
    } catch (err) {
      spinner.fail(`Failed to disable proxy: ${err.message}`);
    }
  });

async function main() {
  const args = process.argv.slice(2);
  const isStart = args.includes('start') || args.length === 0;

  await program.parseAsync();

  if (!isStart) {
    const updateChecker = require('../src/update-checker');
    const config = new Config();
    await updateChecker.run(config);
  }
}

main().catch(() => {});
