import { useEffect, useState, type CSSProperties } from 'react';
import { Activity as ActivityIcon, AppWindow, ArrowDownToLine, Globe, Network, Settings as Cog } from 'lucide-react';
import { ClosePrompt } from '@/components/ClosePrompt';
import { Glass } from '@/components/Glass';
import { Sky } from '@/components/Sky';
import { useLang } from '@/components/lang-provider';
import { useIprotate } from '@/lib/hooks';
import type { Point } from '@/lib/sky';
import type { ActionResult, View } from '@/lib/types';
import type { Ui } from '@/lib/ui';
import { Activity } from '@/views/Activity';
import { Apps } from '@/views/Apps';
import { Home } from '@/views/Home';
import { Proxies } from '@/views/Proxies';
import { Settings, type SectionId } from '@/views/Settings';

const DETAIL_KEY = 'iprotate.mapdetail';
const SILL = 256; // how much of the pane shows on the home view

function loadDetail(): number {
  const stored = Number(localStorage.getItem(DETAIL_KEY));
  return Number.isInteger(stored) && stored >= 1 && stored <= 4 ? stored : 4;
}

function pointOf(source?: { lat?: number | null; lon?: number | null } | null): Point | null {
  return typeof source?.lat === 'number' && typeof source.lon === 'number'
    ? { lat: source.lat, lon: source.lon }
    : null;
}

export default function App() {
  const { state, error, refresh } = useIprotate();
  const { t } = useLang();
  const [view, setView] = useState<View>('home');
  const [section, setSection] = useState<SectionId>('routing');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [detail, setDetail] = useState(loadDetail);
  const [closing, setClosing] = useState(false);

  // The main process asks before hiding to the tray or quitting.
  useEffect(() => window.iprotate.onCloseRequest(() => setClosing(true)), []);

  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), note.bad ? 12_000 : 4_500);
    return () => window.clearTimeout(id);
  }, [note]);

  const ui: Ui = {
    busy,
    refresh,
    say: (text, bad = false) => setNote({ text, bad }),
    async act<T extends ActionResult>(
      run: () => Promise<T>,
      done: string | ((result: T) => string),
      failed: string
    ) {
      setBusy(true);
      const result = await run();
      setBusy(false);
      const text = !result.ok
        ? result.error || failed
        : typeof done === 'string'
          ? done
          : done(result);
      if (text) ui.say(text, !result.ok);
      await refresh();
      return result;
    },
  };

  const active = Boolean(state && (state.running || state.starting));

  function toggle() {
    void ui.act(
      () => (active ? window.iprotate.stopRotation() : window.iprotate.startRotation()),
      '',
      t.app.rotationFailed
    );
  }

  // Space starts or stops rotation unless a control has the focus or a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.defaultPrevented || event.repeat) return;
      if (!state || busy || view === 'settings' || document.querySelector('dialog[open]')) return;
      const target = event.target as HTMLElement;
      if (target.closest('button, a, input, select, textarea, [role="switch"]')) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function changeDetail(value: number) {
    setDetail(value);
    try {
      localStorage.setItem(DETAIL_KEY, String(value));
    } catch {
      /* a preference that cannot be stored still applies for this session */
    }
  }

  if (!state) {
    return (
      <>
        <Sky place={null} from={null} label="" detail={detail} floor={0} />
        <div className="drag" />
        <div className="boot" role="status">
          <p>{error ? t.app.bridgeDown : t.app.connecting}</p>
          {error ? (
            <>
              <pre>{error}</pre>
              <button className="btn" onClick={() => void refresh()}>
                {t.app.retry}
              </button>
            </>
          ) : null}
        </div>
      </>
    );
  }

  const connected = state.connected && state.running;
  const rotations = state.history.filter(entry => entry.event === 'rotation');
  const here = rotations.find(entry => entry.ip && entry.ip === state.ip);
  const previous = rotations.find(entry => entry.ip && entry.ip !== state.ip) ?? null;
  const place = connected ? (pointOf(state.current) ?? pointOf(here)) : null;
  const city = state.current?.city || here?.city || state.country || '';

  const NAV: [View, string, typeof Globe][] = [
    ['home', t.nav.home, Globe],
    ['proxies', t.nav.proxies, Network],
    ['apps', t.nav.apps, AppWindow],
    ['activity', t.nav.activity, ActivityIcon],
    ['settings', t.nav.settings, Cog],
  ];

  return (
    <div className="app" style={{ '--sill': `${SILL}px` } as CSSProperties}>
      <Sky place={place} from={place && pointOf(previous)} label={city} detail={detail} floor={SILL} />

      <div className="drag" />
      <div className="name">
        <span>iprotate</span>
        {['ready', 'available'].includes(state.update.status) ? (
          <button
            className="btn main"
            aria-label={t.settings.updates.chip}
            title={t.settings.updates.status[state.update.status](state.update.version ?? '')}
            onClick={() => {
              setSection('updates');
              setView('settings');
            }}
          >
            <ArrowDownToLine />
            <span>{t.settings.updates.chip}</span>
          </button>
        ) : null}
      </div>

      <Glass className="nav">
        <nav>
          {NAV.map(([id, label, Icon]) => (
            <button
              key={id}
              aria-current={view === id ? 'page' : undefined}
              onClick={() => setView(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
      </Glass>

      <main className={view === 'home' ? 'low' : undefined}>
        <Glass className="pane">
          {view === 'home' ? (
            <Home
              state={state}
              ui={ui}
              previous={previous}
              recent={rotations}
              onToggle={toggle}
            />
          ) : (
            <div className="sheet" key={view}>
              {view === 'proxies' ? <Proxies state={state} ui={ui} /> : null}
              {view === 'apps' ? <Apps state={state} ui={ui} /> : null}
              {view === 'activity' ? <Activity state={state} ui={ui} /> : null}
              {view === 'settings' ? (
                <Settings
                  state={state}
                  ui={ui}
                  detail={detail}
                  onDetail={changeDetail}
                  section={section}
                  onSection={setSection}
                />
              ) : null}
            </div>
          )}
        </Glass>
      </main>

      <div className="notes" role="status">
        {note ? (
          <button className={note.bad ? 'note bad' : 'note'} onClick={() => setNote(null)}>
            {note.text}
          </button>
        ) : null}
      </div>

      {closing ? <ClosePrompt ui={ui} onDone={() => setClosing(false)} /> : null}
    </div>
  );
}
