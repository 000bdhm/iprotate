export type Phase = 'idle' | 'starting' | 'running' | 'stopping';
export type Mode = 'tor' | 'pool';
export type SplitMode = 'include' | 'exclude';

export interface ProxyTest {
  ok: boolean;
  ip?: string | null;
  country?: string | null;
  countryCode?: string | null;
  org?: string | null;
  latency?: number;
  testedAt?: number;
  error?: string | null;
}

export interface AppState {
  /** Set by the iOS shell; absent on Android and in the mock. */
  platform?: 'android' | 'ios';
  version: string;
  phase: Phase;
  running: boolean;
  starting: boolean;
  stage: 'tor' | 'proxy' | 'tunnel' | 'exit' | null;
  bootstrap: number;
  error: string | null;
  mode: Mode;
  interval: number;
  killswitch: boolean;
  dropOnRotate: boolean;
  ip: string | null;
  country: string | null;
  countryCode: string | null;
  city: string | null;
  org: string | null;
  lat: number | null;
  lon: number | null;
  currentProxy: string | null;
  lastRotation: number | null;
  nextRotation: number | null;
  rotations: number;
  historyRev: number;
  proxies: string[];
  proxyTests: Record<string, ProxyTest>;
  split: { enabled: boolean; mode: SplitMode; apps: string[] };
  traffic: { up: number; down: number };
  system: { alwaysOn: boolean | null; lockdown: boolean | null };
}

export interface HistoryEntry {
  time: string;
  event: 'rotation' | 'rotation_failed' | 'proxy_failed' | string;
  ip?: string;
  country?: string | null;
  countryCode?: string | null;
  city?: string | null;
  org?: string | null;
  proxy?: string;
  error?: string;
  rotation?: number;
  lat?: number;
  lon?: number;
}

export interface AppEntry {
  pkg: string;
  name: string;
  system: boolean;
  icon: string;
}

export interface Result {
  ok: boolean;
  error?: string | null;
}

export interface Api {
  getState(): Promise<AppState>;
  getHistory(opts: { limit: number }): Promise<Result & { entries: HistoryEntry[] }>;
  start(): Promise<Result>;
  stop(): Promise<Result>;
  changeIp(): Promise<Result>;
  saveSettings(p: { interval?: number; mode?: Mode; dropOnRotate?: boolean }): Promise<Result>;
  setKillswitch(p: { enabled: boolean }): Promise<Result>;
  setSplit(p: { enabled?: boolean; mode?: SplitMode; apps?: string[] }): Promise<Result>;
  openVpnSettings(): Promise<Result>;
  clearHistory(): Promise<Result>;
  addProxies(p: { text: string }): Promise<Result & { added: string[]; rejected: string[] }>;
  removeProxy(p: { url: string }): Promise<Result>;
  clearProxies(): Promise<Result>;
  clearProxyCache(): Promise<Result>;
  testProxy(p: { url: string }): Promise<Result & ProxyTest>;
  testAllProxies(): Promise<Result & { testedCount: number; workingCount: number }>;
  listApps(): Promise<Result & { apps: AppEntry[] }>;
}
