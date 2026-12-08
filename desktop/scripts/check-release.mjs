// Runs before `npm run pack` / `npm run dist`. electron-builder copies these
// folders into the installer; a missing one produces an app that installs fine
// and then cannot start rotation, so fail early with a clear message instead.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const required = [
  ['bin/iprotate.js', 'the CLI entry point'],
  ['package.json', 'the CLI package manifest'],
  ['src/cli.js', 'the CLI sources'],
  ['node_modules/commander', 'CLI dependencies (run: npm ci --omit=dev in the repo root)'],
  ['.tor-bin/tor.exe', 'the bundled Tor (run: scripts\\setup.bat)'],
];

const missing = required.filter(([path]) => !existsSync(join(root, path)));

if (missing.length) {
  console.error('\nCannot build the installer. Missing from the repo root:\n');
  for (const [path, what] of missing) console.error(`  - ${path}  (${what})`);
  console.error('');
  process.exit(1);
}

console.log('Release inputs found.');
