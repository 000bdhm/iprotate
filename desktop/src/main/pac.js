'use strict';

/**
 * PAC generation for split tunneling.
 *
 * Both the Windows and the Linux backend write the same script, so a site list
 * behaves the same on either platform. Kept in its own module so neither
 * backend has to require the other.
 */

const PAC_PORTS = [38999, 39000, 39001, 39002, 39003];

/**
 * Reduce a site the user typed to a bare host: "https://Example.com/x" and
 * "*.example.com" both become "example.com".
 */
function cleanSite(site) {
  let value = String(site || '').trim().toLowerCase();
  if (!value) return '';

  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.replace(/[/?#].*$/, '');
  value = value.replace(/:\d+$/, '');
  value = value.replace(/^\*?\./, '');
  value = value.replace(/[^a-z0-9.*_-]/g, '');

  return value === '*' ? '' : value;
}

function buildPac({ port, mode, sites }) {
  const proxy = `SOCKS5 127.0.0.1:${port}`;
  const matched = mode === 'include' ? proxy : 'DIRECT';
  const fallback = mode === 'include' ? 'DIRECT' : proxy;

  const hosts = (sites || []).map(cleanSite).filter(Boolean);
  const rules = hosts.map(
    host =>
      `  if (host === ${JSON.stringify(host)} || shExpMatch(host, ${JSON.stringify(
        `*.${host}`
      )})) return ${JSON.stringify(matched)};`
  );

  return [
    '// iprotate split tunneling - generated automatically, edits are lost',
    'function FindProxyForURL(url, host) {',
    "  if (host === 'localhost' || isPlainHostName(host)) return 'DIRECT';",
    "  if (shExpMatch(host, '127.*') || shExpMatch(host, '10.*') || shExpMatch(host, '192.168.*') || shExpMatch(host, '172.1[6-9].*') || shExpMatch(host, '172.2[0-9].*') || shExpMatch(host, '172.3[01].*')) return 'DIRECT';",
    "  if (/(^|\\.)(local|lan|internal)$/.test(host)) return 'DIRECT';",
    ...rules,
    `  return '${fallback}';`,
    '}',
    '',
  ].join('\n');
}

module.exports = { PAC_PORTS, cleanSite, buildPac };
