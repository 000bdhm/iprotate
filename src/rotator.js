const chalk = require('chalk');
const ora = require('ora');
const { spawnSync } = require('child_process');
const fetch = require('node-fetch');
const { checkIp, flagEmoji } = require('./network');

const BOX_WIDTH = 40;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function printBox(title, rows) {
  const inner = BOX_WIDTH - 2;
  const top = '  ┌' + '─'.repeat(inner) + '┐';
  const bottom = '  └' + '─'.repeat(inner) + '┘';
  const divider = '  ├' + '─'.repeat(inner) + '┤';

  // pads a line to `width` visible chars, then wraps it in a colored line
  const line = (plainText, coloredText) => {
    const spaces = ' '.repeat(Math.max(0, inner - 2 - plainText.length));
    console.log(chalk.gray('  │ ') + coloredText + spaces + chalk.gray(' │'));
  };

  console.log('\n' + chalk.gray(top));
  line(title, chalk.bold.green(title));
  console.log(chalk.gray(divider));

  const labelWidth = Math.max(...rows.map(([label]) => label.length)) + 2;
  for (const [label, value] of rows) {
    const plain = label + ' '.repeat(labelWidth - label.length) + value;
    const colored = chalk.white(label) + ' '.repeat(labelWidth - label.length) + chalk.cyan(value);
    line(plain, colored);
  }

  console.log(chalk.gray(bottom));
}

class Rotator {
  constructor(options) {
    this.interval = options.interval || 120000;
    this.proxyManager = options.proxyManager;
    this.logger = options.logger;
    this.config = options.config;
    this.verify = options.verify || false;
    this.leakCheck = options.leakCheck !== false;
    this.autoCleanup = options.autoCleanup !== false;
    this.timer = null;
    this.running = false;
    this.rotationCount = 0;
  }

  start() {
    if (this.running) {
      console.log(chalk.yellow('Rotation already running'));
      return;
    }

    this.running = true;

    const rows = [
      ['Interval', `${this.interval / 1000}s`],
      ['Proxies', `${this.proxyManager.proxies.length}`],
      ['Verify', this.verify ? 'Yes' : 'No'],
      ['Leak check', this.leakCheck ? 'Yes' : 'No'],
      ['Auto-off', this.autoCleanup ? 'Yes' : 'No'],
    ];
    printBox('IP Rotator Started', rows);
    console.log(`  Press ${chalk.cyan('Ctrl+C')} to stop\n`);

    this.rotate();

    this.timer = setInterval(() => {
      this.rotate();
    }, this.interval);

    process.on('SIGINT', () => {
      this.stop();
    });
    process.on('SIGTERM', () => {
      this.stop();
    });
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
    if (this.config) {
      this.config.set('runningPid', null);
    }
    printBox('IP Rotator Stopped', [['Total rotations', `${this.rotationCount}`]]);
    console.log();
    this.runCleanup();
    process.exit(0);
  }

  runCleanup() {
    if (!this.autoCleanup) return;

    try {
      spawnSync('netsh', ['winhttp', 'reset', 'proxy'], { stdio: 'ignore', windowsHide: true });
    } catch {}

    try {
      const regPath = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
      spawnSync('REG', ['ADD', regPath, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'], { stdio: 'ignore', windowsHide: true });
      spawnSync('REG', ['DELETE', regPath, '/v', 'ProxyServer', '/f'], { stdio: 'ignore', windowsHide: true });
      spawnSync('REG', ['DELETE', regPath, '/v', 'ProxyOverride', '/f'], { stdio: 'ignore', windowsHide: true });
    } catch {}

    try {
      const gpPath = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Group Policy\\Scripts\\Logoff\\0';
      spawnSync('REG', ['DELETE', gpPath, '/f'], { stdio: 'ignore', windowsHide: true });
    } catch {}

    console.log(chalk.gray('  Proxy disabled, direct connection restored'));
  }

  async rotate() {
    const spinner = ora('Rotating IP...').start();

    try {
      const proxy = this.proxyManager.getNext();
      if (!proxy) {
        spinner.fail('No proxies available');
        return;
      }

      spinner.text = `Testing proxy: ${proxy}`;

      if (this.verify) {
        const alive = await this.proxyManager.verifyProxy(proxy);
        if (!alive) {
          spinner.fail(`Proxy dead: ${proxy}`);
          return;
        }
      }

      spinner.text = 'Checking new IP...';
      const MAX_ATTEMPTS = 3;
      let ipInfo;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          ipInfo = await checkIp(proxy);
          break;
        } catch (err) {
          if (attempt === MAX_ATTEMPTS) throw err;
          spinner.text = `IP check failed (${err.message}), retrying in 5s...`;
          await sleep(5000);
        }
      }

      if (this.leakCheck) {
        const leaked = await this.checkDnsLeak(proxy);
        if (leaked) {
          spinner.warn('DNS leak: your real IP may be visible');
        }
      }

      this.rotationCount++;
      const flag = flagEmoji(ipInfo.countryCode);
      spinner.succeed(
        `${chalk.bold(`#${this.rotationCount}`)}  ` +
        `${flag} ${chalk.cyan(ipInfo.ip)}   ` +
        `${chalk.gray('Proxy')} ${chalk.cyan(proxy)}`
      );

      if (ipInfo.country) {
        console.log(
          chalk.gray(`      ${ipInfo.country}${ipInfo.org ? ' · ' + ipInfo.org : ''}`)
        );
      }

      this.logger.log({
        time: new Date().toISOString(),
        ip: ipInfo.ip,
        proxy,
        country: ipInfo.country,
        rotation: this.rotationCount
      });

      if (this.config) {
        this.config.set('currentProxy', proxy);
        this.config.set('lastIp', ipInfo.ip);
        this.config.set('lastCountryCode', ipInfo.countryCode);
        this.config.set('lastCountry', ipInfo.country);
        this.config.set('lastRotation', Date.now());
      }

    } catch (err) {
      spinner.fail(`Rotation failed: ${err.message}`);
      if ((this.config.get('currentProxy') || '').includes('127.0.0.1')) {
        console.log(chalk.gray('  Tor not ready? Check .tor-data\\tor.log for bootstrap progress.'));
        console.log(chalk.gray('  The next cycle (in ' + Math.round(this.interval / 1000) + 's) will retry automatically.'));
      }
      this.proxyManager.markFailed();
    }
  }

  async checkDnsLeak(proxy) {
    try {
      const agent = this.proxyManager.createAgent(proxy);
      const proxyRes = await fetch('https://api.ipify.org', {
        agent,
        timeout: 8000
      });
      const proxyIp = (await proxyRes.text()).trim();

      const directIp = await this.getDirectIp();

      return proxyIp === directIp;
    } catch {
      return false;
    }
  }

  getDirectIp() {
    return new Promise((resolve, reject) => {
      const child = spawnSync('curl.exe', [
        '-s', '--noproxy', '*',
        '--max-time', '8',
        'https://api.ipify.org'
      ], {
        timeout: 10000,
        windowsHide: true
      });

      if (child.error) {
        if (child.error.code === 'ENOENT') {
          reject(new Error('curl.exe not found on PATH — required for DNS leak checks on Windows'));
        } else {
          reject(child.error);
        }
      } else if (child.status !== 0) {
        reject(new Error(`curl exited with code ${child.status}`));
      } else {
        resolve(child.stdout.toString().trim());
      }
    });
  }
}

module.exports = { Rotator };
