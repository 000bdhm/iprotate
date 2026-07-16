const path = require('path');
const os = require('os');
const fs = require('fs');

class Config {
  constructor() {
    this.configDir = path.join(os.homedir(), '.iprotate');
    this.configFile = path.join(this.configDir, 'config.json');

    if (!fs.existsSync(this.configDir)) {
      fs.mkdirSync(this.configDir, { recursive: true });
    }

    this.data = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.configFile)) {
        return JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
      }
    } catch {}
    return {
      proxies: [],
      interval: 120,
      verify: false,
      leakCheck: true,
      runningPid: null,
      currentProxy: null,
      lastRotation: null
    };
  }

  save() {
    fs.writeFileSync(this.configFile, JSON.stringify(this.data, null, 2));
  }

  get(key, defaultValue) {
    const value = this.data[key];
    return value !== undefined ? value : defaultValue;
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  getAll() {
    return { ...this.data };
  }
}

module.exports = { Config };
