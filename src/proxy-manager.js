const fs = require('fs');
const readline = require('readline');
const { checkIp, createAgent } = require('./network');

class ProxyManager {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
    this.proxies = [];
    this.currentIndex = 0;
    this.failedProxies = new Set();
  }

  addProxy(url) {
    const normalized = this.normalizeProxy(url);
    if (!this.proxies.includes(normalized)) {
      this.proxies.push(normalized);
      this.saveProxies();
    }
  }

  normalizeProxy(url) {
    url = url.trim();

    if (!url.match(/^((https?|socks[45]h?):\/\/)/)) {
      url = `socks5h://${url}`;
    }

    return url;
  }

  async loadFromFile(filePath) {
    const fileStream = fs.createReadStream(filePath);
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });

    for await (const line of rl) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        this.addProxy(trimmed);
      }
    }

    console.log(`Loaded ${this.proxies.length} proxies from ${filePath}`);
  }

  getNext() {
    if (this.proxies.length === 0) return null;

    let available = this.proxies.filter(p => !this.failedProxies.has(p));
    if (available.length === 0) {
      this.failedProxies.clear();
      available = this.proxies;
    }

    const proxy = available[this.currentIndex % available.length];
    this.currentIndex = (this.currentIndex + 1) % available.length;

    this.config.set('currentProxy', proxy);
    this.config.set('lastRotation', Date.now());

    return proxy;
  }

  markFailed() {
    const proxy = this.config.get('currentProxy');
    if (proxy) {
      this.failedProxies.add(proxy);
      this.logger.log({
        time: new Date().toISOString(),
        event: 'proxy_failed',
        proxy
      });
    }
  }

  async verifyProxy(proxyUrl) {
    try {
      await checkIp(proxyUrl);
      return true;
    } catch {
      return false;
    }
  }

  createAgent(proxyUrl) {
    return createAgent(proxyUrl);
  }

  saveProxies() {
    this.config.set('proxies', this.proxies);
  }
}

module.exports = { ProxyManager };
