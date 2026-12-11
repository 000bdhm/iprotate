import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Play, Search, Trash2 } from 'lucide-react';
import { useLang } from '@/components/lang-provider';
import type { AppEntry, AppState } from '@/lib/types';

function appName(file: string): string {
  return file.split(/[\\/]/).pop() || file;
}

export function Apps({ state, onRefresh }: { state: AppState; onRefresh: () => Promise<void> }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'running' | 'installed'>('running');
  const [query, setQuery] = useState('');
  const [list, setList] = useState<{ running: AppEntry[]; installed: AppEntry[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const apps = state.protection.splitApps;
  const systemWide = state.settings.systemWide;
  const killswitch = state.protection.killswitch;

  async function run(
    action: () => Promise<{ ok: boolean; error?: string }>,
    done: string
  ): Promise<void> {
    if (busy) return;
    setBusy(true);
    const result = await action();
    setBusy(false);
    setMsg(result.ok ? done : result.error || t.apps.didNotWork);
    await onRefresh();
  }

  const known = useMemo(() => new Set(apps.map(app => app.toLowerCase())), [apps]);

  // Dropping a file anywhere outside the drop zone would make Electron
  // navigate to it, so swallow those events for the lifetime of this view.
  useEffect(() => {
    const stop = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  async function load() {
    setLoading(true);
    const result = await window.iprotate.listApps();
    setLoading(false);

    if (!result.ok) {
      setMsg(result.error || t.apps.listFailed);
      return;
    }
    setList({ running: result.running || [], installed: result.installed || [] });
  }

  function togglePanel() {
    const next = !open;
    setOpen(next);
    setPicked(new Set());
    setQuery('');
    if (next) void load();
  }

  /** The one place apps get added, whatever the source. */
  async function addPaths(found: string[]) {
    const fresh = found.filter(file => !known.has(file.toLowerCase()));
    if (fresh.length === 0) {
      setMsg(found.length > 0 ? t.apps.already : t.apps.noneFound);
      return;
    }

    await run(
      () => window.iprotate.setSplitTunnel({ enabled: true, apps: [...apps, ...fresh] }),
      t.apps.added(fresh.length)
    );
    setPicked(new Set());
  }

  /** Linux needs a launch from here to create the app's own network scope. */
  async function launch(file: string) {
    await run(() => window.iprotate.launchApp(file), t.apps.launched);
  }

  async function browse() {
    if (busy) return;

    setBusy(true);
    const result = await window.iprotate.pickApps();
    setBusy(false);

    if (!result.ok) {
      setMsg(result.error || t.apps.pickerFailed);
      return;
    }
    if ((result.apps || []).length === 0) return;
    await addPaths(result.apps || []);
  }

  async function onDrop(event: React.DragEvent) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (busy) return;

    const files = Array.from(event.dataTransfer.files)
      .map(file => window.iprotate.pathForFile(file))
      .filter(Boolean);
    if (files.length === 0) return;

    const resolved = await window.iprotate.resolveApps(files);
    if (!resolved.ok) {
      setMsg(resolved.error || t.apps.readFailed);
      return;
    }

    if ((resolved.apps || []).length === 0) {
      setMsg(t.apps.notApp);
      return;
    }
    await addPaths(resolved.apps || []);
  }

  function togglePicked(file: string) {
    setPicked(current => {
      const next = new Set(current);
      if (next.has(file)) next.delete(file);
      else next.add(file);
      return next;
    });
  }

  const visible: AppEntry[] = useMemo(() => {
    const source = list ? list[tab] : [];
    const needle = query.trim().toLowerCase();
    if (!needle) return source;
    return source.filter(
      entry => entry.name.toLowerCase().includes(needle) || entry.path.toLowerCase().includes(needle)
    );
  }, [list, tab, query]);

  function remove(file: string) {
    void run(
      () => window.iprotate.setSplitTunnel({ apps: apps.filter(app => app !== file) }),
      t.apps.removed
    );
  }

  function toggleSystemWide() {
    void run(
      () => window.iprotate.setSystemProxy(!systemWide),
      systemWide ? t.apps.direct : t.apps.systemWide
    );
  }

  function toggleKillswitch() {
    void run(
      () => window.iprotate.setKillswitch(!killswitch),
      killswitch
        ? t.apps.killswitchTurnedOff
        : systemWide
          ? t.apps.killswitchTurnedOn
          : t.apps.killswitchTurnedOnScoped
    );
  }

  return (
    <div
      className={`ap-drop${dragging ? ' on' : ''}`}
      onDragEnter={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={event => event.preventDefault()}
      onDrop={event => void onDrop(event)}
    >
      <h1>{t.apps.title}</h1>
      <div className="sub">{systemWide ? t.apps.sub : t.apps.subScoped}</div>

      <div className="tb">
        <button
          className={`b${systemWide ? ' pr' : ''}`}
          aria-pressed={systemWide}
          disabled={busy}
          onClick={toggleSystemWide}
        >
          {systemWide ? t.apps.systemWideOn : t.apps.systemWideOff}
        </button>
        <button
          className={`b${killswitch ? ' pr' : ''}`}
          aria-pressed={killswitch}
          disabled={busy || !state.protection.supported || !state.protection.admin}
          onClick={toggleKillswitch}
        >
          {killswitch ? t.apps.killswitchOn : t.apps.killswitchOff}
        </button>
      </div>

      <div className="tb">
        <button className={`b${open ? '' : ' pr'}`} aria-expanded={open} onClick={togglePanel}>
          {open ? t.apps.close : t.apps.add}
        </button>
        <button className="b" disabled={busy} onClick={() => void browse()}>
          {t.apps.browse}
        </button>
      </div>

      {open ? (
        <div className="ap-panel">
          <div className="ap-head">
            <div className="ap-tabs" role="tablist">
              {(['running', 'installed'] as const).map(name => (
                <button
                  key={name}
                  role="tab"
                  aria-selected={tab === name}
                  className={tab === name ? 'on' : ''}
                  onClick={() => setTab(name)}
                >
                  {name === 'running' ? t.apps.tabRunning : t.apps.tabInstalled}
                  {list ? <span className="ap-n">{list[name].length}</span> : null}
                </button>
              ))}
            </div>
            <label className="ap-search">
              <Search />
              <input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t.apps.search}
                aria-label={t.apps.search}
                autoFocus
              />
            </label>
          </div>

          <div className="ap-list" role="listbox" aria-multiselectable="true">
            {loading && !list ? (
              <div className="sub ap-empty">{t.apps.loading}</div>
            ) : visible.length === 0 ? (
              <div className="sub ap-empty">
                {query
                  ? t.apps.noMatch
                  : tab === 'running'
                    ? t.apps.noRunning
                    : t.apps.noInstalled}
              </div>
            ) : (
              visible.map(entry => {
                const added = known.has(entry.path.toLowerCase());
                const chosen = picked.has(entry.path);
                return (
                  <button
                    key={entry.path}
                    role="option"
                    aria-selected={chosen}
                    className={`ap-row${chosen ? ' sel' : ''}`}
                    disabled={added || busy}
                    onClick={() => togglePicked(entry.path)}
                    title={entry.path}
                  >
                    <span className="ap-box">{added || chosen ? <Check /> : null}</span>
                    <span className="ap-name">{entry.name}</span>
                    <span className="ap-path">{added ? t.apps.addedBadge : entry.path}</span>
                  </button>
                );
              })
            )}
          </div>

          <div className="ap-foot">
            <span className="sub">
              {picked.size === 0 ? t.apps.selectHint : t.apps.selected(picked.size)}
            </span>
            <button
              className="b pr"
              disabled={busy || picked.size === 0}
              onClick={() => void addPaths([...picked])}
            >
              {picked.size > 1 ? t.apps.addMany(picked.size) : t.apps.addOne}
            </button>
          </div>
        </div>
      ) : null}

      {msg ? <div className="sub" style={{ marginBottom: 10 }}>{msg}</div> : null}

      <table>
        <thead>
          <tr>
            <th>{t.apps.app}</th>
            <th>{t.apps.location}</th>
            <th style={{ textAlign: 'right' }}>{t.apps.actions}</th>
          </tr>
        </thead>
        <tbody>
          {apps.length === 0 ? (
            <tr>
              <td colSpan={3} className="sub">
                {systemWide ? t.apps.empty : t.apps.emptyScoped}
              </td>
            </tr>
          ) : (
            apps.map(file => (
              <tr key={file}>
                <td>{appName(file)}</td>
                <td className="mono sub" style={{ overflowWrap: 'anywhere' }}>
                  {file}
                </td>
                <td>
                  <div className="mini">
                    {state.platform === 'linux' ? (
                      <button
                        aria-label={t.apps.launchAria(appName(file))}
                        title={t.apps.launchTitle}
                        disabled={busy}
                        onClick={() => void launch(file)}
                      >
                        <Play />
                      </button>
                    ) : null}
                    <button
                      aria-label={t.apps.removeAria(appName(file))}
                      title={t.apps.remove}
                      onClick={() => remove(file)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <div className="ap-veil" aria-hidden="true">
        {t.apps.drop}
      </div>
    </div>
  );
}
