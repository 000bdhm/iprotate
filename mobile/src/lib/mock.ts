import {
  siFirefox,
  siGooglechrome,
  siGooglekeep,
  siGooglemaps,
  siGooglemessages,
  siInstagram,
  siSignal,
  siSpotify,
  siTelegram,
  siWhatsapp,
  siYoutube,
} from 'simple-icons';
import type { Api, AppEntry, AppState, HistoryEntry, ProxyTest } from './types';

/**
 * A stand-in for the native layer so the interface can be developed in a desktop browser
 * (`npm run dev`). It is never used on a phone.
 */
const EXITS = [
  { ip: '185.220.101.42', country: 'Germany', countryCode: 'DE', city: 'Berlin', org: 'Zwiebelfreunde e.V.', lat: 52.52, lon: 13.4 },
  { ip: '193.189.100.197', country: 'Sweden', countryCode: 'SE', city: 'Stockholm', org: 'Bahnhof AB', lat: 59.33, lon: 18.07 },
  { ip: '171.25.193.78', country: 'Netherlands', countryCode: 'NL', city: 'Amsterdam', org: 'DFRI', lat: 52.37, lon: 4.9 },
  { ip: '104.244.76.13', country: 'United States', countryCode: 'US', city: 'Ashburn', org: 'FranTech Solutions', lat: 39.04, lon: -77.49 },
  { ip: '45.84.107.60', country: 'France', countryCode: 'FR', city: 'Paris', org: 'OVH SAS', lat: 48.85, lon: 2.35 },
  { ip: '103.251.167.20', country: 'Japan', countryCode: 'JP', city: 'Tokyo', org: 'Sakura Internet', lat: 35.68, lon: 139.69 },
];

function letterIcon(letter: string, hue: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" rx="18" fill="hsl(${hue},55%,45%)"/><text x="36" y="48" font-family="sans-serif" font-size="34" font-weight="700" fill="white" text-anchor="middle">${letter}</text></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

const BRANDS: Record<string, { hex: string; path: string }> = {
  Chrome: siGooglechrome,
  Firefox: siFirefox,
  Instagram: siInstagram,
  Maps: siGooglemaps,
  Messages: siGooglemessages,
  Notes: siGooglekeep,
  Signal: siSignal,
  Spotify: siSpotify,
  Telegram: siTelegram,
  WhatsApp: siWhatsapp,
  YouTube: siYoutube,
};

/** Brand mark on a tinted tile, the way a launcher draws it. */
function appIcon(name: string, hue: number): string {
  const b = BRANDS[name];
  if (!b) return letterIcon(name[0], hue);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72" width="72" height="72"><rect width="72" height="72" rx="17" fill="#${b.hex}"/><g transform="translate(15 15) scale(1.75)"><path fill="#fff" d="${b.path}"/></g></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

const APPS: AppEntry[] = ['Chrome', 'Firefox', 'Instagram', 'Maps', 'Messages', 'Notes', 'Signal', 'Spotify', 'Telegram', 'WhatsApp', 'YouTube'].map(
  (name, i) => ({ pkg: `com.example.${name.toLowerCase()}`, name, system: false, icon: appIcon(name, (i * 47) % 360) }),
);

const state: AppState = {
  version: '1.1.0-preview',
  phase: 'idle',
  running: false,
  starting: false,
  stage: null,
  bootstrap: -1,
  error: null,
  mode: 'tor',
  interval: 120,
  killswitch: true,
  dropOnRotate: false,
  ip: null,
  country: null,
  countryCode: null,
  city: null,
  org: null,
  lat: null,
  lon: null,
  currentProxy: null,
  lastRotation: null,
  nextRotation: null,
  rotations: 0,
  historyRev: 0,
  proxies: ['socks5h://203.0.113.7:1080', 'http://198.51.100.22:8080'],
  proxyTests: {},
  split: { enabled: false, mode: 'exclude', apps: [] },
  traffic: { up: 0, down: 0 },
  system: { alwaysOn: null, lockdown: null },
};

const history: HistoryEntry[] = [];
let timer: ReturnType<typeof setInterval> | undefined;
let exitIndex = -1;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function rotate() {
  exitIndex = (exitIndex + 1) % EXITS.length;
  const e = EXITS[exitIndex];
  Object.assign(state, e, {
    currentProxy: state.mode === 'tor' ? 'tor' : state.proxies[0],
    lastRotation: Date.now(),
    nextRotation: Date.now() + state.interval * 1000,
    rotations: state.rotations + 1,
    error: null,
  });
  history.push({ time: new Date().toISOString(), event: 'rotation', ...e, proxy: state.currentProxy ?? 'tor', rotation: state.rotations });
  state.historyRev++;
}

export const mock: Api = {
  async getState() {
    if (state.phase === 'running') {
      state.traffic.down += Math.round(Math.random() * 180_000);
      state.traffic.up += Math.round(Math.random() * 40_000);
    }
    return structuredClone(state);
  },
  async getHistory({ limit }) {
    return { ok: true, entries: history.slice(-limit) };
  },
  async start() {
    if (state.phase !== 'idle') return { ok: true };
    Object.assign(state, { phase: 'starting', starting: true, stage: 'tor', bootstrap: 0, error: null });
    const tick = setInterval(() => {
      state.bootstrap = Math.min(100, state.bootstrap + 9);
      if (state.bootstrap >= 100) {
        clearInterval(tick);
        state.stage = 'exit';
        setTimeout(() => {
          Object.assign(state, { phase: 'running', running: true, starting: false, stage: null });
          rotate();
          timer = setInterval(rotate, Math.min(state.interval, 20) * 1000);
        }, 700);
      }
    }, 350);
    return { ok: true };
  },
  async stop() {
    clearInterval(timer);
    Object.assign(state, { phase: 'idle', running: false, starting: false, stage: null, bootstrap: -1, ip: null, country: null, countryCode: null, city: null, org: null, lat: null, lon: null, currentProxy: null, nextRotation: null, traffic: { up: 0, down: 0 } });
    return { ok: true };
  },
  async changeIp() {
    await wait(900);
    rotate();
    return { ok: true };
  },
  async saveSettings(p) {
    Object.assign(state, p);
    return { ok: true };
  },
  async setKillswitch({ enabled }) {
    state.killswitch = enabled;
    return { ok: true };
  },
  async setSplit(p) {
    state.split = { ...state.split, ...p };
    return { ok: true };
  },
  async openVpnSettings() {
    return { ok: true };
  },
  async clearHistory() {
    history.length = 0;
    state.historyRev++;
    return { ok: true };
  },
  async addProxies({ text }) {
    const added: string[] = [];
    const rejected: string[] = [];
    for (const t of text.split(/[\s,;]+/).filter(Boolean)) {
      if (/^(\w+:\/\/)?[\w.-]+:\d{1,5}$/.test(t)) {
        const url = /:\/\//.test(t) ? t : `socks5h://${t}`;
        if (!state.proxies.includes(url)) {
          state.proxies.push(url);
          added.push(url);
        }
      } else rejected.push(t);
    }
    return { ok: true, added, rejected };
  },
  async removeProxy({ url }) {
    state.proxies = state.proxies.filter((p) => p !== url);
    delete state.proxyTests[url];
    return { ok: true };
  },
  async clearProxies() {
    state.proxies = [];
    state.proxyTests = {};
    return { ok: true };
  },
  async clearProxyCache() {
    state.proxyTests = {};
    return { ok: true };
  },
  async testProxy({ url }) {
    await wait(700);
    const e = EXITS[Math.floor(Math.random() * EXITS.length)];
    const ok = !url.includes('198.51');
    const r: ProxyTest = ok
      ? { ok, ip: e.ip, country: e.country, countryCode: e.countryCode, org: e.org, latency: 120 + Math.round(Math.random() * 600), testedAt: Date.now() }
      : { ok, error: 'Connection timed out', testedAt: Date.now() };
    state.proxyTests[url] = r;
    return { ...r, ok: r.ok };
  },
  async testAllProxies() {
    let working = 0;
    for (const url of state.proxies) if ((await mock.testProxy({ url })).ok) working++;
    return { ok: true, testedCount: state.proxies.length, workingCount: working };
  },
  async listApps() {
    await wait(500);
    return { ok: true, apps: APPS };
  },
};
