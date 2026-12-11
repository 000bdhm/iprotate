// Copies the built web bundle into the iOS Swift package so `xtool` can ship it.
// Runs after `vite build`; the output is generated and is not committed.
import { access, cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const mobile = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const source = path.join(mobile, 'dist-ios');
const target = path.join(mobile, 'ios', 'Sources', 'IpRotate', 'web');

try {
  await access(path.join(source, 'index.html'));
} catch {
  console.error('mobile/dist-ios/index.html is missing. Run `npm run build:ios` first.');
  process.exit(1);
}

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });

console.log(`Copied ${path.relative(mobile, source)} -> ${path.relative(mobile, target)}`);
