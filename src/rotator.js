'use strict';

const { execFile } = require('node:child_process');
const animate = require('./animate');
const ui = require('./ui');
const { checkIp, formatCountryCode } = require('./network');
const { isWindows, supportsSystemProxy } = require('./platform');

const MAX_IP_CHECK_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5_000;
// The direct address only changes when the user's own connection does, so
// there is no reason to look it up on every rotation.
const DIRECT_IP_TTL_MS = 5 * 60 * 1000;
// Cap the retry delay at a multiple of the interval so a dead pool still gets
// retried at a predictable rate instead of drifting towards never.
const MAX_BACKOFF_FACTOR = 8;

let directIpCache = { ip: null, at: 0 };

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Rotates through the configured proxy pool on a fixed interval.
 *
 * Scheduling uses a self-rescheduling timeout rather than setInterval: a slow
 * or retrying rotation must not queue up overlapping attempts. After a failure
 * the next attempt is delayed exponentially (capped at MAX_BACKOFF_FACTOR ×
 * interval) and the failure count is persisted, so `status` shows a pool that
 * has stopped working instead of an app that looks healthy.
 */
class Rotator {
  constructor({
    interval,
    proxyManager,
    logger,
    config,
    verify = false,
    leakCheck = true,
    autoOff = true,
    // The default spinner picks its own verb ("Hopping…") and shows the step
    // text as detail, so the initial text is ignored.
    createSpinner = () => animate.spinner({ verb: true }),
    createWaiter = text => animate.waiter(text),
  }) {
    this.interval = interval;
    this.proxyManager = proxyManager;
    this.logger = logger;
    this.config = config;
    this.verify = verify;
    this.leakCheck = leakCheck;
    this.autoOff = autoOff;
    this.createSpinner = createSpinner;
    this.createWaiter = createWaiter;
    this.currentSpinner = null;
    this.waiter = null;

    this.running = false;
    this.timer = null;
    this.rotationCount = 0;
    this.failures = 0;
    this.consecutiveFailures = Number(config ? config.get('consecutiveFailures', 0) : 0) || 0;
    this.lastError = config ? config.get('lastError', null) : null;
  }

  /** How long to wait before the next attempt. */
  retryDelay() {
    if (this.consecutiveFailures <= 0) return this.interval;
    return this.interval * Math.min(2 ** this.consecutiveFailures, MAX_BACKOFF_FACTOR);
  }

  start() {
    if (this.running) {
      ui.warn('Rotation is already running.');
      return;
    }

    this.running = true;

    ui.panel('IP rotation started', [
      ['Interval', `${Math.round(this.interval / 1000)}s`],
      ['Proxies', `${this.proxyManager.size}`],
      ['Verify proxies', this.verify ? 'yes' : 'no'],
      ['DNS leak check', this.leakCheck ? 'yes' : 'no'],
      ['Restore proxy on exit', this.autoOff ? 'yes' : 'no'],
    ]);
    ui.info(`Press ${ui.style.accent('Ctrl+C')} to stop.`);

    process.once('SIGINT', () => this.stop());
    process.once('SIGTERM', () => this.stop());

    this.tick();
  }

  async tick() {
    if (!this.running) return;

    this.stopWaiting();

    try {
      await this.rotate();
    } finally {
      if (this.running) {
        const delay = this.retryDelay();
        this.timer = setTimeout(() => this.tick(), delay);
        this.startWaiting(delay);
        // Keep the process alive between ticks even when stdin is not a TTY
        // (e.g. running under a service manager or with redirected input).
        this.timer.ref?.();
      }
    }
  }

  /** Idle line: "✻ Next rotation in 42s (ctrl+c to stop)". Replaced by the next spinner. */
  startWaiting(delay) {
    this.stopWaiting();

    const until = Date.now() + delay;
    const label = this.consecutiveFailures > 0 ? 'Retrying' : 'Next rotation';

    this.waiter = this.createWaiter(() => `${label} in ${animate.formatDuration(until - Date.now())}`);
    this.waiter.start();
  }

  stopWaiting() {
    if (!this.waiter) return;

    this.waiter.stop();
    this.waiter = null;
  }

  async rotate() {
    const spinner = this.createSpinner('Rotating IP…').start();
    this.currentSpinner = spinner;

    let proxy = null;

    try {
      proxy = this.proxyManager.next();
      if (!proxy) {
        spinner.fail('No proxies available');
        this.noteFailure(new Error('No proxies available'), null);
        return null;
      }

      spinner.text = `Testing proxy ${proxy}`;
      let ipInfo = null;

      if (this.verify) {
        // The verification request already reports the exit address, so reuse
        // it instead of asking a second time through the same proxy.
        const startedAt = Date.now();
        ipInfo = await this.proxyManager.verify(proxy);

        if (!ipInfo) {
          spinner.warn(`Proxy is unreachable, skipping: ${proxy}`);
          this.noteFailure(new Error(`Proxy is unreachable: ${proxy}`), proxy);
          return null;
        }

        this.proxyManager.recordSuccess(proxy, { latencyMs: Date.now() - startedAt, persist: false });
      }

      spinner.text = 'Checking the new address';
      ipInfo = ipInfo || (await this.checkWithRetry(proxy, spinner));

      if (this.leakCheck && (await this.checkDnsLeak(ipInfo.ip))) {
        spinner.warn('DNS leak detected: traffic may be exiting through your real IP');
      }

      this.rotationCount += 1;
      this.clearFailures();

      const country = formatCountryCode(ipInfo.countryCode);

      spinner.succeed(
        `#${this.rotationCount}  ${ui.style.accent(ipInfo.ip)}${country ? `  ${country}` : ''}`
      );
      ui.sub(`${proxy}${ipInfo.country ? `  ·  ${ipInfo.country}` : ''}${ipInfo.org ? `  ·  ${ipInfo.org}` : ''}`);

      this.record({ event: 'rotation', ...ipInfo, proxy, rotation: this.rotationCount });

      return ipInfo;
    } catch (err) {
      spinner.fail(`Rotation failed: ${err.message}`);

      this.noteFailure(err, proxy);

      if (proxy && proxy.includes('127.0.0.1')) {
        ui.muted(`Tor may still be starting. Retrying in ${Math.round(this.retryDelay() / 1000)}s.`);
      }

      return null;
    }
  }

  /** One place that counts a failure, marks the proxy and persists the reason. */
  noteFailure(err, proxy) {
    this.consecutiveFailures += 1;
    this.failures += 1;
    const message = (err && err.message) ? err.message : String(err);
    this.lastError = message;

    if (proxy) this.proxyManager.markFailed(proxy, { persist: false });

    if (this.config) {
      try {
        this.config.update({
          consecutiveFailures: this.consecutiveFailures,
          lastError: message,
          lastErrorAt: Date.now(),
          proxyStats: this.proxyManager.statsSnapshot
            ? this.proxyManager.statsSnapshot()
            : this.config.get('proxyStats', {}),
        });
      } catch {
        /* a failed config write must not stop rotation */
      }
    }

    this.logger?.log({
      event: 'rotation_failed',
      proxy,
      error: message,
      consecutiveFailures: this.consecutiveFailures,
    });
  }

  /** Reset the failure state in memory; `record()` persists it with the rest. */
  clearFailures() {
    this.consecutiveFailures = 0;
    this.lastError = null;
  }

  async checkWithRetry(proxy, spinner) {
    let lastError;
    const startedAt = Date.now();

    for (let attempt = 1; attempt <= MAX_IP_CHECK_ATTEMPTS; attempt += 1) {
      try {
        const info = await checkIp(proxy);
        this.proxyManager.recordSuccess(proxy, { latencyMs: Date.now() - startedAt, persist: false });
        return info;
      } catch (err) {
        lastError = err;
        if (attempt === MAX_IP_CHECK_ATTEMPTS) break;

        spinner.text = `IP check failed (${err.message}), retry ${attempt}/${MAX_IP_CHECK_ATTEMPTS - 1}`;
        await sleep(RETRY_DELAY_MS);
      }
    }

    throw lastError;
  }

  /**
   * A leak shows up as the proxied request reporting the same address as a
   * direct request, i.e. the proxy did not actually carry the traffic.
   *
   * The proxied address is passed in: it is the one the rotation just verified,
   * so this costs a single direct request instead of two proxied ones.
   */
  async checkDnsLeak(proxiedIp) {
    if (!proxiedIp) return false;

    const directIp = await this.getDirectIp();
    return Boolean(directIp) && proxiedIp === directIp;
  }

  getDirectIp({ force = false } = {}) {
    if (!force && directIpCache.ip && Date.now() - directIpCache.at < DIRECT_IP_TTL_MS) {
      return Promise.resolve(directIpCache.ip);
    }

    const curl = isWindows() ? 'curl.exe' : 'curl';

    return new Promise(resolve => {
      execFile(
        curl,
        ['-s', '--noproxy', '*', '--max-time', '8', 'https://api.ipify.org'],
        { timeout: 10_000, windowsHide: true },
        (err, stdout) => {
          const ip = err ? null : String(stdout || '').trim();
          if (ip) directIpCache = { ip, at: Date.now() };
          resolve(ip || null);
        }
      );
    });
  }

  record(entry) {
    if (this.logger) this.logger.log(entry);
    if (!this.config) return;

    // One atomic write per rotation instead of one per setting, and the failure
    // state is cleared in the same write so `status` never shows a stale error.
    try {
      this.config.update({
        currentProxy: entry.proxy,
        lastIp: entry.ip,
        lastCountryCode: entry.countryCode || null,
        lastCountry: entry.country || null,
        lastRotation: Date.now(),
        consecutiveFailures: 0,
        lastError: null,
        lastErrorAt: null,
        proxyStats: this.proxyManager.statsSnapshot
          ? this.proxyManager.statsSnapshot()
          : this.config.get('proxyStats', {}),
      });
    } catch {
      /* a failed config write must not stop rotation */
    }
  }

  stop() {
    if (!this.running) return;

    this.running = false;
    this.stopWaiting();
    if (this.currentSpinner && typeof this.currentSpinner.stop === 'function') this.currentSpinner.stop();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.config) { try { this.config.set('runningPid', null); } catch { /* best effort */ } }

    ui.panel('IP rotation stopped', [
      ['Rotations', `${this.rotationCount}`],
      ['Failed attempts', `${this.failures}`],
    ]);

    this.restoreNetwork();
    this.logger?.close();
    process.exit(0);
  }

  /**
   * Never leave the machine pointed at a proxy that is about to disappear.
   */
  restoreNetwork() {
    if (!this.autoOff || !supportsSystemProxy()) return;

    try {
      require('./platform').resetSystemProxy();
      ui.muted('System proxy restored to a direct connection.');
    } catch {
      ui.warn('Could not reset the system proxy. Run: iprotate proxy-off');
    }
  }
}

module.exports = { Rotator, MAX_IP_CHECK_ATTEMPTS, RETRY_DELAY_MS, DIRECT_IP_TTL_MS, MAX_BACKOFF_FACTOR };
