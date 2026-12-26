'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('iprotate', {
  getState: () => ipcRenderer.invoke('state'),

  startRotation: () => ipcRenderer.invoke('rotation:start'),
  stopRotation: () => ipcRenderer.invoke('rotation:stop'),
  changeIp: () => ipcRenderer.invoke('rotation:change'),

  addProxies: text => ipcRenderer.invoke('proxies:add', text),
  removeProxy: url => ipcRenderer.invoke('proxies:remove', url),
  clearProxies: () => ipcRenderer.invoke('proxies:clear'),
  testProxy: url => ipcRenderer.invoke('proxies:test', url),
  testAllProxies: () => ipcRenderer.invoke('proxies:test-all'),
  clearProxyCache: () => ipcRenderer.invoke('proxies:clear-cache'),

  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  setShortcuts: partial => ipcRenderer.invoke('shortcuts:set', partial),
  resetShortcuts: () => ipcRenderer.invoke('shortcuts:reset'),
  setShortcutCapture: enabled => ipcRenderer.invoke('shortcuts:capture', Boolean(enabled)),

  tor: action => ipcRenderer.invoke('tor:action', action),

  setSystemProxy: enabled => ipcRenderer.invoke('system-proxy:set', enabled),
  setKillswitch: enabled => ipcRenderer.invoke('protection:set-killswitch', Boolean(enabled)),
  setSplitTunnel: patch => ipcRenderer.invoke('protection:set-split', patch),
  pickApps: () => ipcRenderer.invoke('protection:pick-apps'),
  listApps: () => ipcRenderer.invoke('protection:list-apps'),
  resolveApps: files => ipcRenderer.invoke('protection:resolve-apps', files),
  launchApp: program => ipcRenderer.invoke('protection:launch-app', program),
  // A dropped File only exposes its real path through webUtils.
  pathForFile: file => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  saveSettings: partial => ipcRenderer.invoke('settings:save', partial),
  testSpeed: () => ipcRenderer.invoke('speed:test'),
  startSpeedWatch: () => ipcRenderer.invoke('speed:watch:start'),
  stopSpeedWatch: () => ipcRenderer.invoke('speed:watch:stop'),
  onSpeedSample: callback => {
    const listener = (_event, sample) => callback(sample);
    ipcRenderer.on('speed:sample', listener);
    return () => ipcRenderer.removeListener('speed:sample', listener);
  },
  setAutoStart: enabled => ipcRenderer.invoke('app:auto-start:set', enabled),
  getAutoStart: () => ipcRenderer.invoke('app:auto-start:get'),
  setCloseToTray: enabled => ipcRenderer.invoke('app:close-to-tray:set', enabled),
  getCloseToTray: () => ipcRenderer.invoke('app:close-to-tray:get'),
  getCloseAction: () => ipcRenderer.invoke('app:close-action:get'),
  setCloseAction: action => ipcRenderer.invoke('app:close-action:set', action),
  respondClose: (action, remember) =>
    ipcRenderer.invoke('app:close-response', { action, remember: Boolean(remember) }),
  onCloseRequest: callback => {
    const listener = () => callback();
    ipcRenderer.on('app:close-request', listener);
    return () => ipcRenderer.removeListener('app:close-request', listener);
  },
  getRememberWindowBounds: () => ipcRenderer.invoke('window:remember-bounds:get'),
  setRememberWindowBounds: enabled =>
    ipcRenderer.invoke('window:remember-bounds:set', Boolean(enabled)),
  setTitleBarTheme: theme => ipcRenderer.invoke('window:titlebar-theme', theme),

  clearLog: () => ipcRenderer.invoke('log:clear'),
  clearGeoCache: () => ipcRenderer.invoke('cache:clear'),
  exportLog: () => ipcRenderer.invoke('log:export'),
  storageStats: () => ipcRenderer.invoke('storage:stats'),
  generateDiagnostics: () => ipcRenderer.invoke('diagnostics:generate'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  setLanguage: lang => ipcRenderer.invoke('lang:set', lang),
  exportConfig: () => ipcRenderer.invoke('config:export'),
  importConfig: () => ipcRenderer.invoke('config:import'),

  copy: text => ipcRenderer.invoke('clipboard:write', text),
  openPath: target => ipcRenderer.invoke('paths:open', target),

  onTorProgress: callback => {
    const listener = (_event, percent) => callback(percent);
    ipcRenderer.on('tor:progress', listener);
    return () => ipcRenderer.removeListener('tor:progress', listener);
  },
});
