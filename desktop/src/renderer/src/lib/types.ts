export type HistoryEvent = 'rotation' | 'rotation_failed' | 'proxy_failed' | string;

export interface HistoryEntry {
  time: string;
  event: HistoryEvent;
  ip?: string;
  country?: string;
  countryCode?: string;
  proxy?: string;
  org?: string;
  error?: string;
  rotation?: number;
  lat?: number;
  lon?: number;
  city?: string;
}

export interface CurrentLocation {
  ip: string;
  country?: string | null;
  countryCode?: string | null;
  city?: string | null;
  lat?: number | null;
  lon?: number | null;
}

export type SplitMode = 'include' | 'exclude';

export type CloseAction = 'ask' | 'tray' | 'quit';

export interface ShortcutSettings {
  rotate: string;
  killswitch: string;
}

export interface ProxyTestRecord {
  ok: boolean;
  ip?: string | null;
  country?: string | null;
  countryCode?: string | null;
  org?: string | null;
  latency?: number;
  testedAt?: number;
  error?: string | null;
}

export interface ProtectionState {
  supported: boolean;
  admin: boolean;
  killswitch: boolean;
  active: boolean;
  splitTunnel: boolean;
  splitMode: SplitMode;
  splitApps: string[];
  splitSites: string[];
  autoConfigUrl: string | null;
}

export interface SplitPatch {
  enabled?: boolean;
  mode?: SplitMode;
  apps?: string[];
  sites?: string[];
}

export interface PickAppsResult extends ActionResult {
  apps?: string[];
  skipped?: number;
}

export interface AppEntry {
  name: string;
  path: string;
}

export interface ListAppsResult extends ActionResult {
  running?: AppEntry[];
  installed?: AppEntry[];
}

export interface SplitResult extends ActionResult {
  warnings?: string[];
}

export interface UpdateState {
  status:
    | 'idle'
    | 'checking'
    | 'latest'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'installing'
    | 'error';
  version?: string;
  notes?: string | null;
  url?: string;
  percent?: number;
  error?: string;
  auto: boolean;
  checkedAt: number | null;
}

export interface AppState {
  version: string;
  platform: string;
  running: boolean;
  connected: boolean;
  starting: boolean;
  pid: number | null;
  ip: string | null;
  country: string | null;
  countryCode: string | null;
  current: CurrentLocation | null;
  currentProxy: string | null;
  lastRotation: number | null;
  interval: number;
  torPort: number;
  proxies: string[];
  settings: {
    verify: boolean;
    leakCheck: boolean;
    autoOff: boolean;
    autoStart: boolean;
    closeToTray: boolean;
    systemWide: boolean;
    rememberBounds: boolean;
    betaUpdates: boolean;
  };
  tor: {
    running: boolean;
    pid: number | null;
    port: number;
    bootstrap: number | null;
    logFile: string;
    installed: boolean;
    progress: number | null;
  };
  systemProxy: {
    enabled: boolean;
    server: string | null;
    supported: boolean;
  };
  protection: ProtectionState;
  update: UpdateState;
  closeAction: CloseAction;
  shortcuts: ShortcutSettings;
  history: HistoryEntry[];
  proxyTestResults: Record<string, ProxyTestRecord>;
  lastExit: { at: number; code: number; output: string } | null;
  configFile: string;
  logFile: string;
  torLogFile: string;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  hint?: string | null;
}

export interface StartResult extends ActionResult {
  pid?: number;
}

export interface AddProxiesResult extends ActionResult {
  added?: string[];
  rejected?: string[];
}

export interface TestProxyResult extends ActionResult {
  proxy?: string;
  url?: string;
  ip?: string;
  country?: string;
  countryCode?: string;
  org?: string;
  latency?: number;
  testedAt?: number;
}

export interface ShortcutsResult extends ActionResult {
  shortcuts?: ShortcutSettings;
  failures?: Record<string, string>;
  suspended?: boolean;
}

export interface TorResult extends ActionResult {
  alreadyRunning?: boolean;
  stopped?: boolean;
  pid?: number;
  bootstrapped?: boolean;
}

export interface SystemProxyResult extends ActionResult {
  endpoint?: string;
  warnings?: string[];
}

export interface SpeedResult extends ActionResult {
  mbps?: number;
  ms?: number;
  bytes?: number;
  route?: 'proxy' | 'tor' | 'direct';
}

export interface SpeedSample {
  ok: boolean;
  mbps?: number;
  bytes?: number;
  route?: 'proxy' | 'tor' | 'direct';
  error?: string;
}

export interface StorageFile {
  id: string;
  label: string;
  path: string;
  bytes: number;
}

export interface StorageStatsResult extends ActionResult {
  used?: number;
  free?: number | null;
  files?: StorageFile[];
}

export interface SettingsPatch {
  interval?: number;
  torPort?: number;
  verify?: boolean;
  leakCheck?: boolean;
  autoOff?: boolean;
  betaUpdates?: boolean;
}

export interface IprotateApi {
  getState(): Promise<AppState>;
  startRotation(): Promise<StartResult>;
  stopRotation(): Promise<ActionResult>;
  changeIp(): Promise<StartResult>;
  addProxies(text: string): Promise<AddProxiesResult>;
  removeProxy(url: string): Promise<ActionResult>;
  clearProxies(): Promise<ActionResult>;
  testProxy(url: string): Promise<TestProxyResult>;
  testAllProxies(): Promise<{ ok: boolean; testedCount: number; workingCount: number; results: TestProxyResult[]; error?: string }>;
  clearProxyCache(): Promise<ActionResult>;
  getShortcuts(): Promise<ShortcutsResult>;
  setShortcuts(partial: Partial<ShortcutSettings>): Promise<ShortcutsResult>;
  resetShortcuts(): Promise<ShortcutsResult>;
  setShortcutCapture(enabled: boolean): Promise<ActionResult>;
  tor(action: 'start' | 'stop' | 'restart'): Promise<TorResult>;
  setSystemProxy(enabled: boolean): Promise<SystemProxyResult>;
  setKillswitch(enabled: boolean): Promise<ActionResult>;
  setSplitTunnel(patch: SplitPatch): Promise<SplitResult>;
  pickApps(): Promise<PickAppsResult>;
  listApps(): Promise<ListAppsResult>;
  resolveApps(files: string[]): Promise<PickAppsResult>;
  launchApp(program: string): Promise<ActionResult & { unit?: string }>;
  pathForFile(file: File): string;
  saveSettings(partial: SettingsPatch): Promise<ActionResult>;
  setAutoStart(enabled: boolean): Promise<ActionResult>;
  getAutoStart(): Promise<ActionResult & { enabled?: boolean }>;
  setCloseToTray(enabled: boolean): Promise<ActionResult>;
  getCloseToTray(): Promise<ActionResult & { enabled?: boolean }>;
  testSpeed(): Promise<SpeedResult>;
  startSpeedWatch(): Promise<ActionResult>;
  stopSpeedWatch(): Promise<ActionResult>;
  onSpeedSample(callback: (sample: SpeedSample) => void): () => void;
  getCloseAction(): Promise<ActionResult & { action?: CloseAction }>;
  setCloseAction(action: CloseAction): Promise<ActionResult & { action?: CloseAction }>;
  respondClose(action: 'tray' | 'quit' | 'cancel', remember: boolean): Promise<ActionResult & { action?: CloseAction }>;
  onCloseRequest(callback: () => void): () => void;
  clearLog(): Promise<ActionResult>;
  exportLog(): Promise<ActionResult & { path?: string; count?: number }>;
  clearGeoCache(): Promise<ActionResult>;
  storageStats(): Promise<StorageStatsResult>;
  generateDiagnostics(): Promise<{ ok: boolean; version: string; platform: string; running: boolean; torRunning: boolean; torBootstrap: number | null; proxyPoolSize: number; config: any; lastLogLines: any[]; error?: string }>
  setLanguage(lang: 'en' | 'tr'): Promise<{ ok: boolean }>;
  checkForUpdates(): Promise<ActionResult>;
  installUpdate(): Promise<ActionResult>;
  exportConfig(): Promise<ActionResult & { path?: string }>;
  importConfig(): Promise<ActionResult & { canceled?: boolean; warnings?: string[]; changed?: number }>;
  getRememberWindowBounds(): Promise<boolean>;
  setRememberWindowBounds(enabled: boolean): Promise<ActionResult>;
  setTitleBarTheme(theme: 'light' | 'dark'): Promise<ActionResult>;
  copy(text: string): Promise<ActionResult>;
  openPath(target: 'config' | 'log' | 'torlog'): Promise<ActionResult>;
  onTorProgress(callback: (percent: number) => void): () => void;
}

export type View = 'home' | 'proxies' | 'apps' | 'activity' | 'settings';

declare global {
  interface Window {
    iprotate: IprotateApi;
  }
}
