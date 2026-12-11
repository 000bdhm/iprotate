'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildRuleset, parseCgroupLine } = require('../desktop/src/main/protection-linux');
const { parseDesktopExec, parseDesktopFile } = require('../desktop/src/main/apps');
const { startupRecovery, saveProxyStateOnStart } = require('../desktop/src/main/crash-recovery');

test('the Linux ruleset blocks by default and allows the tunnel paths', () => {
  const ruleset = buildRuleset({ port: 9050, uid: 1000 });

  assert.match(ruleset, /table inet iprotate \{/);
  assert.match(ruleset, /policy drop;/);
  assert.match(ruleset, /oifname "lo" accept/);
  assert.match(ruleset, /ip daddr 127\.0\.0\.0\/8 accept/);
  assert.match(ruleset, /192\.168\.0\.0\/16/);
  assert.match(ruleset, /udp dport 53 accept/);
  assert.match(ruleset, /meta skuid 1000 tcp dport 9050 accept/);
});

test('without a uid the tunnel port is still allowed', () => {
  const ruleset = buildRuleset({ port: 1234 });

  assert.match(ruleset, /tcp dport 1234 accept/);
  assert.doesNotMatch(ruleset, /meta skuid/);
});

test('bypass cgroups become exceptions and unsafe paths are dropped', () => {
  const ruleset = buildRuleset({
    port: 9050,
    uid: 1000,
    cgroups: [
      { path: 'user.slice/user-1000.slice/user@1000.service/app.slice/iprotate-bypass-browser.scope' },
      { path: 'bad path " accept\nnft flush ruleset' },
      { path: '/user.slice/app.slice/scope.scope', level: 4 },
    ],
  });

  assert.match(
    ruleset,
    /socket cgroupv2 level 5 "user\.slice\/user-1000\.slice\/user@1000\.service\/app\.slice\/iprotate-bypass-browser\.scope" accept/
  );
  assert.match(ruleset, /socket cgroupv2 level 4 "user\.slice\/app\.slice\/scope\.scope" accept/);
  assert.doesNotMatch(ruleset, /nft flush ruleset/);
});

test('a process cgroup is read from /proc in cgroup v2 format', () => {
  assert.equal(parseCgroupLine('0::/system.slice/tor.service\n'), 'system.slice/tor.service');
  assert.equal(
    parseCgroupLine('0::/user.slice/user-1000.slice/user@1000.service/app.slice/iprotate-bypass-app.scope'),
    'user.slice/user-1000.slice/user@1000.service/app.slice/iprotate-bypass-app.scope'
  );
  assert.equal(parseCgroupLine(''), null);
  assert.equal(parseCgroupLine('12:memory:/legacy/v1'), null);
});

test('a Tor service cgroup becomes an exception, so the tunnel stays up', () => {
  const ruleset = buildRuleset({
    port: 9050,
    uid: 1000,
    cgroups: [{ path: 'system.slice/tor.service', level: 2 }],
  });

  assert.match(ruleset, /socket cgroupv2 level 2 "system\.slice\/tor\.service" accept/);
});

test('with system-wide off only the selected app cgroups are filtered', () => {
  const ruleset = buildRuleset({
    port: 9050,
    uid: 1000,
    systemWide: false,
    appCgroups: [
      { path: 'user.slice/user-1000.slice/user@1000.service/app.slice/iprotate-bypass-browser.scope' },
    ],
    cgroups: [{ path: 'system.slice/tor.service', level: 2 }],
  });

  assert.match(ruleset, /policy accept;/);
  assert.doesNotMatch(ruleset, /policy drop;/);
  assert.match(
    ruleset,
    /socket cgroupv2 level 5 "user\.slice\/user-1000\.slice\/user@1000\.service\/app\.slice\/iprotate-bypass-browser\.scope" jump app1/
  );
  assert.match(ruleset, /chain app1 \{/);
  assert.match(ruleset, /drop/);
  // Tor is not touched when only the selected apps are filtered.
  assert.doesNotMatch(ruleset, /system\.slice\/tor\.service/);
});

test('per-app mode ignores unsafe cgroups and leaves everything open when none remain', () => {
  const ruleset = buildRuleset({
    systemWide: false,
    appCgroups: [{ path: 'bad path " accept\nnft flush ruleset' }],
  });

  assert.match(ruleset, /policy accept;/);
  assert.doesNotMatch(ruleset, /jump app/);
  assert.doesNotMatch(ruleset, /nft flush ruleset/);
});

test('a .desktop Exec line becomes an argument list', () => {
  assert.deepEqual(parseDesktopExec('/usr/bin/firefox %u'), ['/usr/bin/firefox']);
  assert.deepEqual(parseDesktopExec('"/opt/My App/app" --flag %F'), ['/opt/My App/app', '--flag']);
  assert.deepEqual(parseDesktopExec('env BAMF_DESKTOP_FILE_HINT=x /usr/bin/app'), [
    'env',
    'BAMF_DESKTOP_FILE_HINT=x',
    '/usr/bin/app',
  ]);
  assert.deepEqual(parseDesktopExec(''), []);
});

test('only the Desktop Entry section of a .desktop file is read', () => {
  const entry = parseDesktopFile(
    [
      '[Desktop Entry]',
      'Name=Files',
      'Exec=nautilus --new-window %U',
      'NoDisplay=true',
      '[Desktop Action new-window]',
      'Name=New Window',
      'Exec=nautilus --new-window /tmp',
    ].join('\n')
  );

  assert.equal(entry.name, 'Files');
  assert.equal(entry.exec, 'nautilus --new-window %U');
  assert.equal(entry.noDisplay, true);
});

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iprotate-recovery-'));

  return {
    markerPath: path.join(dir, 'marker'),
    backupPath: path.join(dir, 'backup.json'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('a saved PAC url is restored as a PAC url, not as an endpoint', () => {
  const paths = scratch();
  const calls = [];
  fs.writeFileSync(paths.markerPath, '{}');
  fs.writeFileSync(
    paths.backupPath,
    JSON.stringify({
      server: null,
      enabled: false,
      autoConfigUrl: 'http://127.0.0.1:38999/iprotate.pac',
    })
  );

  const result = startupRecovery({
    fs,
    platform: {
      isWindows: () => true,
      restoreAutoconfig: url => calls.push(url),
      applySystemProxy: () => calls.push('endpoint'),
      resetSystemProxy: () => calls.push('reset'),
    },
    markerPath: paths.markerPath,
    backupPath: paths.backupPath,
  });

  assert.equal(result.restored, true);
  assert.deepEqual(calls, ['http://127.0.0.1:38999/iprotate.pac']);

  paths.cleanup();
});

test('the backup keeps the PAC url so a crash can restore it', () => {
  const paths = scratch();

  saveProxyStateOnStart({
    fs,
    readSystemProxy: () => ({ enabled: false, server: null }),
    readAutoconfig: () => 'http://127.0.0.1:39000/iprotate.pac',
    markerPath: paths.markerPath,
    backupPath: paths.backupPath,
  });

  const backup = JSON.parse(fs.readFileSync(paths.backupPath, 'utf8'));
  assert.equal(backup.autoConfigUrl, 'http://127.0.0.1:39000/iprotate.pac');

  paths.cleanup();
});
