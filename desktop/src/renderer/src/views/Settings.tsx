import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { useLang } from '@/components/lang-provider';
import {
  BookOpen,
  Info,
  Keyboard,
  LifeBuoy,
  Palette,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { AppState, CloseAction, ShortcutSettings, StorageStatsResult } from '@/lib/types';

const REPO_URL = 'https://github.com/000bdhm/iprotate';

type SectionId = 'routing' | 'protection' | 'shortcuts' | 'appearance' | 'application' | 'about';

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS']);

/** Turns a recorded keydown into an Electron accelerator, or null when it is too plain. */
function acceleratorFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;

  const mods: string[] = [];
  if (event.ctrlKey) mods.push('Control');
  if (event.metaKey) mods.push('Super');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');

  const key = event.key;
  let main = '';
  if (/^F([1-9]|1\d|2[0-4])$/.test(key)) main = key;
  else if (/^[a-zA-Z0-9]$/.test(key)) main = key.toUpperCase();
  else if (key === ' ') main = 'Space';
  else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete', 'Enter', 'Tab', 'Backspace'].includes(key)) main = key;

  if (!main) return null;
  // A bare letter would fire while typing anywhere on the machine.
  if (mods.length === 0 && !/^F\d+$/.test(main)) return null;
  return [...mods, main].join('+');
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function Row({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rw">
      <div>
        <strong>{title}</strong>
        <small>{description}</small>
      </div>
      {children}
    </div>
  );
}

export function Settings({
  state,
  onRefresh,
  onClose,
  mapDetail,
  onMapDetail,
}: {
  state: AppState;
  onRefresh: () => Promise<void>;
  onClose?: () => void;
  mapDetail?: number;
  onMapDetail?: (value: number) => void;
}) {
  const { t } = useLang();
  const [active, setActive] = useState<SectionId>('routing');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [interval, setIntervalValue] = useState(String(state.interval));
  const [torPort, setTorPort] = useState(String(state.torPort));
  const [closeAction, setCloseAction] = useState<CloseAction>(state.closeAction || 'ask');
  const [shortcuts, setShortcuts] = useState<ShortcutSettings>(state.shortcuts);
  const [capturing, setCapturing] = useState<keyof ShortcutSettings | null>(null);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [stats, setStats] = useState<StorageStatsResult | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [confirmClearLog, setConfirmClearLog] = useState(false);

  const SECTIONS: { id: SectionId; label: string; group: string; icon: typeof Info }[] = [
    { id: 'routing', label: t.settings.sections.routing, group: t.settings.groups.proxy, icon: SlidersHorizontal },
    { id: 'protection', label: t.settings.sections.protection, group: t.settings.groups.proxy, icon: Shield },
    { id: 'shortcuts', label: t.settings.sections.shortcuts, group: t.settings.groups.interface, icon: Keyboard },
    { id: 'appearance', label: t.settings.sections.appearance, group: t.settings.groups.interface, icon: Palette },
    { id: 'application', label: t.settings.sections.application, group: t.settings.groups.app, icon: Trash2 },
    { id: 'about', label: t.settings.sections.about, group: t.settings.groups.app, icon: Info },
  ];

  const DETAIL_LABELS = [
    t.settings.appearance.detailLow,
    t.settings.appearance.detailMedium,
    t.settings.appearance.detailHigh,
    t.settings.appearance.detailFull,
  ];

  useEffect(() => {
    if (active !== 'application') return;
    let alive = true;
    void window.iprotate.storageStats().then(result => {
      if (alive && result.ok) setStats(result);
    });
    return () => {
      alive = false;
    };
  }, [active]);

  useEffect(() => {
    if (active !== 'shortcuts') return;
    let alive = true;
    void window.iprotate.getShortcuts().then(result => {
      if (alive && result.ok && result.shortcuts) setShortcuts(result.shortcuts);
    });
    return () => {
      alive = false;
    };
  }, [active]);

  // Leaving the dialog while recording must not leave the global keys unregistered.
  useEffect(
    () => () => {
      void window.iprotate.setShortcutCapture(false);
    },
    []
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || capturing) return;
      onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [capturing, onClose]);

  useEffect(() => {
    if (!capturing) return;

    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        cancelCapture();
        return;
      }

      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setShortcutError(t.settings.shortcuts.tooPlain);
        return;
      }
      void saveShortcut(capturing, accelerator);
    };

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing]);

  function note(text: string) {
    setMsg(text);
    window.setTimeout(() => setMsg(current => (current === text ? null : current)), 4000);
  }

  async function saveRouting() {
    const seconds = Number(interval);
    const port = Number(torPort);
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 86400) {
      note(t.settings.routing.badInterval);
      return;
    }
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      note(t.settings.routing.badPort);
      return;
    }

    setBusy(true);
    const result = await window.iprotate.saveSettings({ interval: seconds, torPort: port });
    setBusy(false);
    note(result.ok ? t.settings.routing.saved : result.error || t.settings.routing.saveFailed);
    await onRefresh();
  }

  async function toggleSystemWide() {
    setBusy(true);
    const result = await window.iprotate.setSystemProxy(!state.settings.systemWide);
    setBusy(false);
    note(
      result.ok
        ? state.settings.systemWide
          ? t.settings.routing.systemOff
          : t.settings.routing.systemOn
        : result.error || t.settings.routing.systemFailed
    );
    await onRefresh();
  }

  async function toggleKillswitch() {
    setBusy(true);
    const result = await window.iprotate.setKillswitch(!state.protection.killswitch);
    setBusy(false);
    note(
      result.ok
        ? state.protection.killswitch
          ? t.settings.protection.disarmed
          : t.settings.protection.armed
        : result.error || t.settings.protection.failed
    );
    await onRefresh();
  }

  async function toggleSplitTunnel() {
    setBusy(true);
    const result = await window.iprotate.setSplitTunnel({ enabled: !state.protection.splitTunnel });
    setBusy(false);
    note(
      result.ok
        ? state.protection.splitTunnel
          ? t.settings.protection.splitOff
          : t.settings.protection.splitOn
        : result.error || t.settings.protection.splitFailed
    );
    await onRefresh();
  }

  async function toggleRoutingFlag(key: 'verify' | 'leakCheck' | 'autoOff') {
    setBusy(true);
    const result = await window.iprotate.saveSettings({ [key]: !state.settings[key] });
    setBusy(false);
    note(result.ok ? t.settings.routing.settingSaved : result.error || t.settings.routing.settingFailed);
    await onRefresh();
  }

  async function toggleAutoStart() {
    setBusy(true);
    const result = await window.iprotate.setAutoStart(!state.settings.autoStart);
    setBusy(false);
    note(
      result.ok
        ? state.settings.autoStart
          ? t.settings.application.autoStartOff
          : t.settings.application.autoStartOn
        : result.error || t.settings.application.autoStartFailed
    );
    await onRefresh();
  }

  async function toggleRememberBounds() {
    setBusy(true);
    const result = await window.iprotate.setRememberWindowBounds(!state.settings.rememberBounds);
    setBusy(false);
    note(
      result.ok
        ? state.settings.rememberBounds
          ? t.settings.application.rememberOff
          : t.settings.application.rememberOn
        : result.error || t.settings.application.rememberFailed
    );
    await onRefresh();
  }

  async function beginCapture(name: keyof ShortcutSettings) {
    if (busy) return;
    setShortcutError(null);
    setCapturing(name);
    await window.iprotate.setShortcutCapture(true);
  }

  function cancelCapture() {
    setCapturing(null);
    setShortcutError(null);
    void window.iprotate.setShortcutCapture(false);
  }

  async function saveShortcut(name: keyof ShortcutSettings, accelerator: string) {
    setCapturing(null);
    setBusy(true);
    const result = await window.iprotate.setShortcuts({ [name]: accelerator });
    await window.iprotate.setShortcutCapture(false);
    setBusy(false);

    if (!result.ok) {
      setShortcutError(result.error || t.settings.shortcuts.saveFailed);
      return;
    }
    if (result.shortcuts) setShortcuts(result.shortcuts);
    setShortcutError(null);
    note(t.settings.shortcuts.saved);
    await onRefresh();
  }

  async function resetShortcuts() {
    setBusy(true);
    const result = await window.iprotate.resetShortcuts();
    setBusy(false);

    if (!result.ok) {
      setShortcutError(result.error || t.settings.shortcuts.resetFailed);
      return;
    }
    if (result.shortcuts) setShortcuts(result.shortcuts);
    setShortcutError(null);
    note(t.settings.shortcuts.resetDone);
    await onRefresh();
  }

  async function saveCloseAction() {
    setBusy(true);
    const result = await window.iprotate.setCloseAction(closeAction);
    setBusy(false);
    note(result.ok ? t.settings.application.closeSaved : result.error || t.settings.application.closeFailed);
  }

  async function clearLog() {
    setConfirmClearLog(false);
    const result = await window.iprotate.clearLog();
    note(result.ok ? t.settings.application.logCleared : result.error || t.settings.application.logClearFailed);
    await onRefresh();
  }

  async function exportLog() {
    const result = await window.iprotate.exportLog();
    note(
      result.ok
        ? t.settings.application.exported(result.count ?? 0)
        : result.error || t.settings.application.exportFailed
    );
  }

  async function clearCache() {
    const result = await window.iprotate.clearGeoCache();
    note(result.ok ? t.settings.application.cacheCleared : result.error || t.settings.application.cacheClearFailed);
  }

  async function exportConfig() {
    const result = await window.iprotate.exportConfig();
    note(
      result.ok
        ? t.settings.application.configExported(result.path ?? '')
        : result.error || t.settings.application.configExportFailed
    );
  }

  async function importConfig() {
    const result = await window.iprotate.importConfig();
    if (!result.ok) {
      note(result.error || t.settings.application.configImportFailed);
      return;
    }
    if (result.canceled) return;
    note(
      result.warnings?.length
        ? t.settings.application.configImportedWarnings(result.warnings.join(' '))
        : t.settings.application.configImported
    );
    await onRefresh();
  }

  async function checkUpdates() {
    setBusy(true);
    const result = await window.iprotate.checkForUpdates();
    setBusy(false);
    setUpdate(
      !result.ok
        ? result.error || t.settings.application.updateFailed
        : result.updateAvailable
          ? t.settings.application.updateAvailable(result.version ?? '')
          : t.settings.application.updateLatest
    );
  }

  const needle = query.trim().toLowerCase();
  const groups = [...new Set(SECTIONS.map(section => section.group))].map(group => ({
    group,
    items: SECTIONS.filter(
      section =>
        section.group === group &&
        (!needle ||
          section.label.toLowerCase().includes(needle) ||
          group.toLowerCase().includes(needle))
    ),
  }));
  const visible = groups.filter(group => group.items.length > 0);

  return (
    <div
      className="settings"
      onClick={event => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className="dlg" role="dialog" aria-modal="true" aria-label={t.nav.settings}>
        <aside className="sb">
          <div className="ss">
            <span className="i">
              <Search />
            </span>
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t.settings.search}
              aria-label={t.settings.search}
              spellCheck={false}
            />
          </div>

          <nav className="sn">
            {visible.map(group => (
              <div key={group.group}>
                <h4>{group.group}</h4>
                {group.items.map(section => {
                  const Icon = section.icon;
                  return (
                    <button
                      key={section.id}
                      className={active === section.id ? 'on' : undefined}
                      onClick={() => {
                        setActive(section.id);
                        setMsg(null);
                      }}
                    >
                      <Icon />
                      {section.label}
                    </button>
                  );
                })}
              </div>
            ))}
            {visible.length === 0 ? <div className="sub">{t.settings.noMatches}</div> : null}
          </nav>
        </aside>

        <div className="pn">
          <button className="cx" aria-label={t.nav.settings} onClick={onClose}>
            <X />
          </button>

          <div className={`page${active === 'routing' ? ' on' : ''}`}>
            <h2>{t.settings.routing.title}</h2>
            <p>{t.settings.routing.sub}</p>

            <div className="cd">
              <Row title={t.settings.routing.interval} description={t.settings.routing.intervalDesc}>
                <input
                  className="in"
                  type="number"
                  min={5}
                  max={86400}
                  value={interval}
                  onChange={event => setIntervalValue(event.target.value)}
                  aria-label={t.settings.routing.intervalAria}
                />
              </Row>

              <Row title={t.settings.routing.torPort} description={t.settings.routing.torPortDesc}>
                <input
                  className="in"
                  type="number"
                  min={1}
                  max={65535}
                  value={torPort}
                  onChange={event => setTorPort(event.target.value)}
                  aria-label={t.settings.routing.torPortAria}
                />
              </Row>

              <Row
                title={t.settings.routing.systemWide}
                description={t.settings.routing.systemWideDesc}
              >
                <button
                  className={`tg${state.settings.systemWide ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.settings.systemWide}
                  aria-label={t.settings.routing.systemWideAria}
                  disabled={busy}
                  onClick={() => void toggleSystemWide()}
                />
              </Row>

              <Row title={t.settings.routing.verify} description={t.settings.routing.verifyDesc}>
                <button
                  className={`tg${state.settings.verify ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.settings.verify}
                  aria-label={t.settings.routing.verifyAria}
                  disabled={busy}
                  onClick={() => void toggleRoutingFlag('verify')}
                />
              </Row>

              <Row title={t.settings.routing.leaks} description={t.settings.routing.leaksDesc}>
                <button
                  className={`tg${state.settings.leakCheck ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.settings.leakCheck}
                  aria-label={t.settings.routing.leaksAria}
                  disabled={busy}
                  onClick={() => void toggleRoutingFlag('leakCheck')}
                />
              </Row>

              <Row title={t.settings.routing.autoOff} description={t.settings.routing.autoOffDesc}>
                <button
                  className={`tg${state.settings.autoOff ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.settings.autoOff}
                  aria-label={t.settings.routing.autoOffAria}
                  disabled={busy}
                  onClick={() => void toggleRoutingFlag('autoOff')}
                />
              </Row>
            </div>

            <button
              className="pl"
              style={{ marginTop: 16 }}
              onClick={() => void saveRouting()}
              disabled={busy}
            >
              {t.settings.routing.save}
            </button>
            {msg ? <div className="sub" style={{ marginTop: 10 }}>{msg}</div> : null}
          </div>

          <div className={`page${active === 'protection' ? ' on' : ''}`}>
            <h2>{t.settings.protection.title}</h2>
            <p>{t.settings.protection.sub}</p>

            <div className="cd">
              <Row
                title={t.settings.protection.killswitch}
                description={
                  state.protection.supported
                    ? state.protection.admin
                      ? t.settings.protection.descAdmin
                      : t.settings.protection.descNoAdmin
                    : t.settings.protection.descUnsupported
                }
              >
                <button
                  className={`tg${state.protection.killswitch ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.protection.killswitch}
                  aria-label={t.settings.protection.killswitchAria}
                  disabled={busy || !state.protection.supported || !state.protection.admin}
                  onClick={() => void toggleKillswitch()}
                />
              </Row>

              <Row
                title={t.settings.protection.split}
                description={t.settings.protection.splitDesc(
                  state.protection.splitApps.length,
                  state.protection.splitSites.length
                )}
              >
                <button
                  className={`tg${state.protection.splitTunnel ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.protection.splitTunnel}
                  aria-label={t.settings.protection.splitAria}
                  disabled={busy}
                  onClick={() => void toggleSplitTunnel()}
                />
              </Row>
            </div>

            {!state.protection.admin ? (
              <div className="sub" style={{ marginTop: 12 }}>
                {t.settings.protection.adminNote}
              </div>
            ) : null}
            {msg ? <div className="sub" style={{ marginTop: 12 }}>{msg}</div> : null}
          </div>

          <div className={`page${active === 'shortcuts' ? ' on' : ''}`}>
            <h2>{t.settings.shortcuts.title}</h2>
            <p>{t.settings.shortcuts.sub}</p>

            <div className="cd">
              {(
                [
                  ['rotate', t.settings.shortcuts.rotate, t.settings.shortcuts.rotateDesc],
                  ['killswitch', t.settings.shortcuts.killswitch, t.settings.shortcuts.killswitchDesc],
                ] as const
              ).map(([name, title, description]) => (
                <Row key={name} title={title} description={description}>
                  <button
                    className={`keycap${capturing === name ? ' wait' : ''}`}
                    disabled={busy}
                    aria-label={t.settings.shortcuts.changeAria(title)}
                    onClick={() => void beginCapture(name)}
                  >
                    {capturing === name ? t.settings.shortcuts.press : shortcuts[name] || t.settings.shortcuts.notSet}
                  </button>
                </Row>
              ))}
            </div>

            <div className="inline" style={{ marginTop: 16, gap: 12 }}>
              <button className="pl" onClick={() => void resetShortcuts()} disabled={busy || Boolean(capturing)}>
                {t.settings.shortcuts.reset}
              </button>
              <span className="sub">{t.settings.shortcuts.hint}</span>
            </div>

            {shortcutError ? <div className="sub err" style={{ marginTop: 10 }}>{shortcutError}</div> : null}
            {msg ? <div className="sub" style={{ marginTop: 10 }}>{msg}</div> : null}
          </div>

          <div className={`page${active === 'appearance' ? ' on' : ''}`}>
            <h2>{t.settings.appearance.title}</h2>
            <p>{t.settings.appearance.sub}</p>

            <div className="cd">
              <Row title={t.settings.appearance.mapDetail} description={t.settings.appearance.mapDetailDesc}>
                <div className="sg">
                  {DETAIL_LABELS.map((label, index) => (
                    <button
                      key={label}
                      className={mapDetail === index + 1 ? 'on' : undefined}
                      onClick={() => onMapDetail?.(index + 1)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </Row>

              <Row
                title={t.settings.appearance.language}
                description={t.settings.appearance.languageDesc}
              >
                <LanguageSwitch />
              </Row>
            </div>
          </div>

          <div className={`page${active === 'application' ? ' on' : ''}`}>
            <h2>{t.settings.application.title}</h2>
            <p>{t.settings.application.sub}</p>

            <div className="cd">
              <Row title={t.settings.application.autoStart} description={t.settings.application.autoStartDesc}>
                <button
                  className={`tg${state.settings.autoStart ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.settings.autoStart}
                  aria-label={t.settings.application.autoStart}
                  disabled={busy}
                  onClick={() => void toggleAutoStart()}
                />
              </Row>

              <Row
                title={t.settings.application.remember}
                description={t.settings.application.rememberDesc}
              >
                <button
                  className={`tg${state.settings.rememberBounds ? ' on' : ''}`}
                  role="switch"
                  aria-checked={state.settings.rememberBounds}
                  aria-label={t.settings.application.remember}
                  disabled={busy}
                  onClick={() => void toggleRememberBounds()}
                />
              </Row>

              <Row
                title={t.settings.application.closeAction}
                description={t.settings.application.closeActionDesc}
              >
                <select
                  className="sel-input"
                  value={closeAction}
                  onChange={event => setCloseAction(event.target.value as CloseAction)}
                  aria-label={t.settings.application.closeAction}
                >
                  <option value="ask">{t.settings.application.closeAsk}</option>
                  <option value="tray">{t.settings.application.closeTray}</option>
                  <option value="quit">{t.settings.application.closeQuit}</option>
                </select>
                <button className="pl" onClick={() => void saveCloseAction()} disabled={busy}>
                  {t.settings.application.savePreference}
                </button>
              </Row>

              <Row title={t.settings.application.log} description={t.settings.application.logDesc}>
                <button className="pl" onClick={() => setConfirmClearLog(true)}>
                  {t.settings.application.clear}
                </button>
                <button className="pl" onClick={() => void exportLog()}>
                  {t.settings.application.export}
                </button>
              </Row>

              <Row title={t.settings.application.cache} description={t.settings.application.cacheDesc}>
                <button className="pl" onClick={() => void clearCache()}>
                  {t.settings.application.clear}
                </button>
              </Row>

              <Row
                title={t.settings.application.stored}
                description={
                  stats
                    ? t.settings.application.storedDesc(
                        formatBytes(stats.used),
                        stats.free ? formatBytes(stats.free) : null
                      )
                    : t.settings.application.storedDesc('—', null)
                }
              >
                <span className="sub" style={{ fontFamily: 'var(--mono)' }}>
                  {stats ? formatBytes(stats.used) : '—'}
                </span>
              </Row>

              <Row
                title={t.settings.application.config}
                description={t.settings.application.configDesc}
              >
                <button className="pl" onClick={() => void exportConfig()} disabled={busy}>
                  {t.settings.application.export}
                </button>
                <button className="pl" onClick={() => void importConfig()} disabled={busy}>
                  {t.settings.application.import}
                </button>
              </Row>

              <Row title={t.settings.application.updates} description={t.settings.application.updatesDesc(state.version)}>
                <button className="pl" onClick={() => void checkUpdates()} disabled={busy}>
                  {t.settings.application.check}
                </button>
              </Row>
            </div>

            {stats?.files?.length ? (
              <div className="cd" style={{ marginTop: 8 }}>
                {stats.files.map(file => (
                  <Row
                    key={file.id}
                    title={
                      t.settings.application.fileLabels[
                        file.id as keyof typeof t.settings.application.fileLabels
                      ] || file.label
                    }
                    description={file.path}
                  >
                    <span className="sub" style={{ fontFamily: 'var(--mono)' }}>
                      {formatBytes(file.bytes)}
                    </span>
                  </Row>
                ))}
              </div>
            ) : null}

            {update ? <div className="sub" style={{ marginTop: 12 }}>{update}</div> : null}
            {msg ? <div className="sub" style={{ marginTop: 12 }}>{msg}</div> : null}
          </div>

          <div className={`page${active === 'about' ? ' on' : ''}`}>
            <h2>{t.settings.about.title}</h2>
            <p>{t.settings.about.sub}</p>

            <div className="ab">
              <span className="vp">v{state.version}</span>
              <div>iprotate</div>
              <p>
                {t.settings.about.line(
                  state.platform === 'win32' ? 'Windows' : state.platform === 'linux' ? 'Linux' : state.platform,
                  state.interval
                )}
              </p>
              <div className="lk">
                <button className="pl w" onClick={() => void checkUpdates()} disabled={busy}>
                  <RefreshCw />
                  {t.settings.about.check}
                </button>
              </div>
              <div className="lk">
                <button className="pl" onClick={() => void window.iprotate.openPath('config')}>
                  {t.settings.about.config}
                </button>
                <button className="pl" onClick={() => void window.iprotate.openPath('log')}>
                  {t.settings.about.log}
                </button>
              </div>
            </div>

            {update ? <div className="sub" style={{ marginTop: 12 }}>{update}</div> : null}

            <div className="lk" style={{ marginTop: 16 }}>
              <button className="pl" onClick={() => window.open(`${REPO_URL}#readme`)}>
                <BookOpen />
                {t.settings.about.docs}
              </button>
              <button className="pl" onClick={() => window.open(REPO_URL)}>
                <LifeBuoy />
                {t.settings.about.github}
              </button>
              <button className="pl" onClick={() => window.open(`${REPO_URL}/issues`)}>
                <Info />
                {t.settings.about.support}
              </button>
            </div>
          </div>
        </div>
      </div>

      {confirmClearLog ? (
        <ConfirmDialog
          title={t.activity.confirmTitle}
          message={t.activity.confirmBody}
          confirmLabel={t.activity.confirmLabel}
          danger
          onCancel={() => setConfirmClearLog(false)}
          onConfirm={() => void clearLog()}
        />
      ) : null}
    </div>
  );
}
