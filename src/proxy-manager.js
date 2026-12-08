'use strict';

const fs = require('node:fs');
const readline = require('node:readline');
const { checkIp, createAgent } = require('./network');

const SUPPORTED_SCHEMES = new Set(['socks5h:', 'socks5:', 'socks4a:', 'socks4:', 'http:', 'https:']);
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const DEFAULT_SCHEME = 'socks5h';

const EMPTY_STATS = Object.freeze({
  failures: 0,
  successes: 0,
  lastSuccess: null,
  lastFailure: null,
  lastLatencyMs: null,
});

class ProxyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProxyError';
  }
}

/**
 * Validate and canonicalise a proxy URL.
 *
 * Accepts `host:port` as shorthand and defaults to SOCKS5 with remote DNS
 * (`socks5h`), which is what keeps DNS queries inside the proxy instead of
 * leaking them to the local resolver.
 */
function normalizeProxyUrl(input) {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ProxyError('A proxy URL is required, for example socks5h://127.0.0.1:9050');
  }

  const raw = input.trim();
  const candidate = SCHEME_RE.test(raw) ? raw : `${DEFAULT_SCHEME}://${raw}`;

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new ProxyError(`Invalid proxy URL: ${raw}`);
  }

  const protocol = url.protocol.toLowerCase();
  if (!SUPPORTED_SCHEMES.has(protocol)) {
    throw new ProxyError(
      `Unsupported proxy scheme "${protocol.replace(':', '')}". Use socks5h, socks5, socks4, http or https.`
    );
  }

  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ProxyError(`Proxy URL needs a valid port (1-65535): ${raw}`);
  }

  if (!url.hostname) {
    throw new ProxyError(`Proxy URL needs a host: ${raw}`);
  }

  const credentials = url.username
    ? `${encodeURIComponent(decodeURIComponent(url.username))}:${encodeURIComponent(decodeURIComponent(url.password))}@`
    : '';
  const host = url.hostname.includes(':') ? `[${url.hostname}]` : url.hostname;

  return `${protocol}//${credentials}${host}:${port}`;
}

/**
 * Keeps the working set of proxies, hands them out in round-robin order and
 * remembers how each one has behaved.
 *
 * Proxies that fail are skipped until the whole pool has been exhausted, at
 * which point the failures are cleared and everything gets another chance. A
 * proxy pool is expected to be flaky, so one dead entry must not stop rotation.
 *
 * Within the set of available proxies the one with the fewest consecutive
 * failures wins, which keeps a proxy that has been working from being skipped
 * behind one that is only just recovering. When every proxy is equally healthy
 * that is exactly plain round-robin, in cursor order.
 */
class ProxyManager {
  constructor({ config, logger } = {}) {
    this.config = config;
    this.logger = logger;
    this.proxies = [];
    this.currentIndex = 0;
    this.failedProxies = new Set();
    this.stats = new Map();

    const savedStats = config ? config.get('proxyStats', {}) : {};

    // Start from the saved pool so a command such as `proxy add` appends to it
    // instead of overwriting it (without persisting during construction).
    for (const proxy of config ? config.get('proxies', []) : []) {
      try {
        const normalized = this.addTransient(proxy);
        const entry = savedStats && typeof savedStats === 'object' ? savedStats[normalized] : null;
        if (entry && typeof entry === 'object') this.stats.set(normalized, { ...EMPTY_STATS, ...entry });
      } catch (err) {
        if (this.logger) this.logger.debug(`Ignoring saved proxy "${proxy}": ${err.message}`);
      }
    }
  }

  get size() {
    return this.proxies.length;
  }

  list() {
    return [...this.proxies];
  }

  /** Health for one proxy, always a complete record. */
  statsFor(proxy) {
    return { ...EMPTY_STATS, ...(this.stats.get(proxy) || {}) };
  }

  /**
   * Record a working exit, which also clears the consecutive failure count.
   * Pass `persist: false` when the caller is about to write the config itself,
   * so a rotation costs one write instead of one per bookkeeping step.
   */
  recordSuccess(proxy, { latencyMs, persist = true } = {}) {
    if (!proxy) return;

    const entry = this.statsFor(proxy);
    entry.successes += 1;
    entry.failures = 0;
    entry.lastSuccess = Date.now();
    if (Number.isFinite(latencyMs)) entry.lastLatencyMs = Math.round(latencyMs);

    this.stats.set(proxy, entry);
    if (persist) this.persistStats();
  }

  /** Current health for every proxy, ready to be persisted with a rotation. */
  statsSnapshot() {
    return Object.fromEntries(this.stats);
  }

  add(proxyUrl) {
    const normalized = normalizeProxyUrl(proxyUrl);

    if (this.proxies.includes(normalized)) {
      return { added: false, proxy: normalized };
    }

    this.proxies.push(normalized);
    this.persist();
    return { added: true, proxy: normalized };
  }

  remove(proxyUrl) {
    let normalized;
    try {
      normalized = normalizeProxyUrl(proxyUrl);
    } catch {
      normalized = String(proxyUrl || '').trim();
    }

    const before = this.proxies.length;
    this.proxies = this.proxies.filter(proxy => proxy !== normalized);
    this.stats.delete(normalized);
    if (this.config) this.config.update({ proxies: this.proxies, proxyStats: this.statsSnapshot() });
    return this.proxies.length !== before;
  }

  clear() {
    this.proxies = [];
    this.failedProxies.clear();
    this.stats.clear();
    this.currentIndex = 0;
    if (this.config) this.config.update({ proxies: this.proxies, proxyStats: this.statsSnapshot() });
  }

  async loadFromFile(filePath) {
    if (!fs.existsSync(filePath)) {
      throw new ProxyError(`Proxy list not found: ${filePath}`);
    }

    const fileStream = fs.createReadStream(filePath);
    const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
    const rejected = [];
    let loaded = 0;

    for await (const line of rl) {
      const entry = line.trim();
      if (!entry || entry.startsWith('#')) continue;

      try {
        const { added } = this.add(entry);
        if (added) loaded += 1;
      } catch (err) {
        rejected.push(`${entry} (${err.message})`);
      }
    }

    return { loaded, rejected, total: this.proxies.length };
  }

  /**
   * Add a proxy to the in-memory pool only, e.g. the derived Tor endpoint,
   * which must never be written back to the user's saved list.
   */
  addTransient(proxyUrl) {
    const normalized = normalizeProxyUrl(proxyUrl);
    if (!this.proxies.includes(normalized)) this.proxies.push(normalized);
    return normalized;
  }

  /**
   * Replace the pool from persisted config, ignoring the legacy
   * `socks5://127.0.0.1:<port>` entry that older versions saved for Tor.
   * The Tor proxy is derived at runtime and never persisted.
   */
  loadFromConfig(port) {
    const legacyTorEntry = `socks5://127.0.0.1:${port}`;
    const saved = this.config ? this.config.get('proxies', []) : [];

    this.proxies = [];

    for (const proxy of saved) {
      if (proxy === legacyTorEntry) continue;

      try {
        this.addTransient(proxy);
      } catch (err) {
        if (this.logger) this.logger.debug(`Skipping saved proxy "${proxy}": ${err.message}`);
      }
    }

    return this.proxies;
  }

  next() {
    if (this.proxies.length === 0) return null;

    // Once every proxy has failed, give the whole pool another chance instead
    // of returning nothing forever.
    if (this.proxies.every(proxy => this.failedProxies.has(proxy))) {
      this.failedProxies.clear();
    }

    let chosen = null;

    for (let offset = 0; offset < this.proxies.length; offset += 1) {
      const index = (this.currentIndex + offset) % this.proxies.length;
      const proxy = this.proxies[index];
      if (this.failedProxies.has(proxy)) continue;

      if (!chosen) {
        chosen = { index, proxy };
        continue;
      }

      // Candidates are already in round-robin order, so a strict "fewer
      // consecutive failures wins" keeps that order whenever health is equal.
      if (this.statsFor(proxy).failures < this.statsFor(chosen.proxy).failures) {
        chosen = { index, proxy };
      }
    }

    if (!chosen) return null;

    this.currentIndex = (chosen.index + 1) % this.proxies.length;
    return chosen.proxy;
  }

  markFailed(proxy, { persist = true } = {}) {
    if (!proxy) return;

    this.failedProxies.add(proxy);

    const entry = this.statsFor(proxy);
    entry.failures += 1;
    entry.lastFailure = Date.now();
    this.stats.set(proxy, entry);
    if (persist) this.persistStats();

    if (this.logger) {
      this.logger.log({
        event: 'proxy_failed',
        proxy,
        failed: this.failedProxies.size,
        pool: this.proxies.length,
        consecutiveFailures: entry.failures,
      });
    }
  }

  /** Returns the address the proxy exits from, or null when it is unreachable. */
  async verify(proxyUrl) {
    try {
      return await checkIp(proxyUrl);
    } catch {
      return null;
    }
  }

  createAgent(proxyUrl) {
    return createAgent(proxyUrl);
  }

  persist() {
    if (this.config) this.config.set('proxies', this.proxies);
  }

  /** Drop stats for proxies that are no longer in the pool, then save once. */
  persistStats() {
    if (!this.config) return;

    for (const proxy of [...this.stats.keys()]) {
      if (!this.proxies.includes(proxy)) this.stats.delete(proxy);
    }

    this.config.update({ proxyStats: this.statsSnapshot() });
  }
}

module.exports = { ProxyManager, ProxyError, normalizeProxyUrl, SUPPORTED_SCHEMES, EMPTY_STATS };
