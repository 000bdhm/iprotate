import { useEffect, useState } from 'react';
import {
  Activity as ActivityIcon,
  AppWindow,
  Home,
  Network,
  RotateCcw,
  Settings as SettingsIcon,
} from 'lucide-react';
import { useIprotate } from '@/lib/hooks';
import { useLang } from '@/components/lang-provider';
import { cn } from '@/lib/utils';
import type { View } from '@/lib/types';
import { ClosePrompt } from '@/components/ClosePrompt';
import { Activity } from '@/views/Activity';
import { Apps } from '@/views/Apps';
import { Overview } from '@/views/Overview';
import { Proxies } from '@/views/Proxies';
import { Settings } from '@/views/Settings';

const DETAIL_KEY = 'iprotate.mapdetail';

function loadDetail(): number {
  const stored = Number(localStorage.getItem(DETAIL_KEY));
  return Number.isInteger(stored) && stored >= 1 && stored <= 4 ? stored : 2;
}

export default function App() {
  const { state, error, refresh } = useIprotate();
  const { t } = useLang();
  const [view, setView] = useState<View>('overview');
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mapDetail, setMapDetail] = useState(loadDetail);
  const [closePrompt, setClosePrompt] = useState(false);

  const NAV: { value: View; label: string; icon: typeof Home }[] = [
    { value: 'overview', label: t.nav.home, icon: Home },
    { value: 'proxies', label: t.nav.proxies, icon: Network },
    { value: 'apps', label: t.nav.apps, icon: AppWindow },
    { value: 'activity', label: t.nav.activity, icon: ActivityIcon },
  ];

  // The main process asks before hiding to the tray or quitting.
  useEffect(() => window.iprotate.onCloseRequest(() => setClosePrompt(true)), []);

  async function toggleRotation() {
    if (!state) return;

    setBusy(true);
    const active = state.running || state.starting;
    const result = active
      ? await window.iprotate.stopRotation()
      : await window.iprotate.startRotation();
    setBusy(false);
    setActionError(result.ok ? null : result.error || t.app.rotationFailed);
    await refresh();
  }

  // Space starts or stops rotation unless you are typing or a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.defaultPrevented || settingsOpen) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (
        target?.getAttribute('role') === 'switch' ||
        tag === 'select' ||
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'button' ||
        tag === 'a' ||
        target?.isContentEditable
      )
        return;
      event.preventDefault();
      void toggleRotation();
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function changeIp() {
    if (!state) return;

    setBusy(true);
    const result = await window.iprotate.changeIp();
    setBusy(false);
    setActionError(result.ok ? null : result.error || t.app.changeFailed);
    await refresh();
  }

  function changeDetail(value: number) {
    setMapDetail(value);
    try {
      localStorage.setItem(DETAIL_KEY, String(value));
    } catch {
      /* a preference that cannot be stored still applies for this session */
    }
  }

  if (!state) {
    return (
      <div className="boot-screen">
        <div className="sub">{error ? t.app.bridgeDown : t.app.connecting}</div>
        {error ? (
          <>
            <pre>{error}</pre>
            <button className="b" onClick={() => void refresh()}>
              <RotateCcw />
              {t.app.retry}
            </button>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div className={cn('app', state.running && 'run')}>
        {settingsOpen ? null : <div className="titlebar" />}

        <aside className="rail">
          {NAV.map(item => {
            const Icon = item.icon;
            return (
              <button
                key={item.value}
                className={cn('nav', view === item.value && 'on')}
                title={item.label}
                aria-label={item.label}
                aria-pressed={view === item.value}
                onClick={() => setView(item.value)}
              >
                <Icon />
              </button>
            );
          })}

          <div className="sp" />

          <button
            className="nav"
            title={t.nav.settings}
            aria-label={t.nav.settings}
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon />
          </button>
          <span className="dot" />
        </aside>

        <main>
          {view === 'overview' ? (
            <Overview
              state={state}
              busy={busy}
              error={actionError}
              mapDetail={mapDetail}
              live={!settingsOpen}
              onToggle={() => void toggleRotation()}
              onChange={() => void changeIp()}
            />
          ) : null}

          {view === 'proxies' ? (
            <div className="scroll">
              <Proxies state={state} onRefresh={refresh} />
            </div>
          ) : null}

          {view === 'apps' ? (
            <div className="scroll">
              <Apps state={state} onRefresh={refresh} />
            </div>
          ) : null}

          {view === 'activity' ? (
            <div className="scroll">
              <Activity state={state} onRefresh={refresh} />
            </div>
          ) : null}
        </main>
      </div>

      {settingsOpen ? (
        <Settings
          state={state}
          onRefresh={refresh}
          onClose={() => setSettingsOpen(false)}
          mapDetail={mapDetail}
          onMapDetail={changeDetail}
        />
      ) : null}

      {closePrompt ? <ClosePrompt onDone={() => setClosePrompt(false)} /> : null}
    </>
  );
}
