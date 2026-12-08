'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Deep merge: recursively applies source properties onto target.
// Nested objects are merged, not replaced. Arrays are concatenated.
function deepMerge(target, source) {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] !== null &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] !== null &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      result[key] = deepMerge(target[key], source[key]);
    } else if (Array.isArray(source[key]) && Array.isArray(target[key])) {
      result[key] = [...target[key], ...source[key]];
    } else {
      result[key] = source[key];
    }
  }
  return result;
}

const DEFAULTS = Object.freeze({
  configVersion: 1,
  proxies: [],
  interval: 120,
  verify: false,
  leakCheck: true,
  autoOff: true,
  autoStart: true,
  closeToTray: false,
  torPort: 9050,
  githubRepo: '000bdhm/iprotate',
  updateAlwaysYes: false,
  updateAlwaysNo: false,
  lastUpdateCheck: null,
  runningPid: null,
  rotationStartedAt: null,
  currentProxy: null,
  lastRotation: null,
  lastIp: null,
  lastCountry: null,
  lastCountryCode: null,
  consecutiveFailures: 0,
  lastError: null,
  lastErrorAt: null,
  proxyStats: {},
  shortcuts: {
    rotate: 'Alt+R',
    killswitch: 'Alt+K',
  },
  proxyTestResults: {
    lastTest: null,
    lastResult: null,
    history: [],
  },
});

const DEFAULT_CONFIG_DIR = path.join(os.homedir(), '.iprotate');

function migrateConfig(data) {
  if (data.configVersion === undefined) {
    data.configVersion = 1;
  }

  if (data.configVersion === 1) {
    // Ensure new keys exist with defaults
    if (data.autoStart === undefined) data.autoStart = DEFAULTS.autoStart;
    if (data.closeToTray === undefined) data.closeToTray = DEFAULTS.closeToTray;
    if (!data.shortcuts) data.shortcuts = { ...DEFAULTS.shortcuts };
    if (!data.proxyTestResults) data.proxyTestResults = { ...DEFAULTS.proxyTestResults };
  } else if (data.configVersion === 2) {
    // Future migration from v2 to v3, etc.
    if (data.autoStart !== undefined) data.autoStart = data.autoStart;
    if (data.closeToTray !== undefined) data.closeToTray = data.closeToTray;
  }

  return data;
}

/** JSON-backed user configuration, stored in ~/.iprotate/config.json.
 * Reads merge the stored file over DEFAULTS so new keys appear automatically
 * after an upgrade, and writes are atomic (temp file + rename) so an
 * interrupted write can never leave a half-written config behind.
 */

class Config {
  constructor({ dir = DEFAULT_CONFIG_DIR } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'config.json');

    fs.mkdirSync(this.dir, { recursive: true });
    this.data = this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) return { ...DEFAULTS };

    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('config root is not an object');
      }

      const merged = deepMerge(DEFAULTS, parsed);
      merged.proxies = Array.isArray(merged.proxies)
        ? merged.proxies.filter(proxy => typeof proxy === 'string' && proxy.trim() !== '')
        : [];

      return migrateConfig(merged);
    } catch {
      this.quarantine();
      return { ...DEFAULTS };
    }
  }

  /** Move an unreadable config aside instead of deleting it, so the user can
   * recover anything worth keeping.
   */
  quarantine() {
    try {
      fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
    } catch {
      /* nothing sensible to do if even the rename fails */
    }
  }

  save() {
    const tempFile = `${this.file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tempFile, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
      fs.renameSync(tempFile, this.file);
    } catch (err) {
      try { fs.rmSync(tempFile, { force: true }); } catch { /* best effort */ }
      throw err;
    }
  }

  get(key, fallback = DEFAULTS[key]) {
    const value = this.data[key];
    return value === undefined ? fallback : value;
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
    return value;
  }

  /** Apply several keys with a single atomic write instead of one per key. */
  update(patch) {
    Object.assign(this.data, patch || {});
    this.save();
    return this.data;
  }

  unset(key) {
    delete this.data[key];
    this.save();
  }

  getAll() {
    return { ...this.data };
  }

  static get defaults() {
    return DEFAULTS;
  }
}

module.exports = { Config, DEFAULTS, DEFAULT_CONFIG_DIR, deepMerge, migrateConfig };
