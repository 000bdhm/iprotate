'use strict';

const fetch = require('node-fetch');
const readline = require('node:readline');
const ui = require('./ui');
const { CURRENT_VERSION, isNewer } = require('./version');

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5_000;

function askQuestion(rl, question) {
  return new Promise(resolve => {
    rl.question(question, answer => resolve(answer.trim().toLowerCase()));
  });
}

/**
 * Read the latest published release and compare it with the running version.
 * Returns null when there is no repo configured, no release, or no newer tag.
 */
async function checkForUpdates(config, { force = false } = {}) {
  const repo = config.get('githubRepo');
  if (!repo) return null;

  if (!force) {
    const last = config.get('lastUpdateCheck');
    if (typeof last === 'number' && Date.now() - last < CHECK_INTERVAL_MS) return null;
  }

  config.set('lastUpdateCheck', Date.now());

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { 'User-Agent': `iprotate-cli/${CURRENT_VERSION}`, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;

    const data = await res.json();
    const version = (data.tag_name || '').replace(/^v/, '');
    if (!version) return null;

    let newer;
    try {
      newer = isNewer(version, CURRENT_VERSION);
    } catch {
      return null;
    }

    if (!newer) return null;

    return { version, url: data.html_url, name: data.name, notes: data.body };
  } catch {
    return null;
  }
}

async function promptUpdate(info, config) {
  if (config.get('updateAlwaysNo')) return false;

  const headline = `Update available: v${CURRENT_VERSION} → v${info.version}`;

  if (config.get('updateAlwaysYes')) {
    ui.info(headline);
    ui.muted(info.url);
    return true;
  }

  ui.blank();
  ui.line(ui.style.heading(headline));
  if (info.name) ui.muted(info.name);
  ui.muted(info.url);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    const answer = await askQuestion(
      rl,
      `  Update now? ${ui.style.ok('[Y]es')} ${ui.style.muted('[N]o')} ` +
        `${ui.style.warn('[A]lways')} ${ui.style.muted('[D]isable')} > `
    );

    switch (answer) {
      case '':
      case 'y':
      case 'yes':
        return true;

      case 'a':
      case 'always':
        config.set('updateAlwaysYes', true);
        config.set('updateAlwaysNo', false);
        ui.muted('Saving preference: always offer the update.');
        return true;

      case 'd':
      case 'disable':
        config.set('updateAlwaysNo', true);
        config.set('updateAlwaysYes', false);
        ui.muted('Update checks disabled. Re-enable with: iprotate update enable');
        return false;

      default:
        return false;
    }
  } finally {
    rl.close();
  }
}

/**
 * Non-blocking style check that runs after a command finishes.
 * Skipped for non-interactive sessions so scripts and CI never hang on a prompt.
 */
async function run(config) {
  if (!config.get('githubRepo')) return;
  if (!process.stdin.isTTY || !process.stdout.isTTY) return;
  if (process.env.CI) return;

  const info = await checkForUpdates(config);
  if (!info) return;

  if (await promptUpdate(info, config)) {
    ui.info('Download the latest release from:');
    ui.muted(info.url);
  }
}

module.exports = { run, checkForUpdates, promptUpdate, CHECK_INTERVAL_MS };
