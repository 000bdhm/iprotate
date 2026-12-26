import { useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, Play, Plus, Search, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/Dialog';
import { Choice, SwitchRow } from '@/components/Row';
import { useLang } from '@/components/lang-provider';
import type { AppEntry, AppState } from '@/lib/types';
import type { Ui } from '@/lib/ui';

type Lists = { running: AppEntry[]; installed: AppEntry[] };

const nameOf = (file: string) => file.split(/[\\/]/).pop() || file;

export function Apps({ state, ui }: { state: AppState; ui: Ui }) {
  const { t } = useLang();
  const [picking, setPicking] = useState(false);
  const [tab, setTab] = useState<keyof Lists>('running');
  const [query, setQuery] = useState('');
  const [lists, setLists] = useState<Lists | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const apps = state.protection.splitApps;
  const known = new Set(apps.map(app => app.toLowerCase()));
  const { systemWide } = state.settings;
  const { killswitch, supported, admin } = state.protection;

  // A file dropped outside the drop area would make Electron navigate to it.
  useEffect(() => {
    const stop = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  async function openPicker() {
    setPicked([]);
    setQuery('');
    setPicking(true);
    const result = await window.iprotate.listApps();
    if (!result.ok) {
      ui.say(result.error || t.apps.listFailed, true);
      setPicking(false);
      return;
    }
    setLists({ running: result.running || [], installed: result.installed || [] });
  }

  /** The one place apps get added, whatever the source. */
  async function add(found: string[]) {
    const fresh = found.filter(file => !known.has(file.toLowerCase()));
    if (fresh.length === 0) {
      ui.say(found.length ? t.apps.already : t.apps.notApp, true);
      return;
    }
    const result = await ui.act(
      () => window.iprotate.setSplitTunnel({ enabled: true, apps: [...apps, ...fresh] }),
      t.apps.added(fresh.length),
      t.apps.didNotWork
    );
    if (result.ok) setPicking(false);
  }

  async function browse() {
    const result = await window.iprotate.pickApps();
    if (!result.ok) ui.say(result.error || t.apps.pickerFailed, true);
    else if (result.apps?.length) await add(result.apps);
  }

  async function drop(event: React.DragEvent) {
    event.preventDefault();
    depth.current = 0;
    setDragging(false);
    if (ui.busy) return;

    const files = [...event.dataTransfer.files]
      .map(file => window.iprotate.pathForFile(file))
      .filter(Boolean);
    if (files.length === 0) return;

    const result = await window.iprotate.resolveApps(files);
    if (!result.ok) ui.say(result.error || t.apps.readFailed, true);
    else await add(result.apps || []);
  }

  const needle = query.trim().toLowerCase();
  const visible = (lists?.[tab] ?? []).filter(entry =>
    `${entry.name}\n${entry.path}`.toLowerCase().includes(needle)
  );

  return (
    <div
      className="drop"
      onDragEnter={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        depth.current += 1;
        setDragging(true);
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      }}
      onDrop={event => void drop(event)}
    >
      <header>
        <div>
          <h1>{t.apps.title}</h1>
          <p>{systemWide ? t.apps.sub : t.apps.subScoped}</p>
        </div>
        <button className="btn" disabled={ui.busy} onClick={() => void browse()}>
          <FolderOpen />
          {t.apps.browse}
        </button>
        <button className="btn main" disabled={ui.busy} onClick={() => void openPicker()}>
          <Plus />
          {t.apps.add}
        </button>
      </header>

      <div className="rows pair">
        <SwitchRow
          title={t.settings.routing.systemWide}
          text={t.settings.routing.systemWideDesc}
          on={systemWide}
          disabled={ui.busy}
          onToggle={() =>
            void ui.act(
              () => window.iprotate.setSystemProxy(!systemWide),
              systemWide ? t.apps.direct : t.apps.systemWide,
              t.apps.didNotWork
            )
          }
        />
        <SwitchRow
          title={t.settings.protection.killswitch}
          text={
            !supported
              ? t.settings.protection.descUnsupported
              : admin
                ? t.settings.protection.descAdmin
                : t.settings.protection.descNoAdmin
          }
          on={killswitch}
          disabled={ui.busy || !supported || !admin}
          onToggle={() =>
            void ui.act(
              () => window.iprotate.setKillswitch(!killswitch),
              killswitch
                ? t.apps.killswitchTurnedOff
                : systemWide
                  ? t.apps.killswitchTurnedOn
                  : t.apps.killswitchTurnedOnScoped,
              t.apps.didNotWork
            )
          }
        />
      </div>

      {apps.length === 0 ? (
        <p className="empty">{systemWide ? t.apps.empty : t.apps.emptyScoped}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t.apps.app}</th>
              <th>{t.apps.location}</th>
              <th aria-label={t.apps.actions} />
            </tr>
          </thead>
          <tbody>
            {apps.map(file => (
              <tr key={file}>
                <td>{nameOf(file)}</td>
                <td className="long quiet">{file}</td>
                <td className="tools">
                  {state.platform === 'linux' ? (
                    // Linux needs a launch from here to give the app its own network scope.
                    <button
                      aria-label={t.apps.launchAria(nameOf(file))}
                      title={t.apps.launchTitle}
                      disabled={ui.busy}
                      onClick={() =>
                        void ui.act(
                          () => window.iprotate.launchApp(file),
                          t.apps.launched,
                          t.apps.didNotWork
                        )
                      }
                    >
                      <Play />
                    </button>
                  ) : null}
                  <button
                    aria-label={t.apps.removeAria(nameOf(file))}
                    title={t.apps.remove}
                    disabled={ui.busy}
                    onClick={() =>
                      void ui.act(
                        () => window.iprotate.setSplitTunnel({ apps: apps.filter(app => app !== file) }),
                        t.apps.removed,
                        t.apps.didNotWork
                      )
                    }
                  >
                    <Trash2 />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dragging ? <div className="veil">{t.apps.drop}</div> : null}

      {picking ? (
        <Dialog wide title={t.apps.add} onClose={() => setPicking(false)}>
          <div className="finder">
            <Choice
              label={t.apps.add}
              value={tab}
              options={[
                ['running', t.apps.tabRunning],
                ['installed', t.apps.tabInstalled],
              ]}
              onPick={setTab}
            />
            <label className="search">
              <Search />
              <input
                autoFocus
                value={query}
                placeholder={t.apps.search}
                aria-label={t.apps.search}
                onChange={event => setQuery(event.target.value)}
              />
            </label>
          </div>

          <div className="picker" role="listbox" aria-multiselectable="true" aria-label={t.apps.add}>
            {visible.map(entry => {
              const added = known.has(entry.path.toLowerCase());
              const chosen = picked.includes(entry.path);
              return (
                <button
                  key={entry.path}
                  role="option"
                  aria-selected={chosen}
                  disabled={added || ui.busy}
                  title={entry.path}
                  onClick={() =>
                    setPicked(current =>
                      chosen ? current.filter(file => file !== entry.path) : [...current, entry.path]
                    )
                  }
                >
                  <i>{added || chosen ? <Check /> : null}</i>
                  <span>{entry.name}</span>
                  <small>{added ? t.apps.addedBadge : entry.path}</small>
                </button>
              );
            })}
            {visible.length === 0 ? (
              <p className="quiet">
                {!lists
                  ? t.apps.loading
                  : needle
                    ? t.apps.noMatch
                    : tab === 'running'
                      ? t.apps.noRunning
                      : t.apps.noInstalled}
              </p>
            ) : null}
          </div>

          <footer>
            <span className="quiet start">
              {picked.length ? t.apps.selected(picked.length) : t.apps.selectHint}
            </span>
            <button className="btn" onClick={() => setPicking(false)}>
              {t.common.cancel}
            </button>
            <button
              className="btn main"
              disabled={ui.busy || picked.length === 0}
              onClick={() => void add(picked)}
            >
              {picked.length > 1 ? t.apps.addMany(picked.length) : t.apps.addOne}
            </button>
          </footer>
        </Dialog>
      ) : null}
    </div>
  );
}
