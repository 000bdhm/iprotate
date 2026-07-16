const fetch = require('node-fetch');
const chalk = require('chalk');
const readline = require('readline');

const CURRENT_VERSION = require('../package.json').version;

function parseVersion(v) {
  return v.replace(/^v/, '').split('.').map(Number);
}

function isNewer(latest, current) {
  const l = parseVersion(latest);
  const c = parseVersion(current);
  for (let i = 0; i < Math.max(l.length, c.length); i++) {
    const a = l[i] || 0;
    const b = c[i] || 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return false;
}

function askQuestion(rl, question) {
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      resolve(answer.trim().toLowerCase());
    });
  });
}

async function checkForUpdates(config) {
  const repo = config.get('githubRepo');
  if (!repo) return null;

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/releases/latest`,
      {
        headers: { 'User-Agent': 'iprotate-cli' },
        timeout: 5000,
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const latest = (data.tag_name || '').replace(/^v/, '');
    if (!latest || !isNewer(latest, CURRENT_VERSION)) return null;
    return { version: latest, url: data.html_url, name: data.name };
  } catch {
    return null;
  }
}

async function promptUpdate(updateInfo, config) {
  const alwaysYes = config.get('updateAlwaysYes');
  const alwaysNo = config.get('updateAlwaysNo');

  if (alwaysYes) {
    console.log(chalk.cyan(`\n  Update available: v${CURRENT_VERSION} -> v${updateInfo.version}`));
    console.log(chalk.gray(`  ${updateInfo.url}`));
    return true;
  }

  if (alwaysNo) return false;

  console.log(chalk.bold.cyan(`\n  Update available: v${CURRENT_VERSION} -> v${updateInfo.version}`));
  if (updateInfo.name) console.log(chalk.white(`  ${updateInfo.name}`));
  console.log(chalk.gray(`  ${updateInfo.url}`));

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    const answer = await askQuestion(
      rl,
      chalk.white('\n  Update now? ') +
      chalk.green('[Y]es ') +
      chalk.red('[N]o ') +
      chalk.yellow('[A]lways yes ') +
      chalk.gray('[D]isable ') +
      chalk.gray('> ')
    );

    switch (answer) {
      case 'y':
      case 'yes':
      case '':
        return true;
      case 'a':
      case 'always':
        config.set('updateAlwaysYes', true);
        config.set('updateAlwaysNo', false);
        console.log(chalk.green('  Will auto-update from now on.'));
        return true;
      case 'd':
      case 'disable':
      case 'no':
      case 'n':
        if (answer === 'd' || answer === 'disable') {
          config.set('updateAlwaysNo', true);
          config.set('updateAlwaysYes', false);
          console.log(chalk.gray('  Update checks disabled. Re-enable: iprotate update enable'));
        }
        return false;
      default:
        return false;
    }
  } finally {
    rl.close();
  }
}

async function run(config) {
  const repo = config.get('githubRepo');
  if (!repo) return;

  const updateInfo = await checkForUpdates(config);
  if (!updateInfo) return;

  const shouldUpdate = await promptUpdate(updateInfo, config);
  if (shouldUpdate) {
    console.log(chalk.cyan(`\n  Download the latest release:`));
    console.log(chalk.white(`  ${updateInfo.url}\n`));
  }
}

module.exports = { run, checkForUpdates, CURRENT_VERSION };
