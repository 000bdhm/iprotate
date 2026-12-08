'use strict';

if (process.env.IPROTATE_ALLOW_DESTRUCTIVE !== '1') {
  console.error('Refusing to run: this harness mutates real Windows proxy settings.');
  console.error('Set IPROTATE_ALLOW_DESTRUCTIVE=1 to proceed.');
  process.exit(2);
}

/**
 * Two-process proof that proxy health and failure state survive a restart.
 * Run once with `write`, once with `read` against the same IPROTATE_DIR.
 */

const path = require('node:path');
const { Config } = require('../../src/config');
const { ProxyManager } = require('../../src/proxy-manager');

const dir = process.env.IPROTATE_DIR;
const mode = process.argv[2];

if (!dir) {
  console.error('IPROTATE_DIR is required');
  process.exit(2);
}

if (mode === 'write') {
  const config = new Config({ dir });
  const manager = new ProxyManager({ config });
  manager.add('socks5h://a:1080');
  manager.add('socks5h://b:1080');
  manager.markFailed('socks5h://a:1080');
  manager.recordSuccess('socks5h://b:1080', { latencyMs: 42 });
  config.update({ consecutiveFailures: 2, lastError: 'boom', lastErrorAt: 1234 });
  console.log('wrote', JSON.stringify(JSON.parse(require('node:fs').readFileSync(path.join(dir, 'config.json'), 'utf8')).proxyStats));
} else {
  const config = new Config({ dir });
  const manager = new ProxyManager({ config });
  const a = manager.statsFor('socks5h://a:1080');
  const b = manager.statsFor('socks5h://b:1080');

  const ok =
    a.failures === 1 &&
    b.successes === 1 &&
    b.lastLatencyMs === 42 &&
    config.get('consecutiveFailures') === 2 &&
    config.get('lastError') === 'boom';

  console.log(JSON.stringify({ a, b, consecutiveFailures: config.get('consecutiveFailures'), lastError: config.get('lastError') }));
  console.log(ok ? 'PASS  health and failure state survive a restart' : 'FAIL  state did not survive');
  process.exitCode = ok ? 0 : 1;
}
