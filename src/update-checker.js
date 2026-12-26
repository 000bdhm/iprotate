'use strict';

const fetch = require('node-fetch');
const readline = require('node:readline');
const ui = require('./ui');
const { CURRENT_VERSION, compareVersions, isNewer, parseVersion } = require('./version');

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5_000;

function askQuestion(rl, question) {
  return new Promise(resolve => {
    rl.question(question, answer => resolve(answer.trim().toLowerCase()));
  });
}

/**
 * Pick the newest release worth offering, or null when nothing is newer.
 * Without `beta` only full releases count, and the tag is checked as well: a beta
 * published without GitHub's pre-release tick is still a beta.
 */
function pickUpdate(releases, { beta = false, current = CURRENT_VERSION } = {}) {
  const [newest] = releases
    .filter(({ draft, prerelease, tag_name: tag }) => {
      const version = parseVersion(tag);
      return version && !draft && (beta || (!prerelease && !version.prerelease));
    })
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name));

  if (!newest || !isNewer(newest.tag_name, current)) return null;

  const setup = (newest.assets || []).find(asset => /^iprotate-.*-setup\.exe$/i.test(asset.name));
  const [, sha256] = /^sha256:([0-9a-f]{64})$/.exec(setup?.digest || '') || [];

  return {
    version: newest.tag_name.replace(/^v/, ''),
    url: newest.html_url,
    name: newest.name,
    notes: newest.body,
    // Without a checksum the file cannot be verified, so it is not offered for installing.
    installer: sha256 ? { url: setup.browser_download_url, size: setup.size, sha256 } : null,
  };
}

/**
 * Ask GitHub for a newer release. Throws when GitHub cannot be asked, so a caller can
 * tell "up to date" from "could not check".
 */
async function findUpdate(config, { agent, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const repo = config.get('githubRepo');
  if (!repo) return null;

  // shortcut: reads the newest 100 releases, page through them if the repo ever has more betas than that
  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, {
    headers: { 'User-Agent': `iprotate-cli/${CURRENT_VERSION}`, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(timeout),
    agent,
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);

  return pickUpdate(await res.json(), { beta: config.get('betaUpdates') === true });
}

/** The CLI's check: at most once a day, and silent when GitHub is out of reach. */
async function checkForUpdates(config, { force = false } = {}) {
  if (!config.get('githubRepo')) return null;

  if (!force) {
    const last = config.get('lastUpdateCheck');
    if (typeof last === 'number' && Date.now() - last < CHECK_INTERVAL_MS) return null;
  }

  config.set('lastUpdateCheck', Date.now());

  return findUpdate(config).catch(() => null);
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

module.exports = { run, checkForUpdates, findUpdate, pickUpdate, promptUpdate, CHECK_INTERVAL_MS };
