'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path').win32;

const apps = require('../desktop/src/main/apps');

// A tiny in-memory file system: { dir: [names], 'dir\\file': true }
function fakeFs(files, dirs) {
  return {
    existsSync: file => files.has(file),
    readdirSync: dir => {
      if (!dirs.has(dir)) throw new Error('ENOENT');
      return dirs.get(dir).map(([name, isDir]) => ({ name, isDirectory: () => isDir }));
    },
  };
}

test('isProgram accepts programs and rejects everything else', () => {
  assert.equal(apps.isProgram('C:\\x\\Foo.EXE', path), true);
  assert.equal(apps.isProgram('C:\\x\\run.bat', path), true);
  assert.equal(apps.isProgram('C:\\x\\notes.txt', path), false);
  assert.equal(apps.isProgram('C:\\x\\Foo.lnk', path), false);
  assert.equal(apps.isProgram(null, path), false);
});

test('resolveProgram returns existing programs and follows shortcuts', () => {
  const files = new Set(['C:\\Apps\\a.exe', 'C:\\Apps\\b.exe']);
  const deps = {
    fs: fakeFs(files, new Map()),
    path,
    readShortcut: file => (file.endsWith('b.lnk') ? 'C:\\Apps\\b.exe' : ''),
  };

  assert.equal(apps.resolveProgram('C:\\Apps\\a.exe', deps), 'C:\\Apps\\a.exe');
  assert.equal(apps.resolveProgram('D:\\links\\b.lnk', deps), 'C:\\Apps\\b.exe');
  assert.equal(apps.resolveProgram('C:\\Apps\\missing.exe', deps), null);
  assert.equal(apps.resolveProgram('C:\\Apps\\readme.txt', deps), null);
  assert.equal(apps.resolveProgram('', deps), null);
});

test('resolveProgram survives a shortcut that cannot be read', () => {
  const deps = {
    fs: fakeFs(new Set(), new Map()),
    path,
    readShortcut: () => {
      throw new Error('bad shortcut');
    },
  };
  assert.equal(apps.resolveProgram('C:\\x\\broken.lnk', deps), null);
});

test('resolvePrograms dedupes case-insensitively and counts skipped items', () => {
  const files = new Set(['C:\\Apps\\a.exe']);
  const deps = { fs: fakeFs(files, new Map()), path, readShortcut: () => 'c:\\apps\\A.EXE' };

  const result = apps.resolvePrograms(['C:\\Apps\\a.exe', 'D:\\a.lnk', 'C:\\Apps\\nope.exe', 'x.txt'], deps);
  assert.deepEqual(result.apps, ['C:\\Apps\\a.exe']);
  assert.equal(result.skipped, 3);
});

test('scanStartMenu finds nested shortcuts, drops noise and duplicates, sorts by name', () => {
  const root = 'C:\\Start';
  const dirs = new Map([
    [root, [['Zed.lnk', false], ['Tools', true], ['Uninstall Zed.lnk', false]]],
    ['C:\\Start\\Tools', [['alpha.lnk', false], ['Alpha Copy.lnk', false], ['Readme.lnk', false]]],
  ]);
  const files = new Set(['C:\\P\\zed.exe', 'C:\\P\\alpha.exe']);
  const targets = {
    'C:\\Start\\Zed.lnk': 'C:\\P\\zed.exe',
    'C:\\Start\\Uninstall Zed.lnk': 'C:\\P\\unins.exe',
    'C:\\Start\\Tools\\alpha.lnk': 'C:\\P\\alpha.exe',
    'C:\\Start\\Tools\\Alpha Copy.lnk': 'C:\\P\\alpha.exe',
    'C:\\Start\\Tools\\Readme.lnk': 'C:\\P\\alpha.exe',
  };

  const result = apps.scanStartMenu({
    fs: fakeFs(files, dirs),
    path,
    dirs: [root, 'C:\\Missing'],
    readShortcut: file => targets[file],
  });

  assert.deepEqual(result, [
    { name: 'alpha', path: 'C:\\P\\alpha.exe' },
    { name: 'Zed', path: 'C:\\P\\zed.exe' },
  ]);
});

test('parseRunning handles one object, many, junk and excluded paths', () => {
  const many = JSON.stringify([
    { name: 'Firefox', path: 'C:\\FF\\firefox.exe' },
    { name: 'iprotate', path: 'C:\\me\\iprotate.exe' },
    { name: 'Dupe', path: 'c:\\ff\\FIREFOX.exe' },
    { name: 'Not a program', path: 'C:\\x\\thing.dll' },
  ]);

  assert.deepEqual(apps.parseRunning(many, ['C:\\me\\iprotate.exe']), [
    { name: 'Firefox', path: 'C:\\FF\\firefox.exe' },
  ]);
  assert.deepEqual(apps.parseRunning(JSON.stringify({ name: 'One', path: 'C:\\o.exe' })), [
    { name: 'One', path: 'C:\\o.exe' },
  ]);
  assert.deepEqual(apps.parseRunning(''), []);
  assert.deepEqual(apps.parseRunning('not json'), []);
});

test('listRunning returns an empty list when PowerShell fails', async () => {
  const failing = async () => {
    throw new Error('powershell missing');
  };
  assert.deepEqual(await apps.listRunning(failing), []);
});

test('listRunning passes an encoded command and parses the output', async () => {
  let seen;
  const fake = async (command, args) => {
    seen = { command, args };
    return { stdout: JSON.stringify({ name: 'Slack', path: 'C:\\S\\slack.exe' }) };
  };

  const result = await apps.listRunning(fake);
  assert.equal(seen.command, 'powershell.exe');
  assert.ok(seen.args.includes('-EncodedCommand'));
  assert.deepEqual(result, [{ name: 'Slack', path: 'C:\\S\\slack.exe' }]);
});
