'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fetch = require('node-fetch');

const { pickUpdate } = require('../src/update-checker');
const { createUpdater } = require('../desktop/src/main/updater');

const BODY = Buffer.alloc(300_000, 'iprotate');
const SHA = createHash('sha256').update(BODY).digest('hex');

function release(tag, { prerelease = false, draft = false, digest = `sha256:${SHA}` } = {}) {
  const name = `iprotate-${tag.slice(1)}-setup.exe`;
  return {
    tag_name: tag,
    prerelease,
    draft,
    html_url: `https://example.test/${tag}`,
    body: `notes ${tag}`,
    assets: [
      { name: 'iprotate-android-debug.apk', browser_download_url: 'x', size: 1, digest },
      { name, browser_download_url: `https://example.test/${name}`, size: BODY.length, digest },
    ],
  };
}

const beta = tag => release(tag, { prerelease: true });
const versionOf = (releases, options) => pickUpdate(releases, options)?.version ?? null;

test('without beta only a full release is offered', () => {
  const releases = [beta('v1.4.0-beta.1'), release('v1.3.0'), beta('v1.3.0-beta.2'), release('v1.2.0')];
  assert.equal(versionOf(releases, { current: '1.2.0' }), '1.3.0');
  assert.equal(versionOf(releases, { current: '1.2.0', beta: true }), '1.4.0-beta.1');
  assert.equal(versionOf(releases, { current: '1.3.0' }), null);
});

test('a beta stays on its version until a newer full release', () => {
  const releases = [beta('v1.2.0-beta.1'), beta('v1.1.0'), release('v1.0.0')];
  assert.equal(versionOf(releases, { current: '1.2.0-beta.1' }), null);
  assert.equal(versionOf([release('v1.2.0'), ...releases], { current: '1.2.0-beta.1' }), '1.2.0');
});

test('with beta on a newer full release still wins, and beta.10 follows beta.9', () => {
  assert.equal(versionOf([beta('v1.3.0-beta.9'), release('v1.3.0')], { current: '1.2.0', beta: true }), '1.3.0');
  assert.equal(
    versionOf([beta('v1.3.0-beta.9'), beta('v1.3.0-beta.10')], { current: '1.3.0-beta.9', beta: true }),
    '1.3.0-beta.10'
  );
});

test('drafts, odd tags and betas published without the tick are not offered as stable', () => {
  const releases = [release('v9.0.0', { draft: true }), release('vnext'), release('v2.0.0-beta.1')];
  assert.equal(versionOf(releases, { current: '1.0.0' }), null);
  assert.equal(versionOf(releases, { current: '1.0.0', beta: true }), '2.0.0-beta.1');
});

test('only an installer with a checksum can be installed', () => {
  assert.equal(pickUpdate([release('v2.0.0')], { current: '1.0.0' }).installer.sha256, SHA);
  assert.equal(pickUpdate([release('v2.0.0', { digest: null })], { current: '1.0.0' }).installer, null);
  assert.equal(pickUpdate([{ ...release('v2.0.0'), assets: [] }], { current: '1.0.0' }).installer, null);
});

/** An updater against a local server; `found` is what GitHub would currently offer. */
async function setup(t, { respond = res => res.end(BODY), canInstall = true, stallMs, spawnError } = {}) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-update-')), 'updates');
  const seen = { downloads: 0, spawned: [], found: null };
  const server = http.createServer((_req, res) => {
    seen.downloads += 1;
    respond(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  });

  const offer = version => ({
    version,
    url: `https://example.test/v${version}`,
    notes: 'notes',
    installer: { url: `http://127.0.0.1:${server.address().port}/${version}`, size: BODY.length, sha256: SHA },
  });
  const updater = createUpdater({
    dir,
    canInstall,
    stallMs,
    fetch,
    find: async () => {
      if (seen.found instanceof Error) throw seen.found;
      return seen.found && offer(seen.found);
    },
    run: (file, args) => {
      seen.spawned.push([path.basename(file), ...args]);
      const child = Object.assign(new EventEmitter(), { unref() {} });
      process.nextTick(() => (spawnError ? child.emit('error', new Error(spawnError)) : child.emit('spawn')));
      return child;
    },
  });
  return { updater, seen, dir };
}

test('downloads, verifies, then installs once', async t => {
  const { updater, seen, dir } = await setup(t);
  seen.found = '2.0.0';
  await assert.rejects(updater.install({ restart: true }), /No update/);

  await updater.check();
  assert.equal(updater.state().status, 'ready');
  assert.deepEqual(fs.readdirSync(dir), ['iprotate-2.0.0-setup.exe']);

  await updater.install({ restart: true });
  await assert.rejects(updater.install({ restart: false }), /No update/);
  assert.deepEqual(seen.spawned, [['iprotate-2.0.0-setup.exe', '/S', '--updated', '--force-run']]);
});

test('a file that does not match its checksum is thrown away', async t => {
  const { updater, seen, dir } = await setup(t, { respond: res => res.end('something else') });
  seen.found = '2.0.0';
  await updater.check();
  assert.equal(updater.state().status, 'error');
  assert.match(updater.state().error, /checksum/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(updater.install({ restart: true }));
  assert.deepEqual(seen.spawned, []);
});

test('a finished download is reused, survives a failed check and goes when withdrawn', async t => {
  const { updater, seen, dir } = await setup(t);
  seen.found = '2.0.0';
  await updater.check();
  await updater.check({ fresh: true });
  assert.equal(seen.downloads, 1);

  seen.found = new Error('offline');
  await updater.check();
  assert.equal(updater.state().status, 'ready');

  seen.found = null;
  await updater.check();
  assert.equal(updater.state().status, 'latest');
  assert.equal(fs.existsSync(dir), false);
});

test('switching channel drops a download that is still running', async t => {
  let started;
  const begun = new Promise(resolve => (started = resolve));
  const { updater, seen, dir } = await setup(t, {
    respond: res => {
      res.write(BODY.subarray(0, 1000));
      started();
    },
  });
  seen.found = '2.0.0-beta.1';
  const first = updater.check();
  await begun;
  assert.equal(updater.state().status, 'downloading');
  assert.equal(updater.check(), first, 'a second check joins the running one');

  seen.found = null;
  await updater.check({ fresh: true });
  assert.equal(updater.state().status, 'latest');
  assert.equal(fs.existsSync(dir), false);
});

test('a download that hangs ends in an error', async t => {
  const { updater, seen } = await setup(t, { respond: res => res.write('x'), stallMs: 150 });
  seen.found = '2.0.0';
  await updater.check();
  assert.deepEqual(updater.state(), { status: 'error', version: '2.0.0', error: 'The download stopped halfway.' });
});

test('an unreachable GitHub is an error, not "up to date"', async t => {
  const { updater, seen } = await setup(t);
  seen.found = new Error('offline');
  await updater.check();
  assert.deepEqual(updater.state(), { status: 'error', version: undefined, error: 'offline' });
});

test('without self-install a new version is only reported', async t => {
  const { updater, seen } = await setup(t, { canInstall: false });
  seen.found = '2.0.0';
  await updater.check();
  assert.equal(updater.state().status, 'available');
  assert.equal(seen.downloads, 0);
});

test('an installer that cannot start is reported', async t => {
  const { updater, seen } = await setup(t, { spawnError: 'blocked' });
  seen.found = '2.0.0';
  await updater.check();
  await assert.rejects(updater.install({ restart: true }), /blocked/);
  assert.equal(updater.state().status, 'error');
});
