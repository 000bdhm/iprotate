import { useEffect, useState } from 'react';
import {
  AppWindow,
  BookOpen,
  CircleHelp,
  CodeXml,
  Info,
  Keyboard,
  Map as MapIcon,
  RefreshCw,
  Route,
  Search,
  Shield,
} from 'lucide-react';
import { Confirm } from '@/components/Dialog';
import { Choice, Row, SwitchRow } from '@/components/Row';
import { useLang } from '@/components/lang-provider';
import type { Lang } from '@/lib/i18n';
import type { AppState, CloseAction, ShortcutSettings, StorageStatsResult } from '@/lib/types';
import type { Ui } from '@/lib/ui';

const REPO_URL = 'https://github.com/000bdhm/iprotate';

const SECTIONS = {
  routing: Route,
  protection: Shield,
  shortcuts: Keyboard,
  appearance: MapIcon,
  application: AppWindow,
  about: Info,
};
type SectionId = keyof typeof SECTIONS;

const NAMED_KEYS =
  /^(F([1-9]|1\d|2[0-4])|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|Insert|Delete|Enter|Tab|Backspace)$/;

/** Turns a recorded keydown into an Electron accelerator, or null when it is too plain. */
function acceleratorFrom(event: KeyboardEvent): string | null {
  const mods = [
    event.ctrlKey && 'Control',
    event.metaKey && 'Super',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
  ].filter(Boolean);

  const { key } = event;
  const main =
    key === ' '
      ? 'Space'
      : /^[a-z0-9]$/i.test(key)
        ? key.toUpperCase()
        : NAMED_KEYS.test(key)
          ? key.replace('Arrow', '')
          : '';

  // A bare letter would fire while typing anywhere on the machine.
  if (!main || (mods.length === 0 && !/^F\d/.test(main))) return null;
  return [...mods, main].join('+');
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return '0 B';
  const unit = Math.min(4, Math.floor(Math.log2(bytes) / 10));
  const value = bytes / 1024 ** unit;
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${['B', 'KB', 'MB', 'GB', 'TB'][unit]}`;
}

export function Settings({
  state,
  ui,
  detail,
  onDetail,
}: {
  state: AppState;
  ui: Ui;
  detail: number;
  onDetail: (value: number) => void;
}) {
  const { t, lang, setLang } = useLang();
  const [section, setSection] = useState<SectionId>('routing');
  const [query, setQuery] = useState('');
  const [interval, setInterval] = useState(String(state.interval));
  const [torPort, setTorPort] = useState(String(state.torPort));
  const [capturing, setCapturing] = useState<keyof ShortcutSettings | null>(null);
  const [stats, setStats] = useState<StorageStatsResult | null>(null);
  const [confirm, setConfirm] = useState(false);

  const s = t.settings;
  const { settings, protection } = state;

  useEffect(() => {
    if (section !== 'application') return;
    void window.iprotate.storageStats().then(result => result.ok && setStats(result));
  }, [section]);

  // While a key is being recorded the global shortcuts are off. The cleanup turns
  // them back on however the recording ends, leaving this page included.
  useEffect(() => {
    if (!capturing) return;
    void window.iprotate.setShortcutCapture(true);

    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturing(null);
        return;
      }
      if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph'].includes(event.key)) return;

      const accelerator = acceleratorFrom(event);
      if (!accelerator) {
        ui.say(s.shortcuts.tooPlain, true);
        return;
      }
      void ui
        .act(
          () => window.iprotate.setShortcuts({ [capturing]: accelerator }),
          s.shortcuts.saved,
          s.shortcuts.saveFailed
        )
        .then(() => setCapturing(null));
    };

    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      void window.iprotate.setShortcutCapture(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing]);

  function saveRouting(event: React.FormEvent) {
    event.preventDefault();
    const seconds = Number(interval);
    const port = Number(torPort);
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 86400) {
      ui.say(s.routing.badInterval, true);
      return;
    }
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      ui.say(s.routing.badPort, true);
      return;
    }
    void ui.act(
      () => window.iprotate.saveSettings({ interval: seconds, torPort: port }),
      s.routing.saved,
      s.routing.saveFailed
    );
  }

  function toggleFlag(key: 'verify' | 'leakCheck' | 'autoOff') {
    void ui.act(
      () => window.iprotate.saveSettings({ [key]: !settings[key] }),
      s.routing.settingSaved,
      s.routing.settingFailed
    );
  }

  function checkUpdates() {
    void ui.act(
      () => window.iprotate.checkForUpdates(),
      found =>
        found.updateAvailable
          ? s.application.updateAvailable(found.version ?? '')
          : s.application.updateLatest,
      s.application.updateFailed
    );
  }

  const app = s.application;
  const needle = query.trim().toLocaleLowerCase(lang);
  // Searches the wording of every setting, not just the section names.
  const found = (Object.keys(SECTIONS) as SectionId[]).filter(id =>
    [s.sections[id], ...Object.values(s[id])]
      .filter(value => typeof value === 'string')
      .join('\n')
      .toLocaleLowerCase(lang)
      .includes(needle)
  );
  const current = found.includes(section) ? section : found[0];

  return (
    <div className="settings">
      <aside>
        <h1>{t.nav.settings}</h1>
        <label className="search">
          <Search />
          <input
            value={query}
            placeholder={s.search}
            aria-label={s.search}
            spellCheck={false}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        <nav>
          {found.map(id => {
            const Icon = SECTIONS[id];
            return (
              <button
                key={id}
                aria-current={current === id ? 'page' : undefined}
                onClick={() => setSection(id)}
              >
                <Icon />
                {s.sections[id]}
              </button>
            );
          })}
        </nav>
        {found.length === 0 ? <p className="quiet">{s.noMatches}</p> : null}
      </aside>

      {current ? (
        <section key={current}>
          <h2>{s[current].title}</h2>
          <p>{s[current].sub}</p>

          {current === 'routing' ? (
            <form className="rows" onSubmit={saveRouting} noValidate>
              <Row title={s.routing.interval} text={s.routing.intervalDesc}>
                <input
                  type="number"
                  min={5}
                  max={86400}
                  value={interval}
                  aria-label={s.routing.interval}
                  onChange={event => setInterval(event.target.value)}
                />
              </Row>
              <Row title={s.routing.torPort} text={s.routing.torPortDesc}>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={torPort}
                  aria-label={s.routing.torPort}
                  onChange={event => setTorPort(event.target.value)}
                />
              </Row>
              <button
                className="btn main"
                disabled={
                  ui.busy ||
                  (interval === String(state.interval) && torPort === String(state.torPort))
                }
              >
                {s.routing.save}
              </button>
              <SwitchRow
                title={s.routing.systemWide}
                text={s.routing.systemWideDesc}
                on={settings.systemWide}
                disabled={ui.busy}
                onToggle={() =>
                  void ui.act(
                    () => window.iprotate.setSystemProxy(!settings.systemWide),
                    settings.systemWide ? s.routing.systemOff : s.routing.systemOn,
                    s.routing.systemFailed
                  )
                }
              />
              <SwitchRow
                title={s.routing.verify}
                text={s.routing.verifyDesc}
                on={settings.verify}
                disabled={ui.busy}
                onToggle={() => toggleFlag('verify')}
              />
              <SwitchRow
                title={s.routing.leaks}
                text={s.routing.leaksDesc}
                on={settings.leakCheck}
                disabled={ui.busy}
                onToggle={() => toggleFlag('leakCheck')}
              />
              <SwitchRow
                title={s.routing.autoOff}
                text={s.routing.autoOffDesc}
                on={settings.autoOff}
                disabled={ui.busy}
                onToggle={() => toggleFlag('autoOff')}
              />
            </form>
          ) : null}

          {current === 'protection' ? (
            <div className="rows">
              <SwitchRow
                title={s.protection.killswitch}
                text={
                  !protection.supported
                    ? s.protection.descUnsupported
                    : protection.admin
                      ? s.protection.descAdmin
                      : s.protection.adminNote
                }
                on={protection.killswitch}
                disabled={ui.busy || !protection.supported || !protection.admin}
                onToggle={() =>
                  void ui.act(
                    () => window.iprotate.setKillswitch(!protection.killswitch),
                    protection.killswitch ? s.protection.disarmed : s.protection.armed,
                    s.protection.failed
                  )
                }
              />
              <SwitchRow
                title={s.protection.split}
                text={s.protection.splitDesc(
                  protection.splitApps.length,
                  protection.splitSites.length
                )}
                on={protection.splitTunnel}
                disabled={ui.busy}
                onToggle={() =>
                  void ui.act(
                    () => window.iprotate.setSplitTunnel({ enabled: !protection.splitTunnel }),
                    protection.splitTunnel ? s.protection.splitOff : s.protection.splitOn,
                    s.protection.splitFailed
                  )
                }
              />
            </div>
          ) : null}

          {current === 'shortcuts' ? (
            <div className="rows">
              {(
                [
                  ['rotate', s.shortcuts.rotate, s.shortcuts.rotateDesc],
                  ['killswitch', s.shortcuts.killswitch, s.shortcuts.killswitchDesc],
                ] as const
              ).map(([name, title, text]) => (
                <Row key={name} title={title} text={text}>
                  <button
                    className={capturing === name ? 'keys waiting' : 'keys'}
                    disabled={ui.busy}
                    aria-label={s.shortcuts.changeAria(title)}
                    onClick={() => setCapturing(name)}
                  >
                    {capturing === name
                      ? s.shortcuts.press
                      : (state.shortcuts[name] || s.shortcuts.notSet)
                          .split('+')
                          .map(part => <kbd key={part}>{part === 'Control' ? 'Ctrl' : part}</kbd>)}
                  </button>
                </Row>
              ))}
              <p className="quiet">{s.shortcuts.hint}</p>
              <button
                className="btn"
                disabled={ui.busy || Boolean(capturing)}
                onClick={() =>
                  void ui.act(
                    () => window.iprotate.resetShortcuts(),
                    s.shortcuts.resetDone,
                    s.shortcuts.resetFailed
                  )
                }
              >
                {s.shortcuts.reset}
              </button>
            </div>
          ) : null}

          {current === 'appearance' ? (
            <div className="rows">
              <Row title={s.appearance.mapDetail} text={s.appearance.mapDetailDesc}>
                <Choice
                  label={s.appearance.mapDetail}
                  value={detail}
                  options={[
                    [1, s.appearance.detailLow],
                    [2, s.appearance.detailMedium],
                    [3, s.appearance.detailHigh],
                    [4, s.appearance.detailFull],
                  ]}
                  onPick={onDetail}
                />
              </Row>
              <Row title={s.appearance.language} text={s.appearance.languageDesc}>
                <Choice<Lang>
                  label={s.appearance.language}
                  value={lang}
                  options={[
                    ['en', 'English'],
                    ['tr', 'Türkçe'],
                  ]}
                  onPick={setLang}
                />
              </Row>
            </div>
          ) : null}

          {current === 'application' ? (
            <div className="rows">
              <SwitchRow
                title={app.autoStart}
                text={app.autoStartDesc}
                on={settings.autoStart}
                disabled={ui.busy}
                onToggle={() =>
                  void ui.act(
                    () => window.iprotate.setAutoStart(!settings.autoStart),
                    settings.autoStart ? app.autoStartOff : app.autoStartOn,
                    app.autoStartFailed
                  )
                }
              />
              <SwitchRow
                title={app.remember}
                text={app.rememberDesc}
                on={settings.rememberBounds}
                disabled={ui.busy}
                onToggle={() =>
                  void ui.act(
                    () => window.iprotate.setRememberWindowBounds(!settings.rememberBounds),
                    settings.rememberBounds ? app.rememberOff : app.rememberOn,
                    app.rememberFailed
                  )
                }
              />
              <Row title={app.closeAction} text={app.closeActionDesc}>
                <Choice<CloseAction>
                  label={app.closeAction}
                  value={state.closeAction || 'ask'}
                  options={[
                    ['ask', app.closeAsk],
                    ['tray', app.closeTray],
                    ['quit', app.closeQuit],
                  ]}
                  onPick={action =>
                    void ui.act(
                      () => window.iprotate.setCloseAction(action),
                      app.closeSaved,
                      app.closeFailed
                    )
                  }
                />
              </Row>
              <Row title={app.log} text={app.logDesc}>
                <button className="btn" onClick={() => setConfirm(true)}>
                  {app.clear}
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    void ui.act(
                      () => window.iprotate.exportLog(),
                      done => app.exported(done.count ?? 0),
                      app.exportFailed
                    )
                  }
                >
                  {app.export}
                </button>
              </Row>
              <Row title={app.cache} text={app.cacheDesc}>
                <button
                  className="btn"
                  onClick={() =>
                    void ui.act(
                      () => window.iprotate.clearGeoCache(),
                      app.cacheCleared,
                      app.cacheClearFailed
                    )
                  }
                >
                  {app.clear}
                </button>
              </Row>
              <Row title={app.config} text={app.configDesc}>
                <button
                  className="btn"
                  onClick={() =>
                    void ui.act(
                      () => window.iprotate.exportConfig(),
                      done => app.configExported(done.path ?? ''),
                      app.configExportFailed
                    )
                  }
                >
                  {app.export}
                </button>
                <button
                  className="btn"
                  disabled={ui.busy}
                  onClick={() =>
                    void ui.act(
                      () => window.iprotate.importConfig(),
                      done =>
                        done.canceled
                          ? ''
                          : done.warnings?.length
                            ? app.configImportedWarnings(done.warnings.join(' '))
                            : app.configImported,
                      app.configImportFailed
                    )
                  }
                >
                  {app.import}
                </button>
              </Row>
              <Row
                title={app.stored}
                text={app.storedDesc(
                  formatBytes(stats?.used),
                  stats?.free ? formatBytes(stats.free) : null
                )}
              />
              <dl className="files">
                {stats?.files?.map(file => (
                  <div key={file.id}>
                    <dt>{app.fileLabels[file.id as keyof typeof app.fileLabels] || file.label}</dt>
                    <dd title={file.path}>{file.path}</dd>
                    <dd>{formatBytes(file.bytes)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          {current === 'about' ? (
            <div className="about">
              <p className="mark">iprotate</p>
              <p className="quiet">
                v{state.version},{' '}
                {{ win32: 'Windows', linux: 'Linux' }[state.platform] ?? state.platform}
              </p>
              <div className="links">
                <button className="btn main" disabled={ui.busy} onClick={checkUpdates}>
                  <RefreshCw />
                  {s.about.check}
                </button>
                <button className="btn" onClick={() => window.open(`${REPO_URL}#readme`)}>
                  <BookOpen />
                  {s.about.docs}
                </button>
                <button className="btn" onClick={() => window.open(REPO_URL)}>
                  <CodeXml />
                  {s.about.github}
                </button>
                <button className="btn" onClick={() => window.open(`${REPO_URL}/issues`)}>
                  <CircleHelp />
                  {s.about.support}
                </button>
                <button className="btn" onClick={() => void window.iprotate.openPath('config')}>
                  {s.about.config}
                </button>
                <button className="btn" onClick={() => void window.iprotate.openPath('log')}>
                  {s.about.log}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {confirm ? (
        <Confirm
          title={t.activity.confirmTitle}
          text={t.activity.confirmBody}
          action={t.activity.confirmLabel}
          onClose={() => setConfirm(false)}
          onConfirm={() =>
            void ui.act(() => window.iprotate.clearLog(), app.logCleared, app.logClearFailed)
          }
        />
      ) : null}
    </div>
  );
}
