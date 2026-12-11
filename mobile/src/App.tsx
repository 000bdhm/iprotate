import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Home as HomeIcon, LayoutGrid, SlidersHorizontal } from 'lucide-react';
import { api } from '@/lib/bridge';
import { useAppState, useHistory } from '@/lib/hooks';
import { I18nContext, detectLang, errorText, makeT, saveLang, type Key, type Lang } from '@/lib/i18n';
import type { Mode, Result } from '@/lib/types';
import { intervalLabel } from '@/lib/format';
import { Sheet, Toast } from '@/components/ui';
import { Home } from '@/views/Home';
import { Proxies } from '@/views/Proxies';
import { Apps } from '@/views/Apps';
import { Settings } from '@/views/Settings';

type Tab = 'home' | 'proxies' | 'apps' | 'settings';

const ORDER: Tab[] = ['home', 'proxies', 'apps', 'settings'];

const INTERVALS = [30, 60, 120, 300, 600, 1800, 3600];

/** Returns the old screen as a dead clone that fades out, so the map does not snap in. */
function fadeScreen(phone: HTMLElement | null) {
  if (!phone || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const screen = phone.querySelector('.screen');
  if (!screen) return;
  const ghost = screen.cloneNode(true) as HTMLElement;
  ghost.classList.add('ghost');
  ghost.setAttribute('aria-hidden', 'true');
  phone.appendChild(ghost);
  setTimeout(() => ghost.remove(), 240);
}

export default function App() {
  const [lang, setLangState] = useState<Lang>(detectLang);
  const i18n = useMemo(
    () => ({
      lang,
      t: makeT(lang),
      setLang: (l: Lang) => {
        saveLang(l);
        setLangState(l);
      },
    }),
    [lang],
  );
  const { t } = i18n;
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const { state, down, refresh } = useAppState();
  const history = useHistory(state?.historyRev);

  const [tab, setTab] = useState<Tab>('home');
  const [nav, setNav] = useState<{ dir: number; from: Tab }>({ dir: 1, from: 'home' });
  const [intervalOpen, setIntervalOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const phone = useRef<HTMLDivElement>(null);

  /** Slides the new tab in from the side you are heading to. */
  const go = (next: Tab) => {
    if (next === tab) return;
    setNav({ dir: ORDER.indexOf(next) > ORDER.indexOf(tab) ? 1 : -1, from: tab });
    if (next === 'home') fadeScreen(phone.current);
    setTab(next);
  };

  const toast = useCallback((m: string) => {
    setMessage(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 2800);
  }, []);

  const doRefresh = useCallback(async () => {
    await refresh();
  }, [refresh]);

  /** Runs a native call, shows its error if it has one, and refreshes either way. */
  const run = useCallback(
    async (fn: () => Promise<Result>) => {
      try {
        const r = await fn();
        if (!r.ok && r.error) toast(errorText(t, r.error));
      } catch {
        toast(t('err.generic' as Key));
      }
      await refresh();
    },
    [refresh, t, toast],
  );

  if (!state) {
    return (
      <div className="boot">
        <div className="boot-orb" />
        {down && <p className="muted">…</p>}
      </div>
    );
  }

  const idle = !state.running && !state.starting;
  const openVpnSettings = () => void run(() => api.openVpnSettings());
  const changeMode = (m: Mode) => {
    if (m === 'pool' && state.proxies.length === 0) {
      toast(t('home.needProxy'));
      return;
    }
    void run(() => api.saveSettings({ mode: m }));
  };

  // iOS cannot enumerate other apps, so split tunneling has nothing to show there.
  const tabs: { id: Tab; label: string; icon: typeof HomeIcon }[] = [
    { id: 'home', label: t('nav.home'), icon: HomeIcon },
    { id: 'proxies', label: t('nav.pool'), icon: Globe },
    ...(state.platform === 'ios' ? [] : [{ id: 'apps' as const, label: t('nav.apps'), icon: LayoutGrid }]),
    { id: 'settings', label: t('set.title'), icon: SlidersHorizontal },
  ];

  return (
    <I18nContext.Provider value={i18n}>
      <div
        className="phone"
        ref={phone}
        data-s={state.running ? 'on' : state.starting ? 'starting' : 'off'}
      >
        <div className="view" data-tab={tab} data-dir={nav.dir} data-from={nav.from}>
          {tab === 'home' && (
            <Home
              state={state}
              history={history}
              onToggle={() => void run(() => (idle ? api.start() : api.stop()))}
              onChangeIp={() => run(() => api.changeIp())}
              onMode={changeMode}
            />
          )}
          {tab === 'proxies' && <Proxies state={state} toast={toast} refresh={doRefresh} />}
          {tab === 'apps' && <Apps state={state} refresh={doRefresh} />}
          {tab === 'settings' && (
            <Settings
              state={state}
              toast={toast}
              refresh={doRefresh}
              onOpenVpnSettings={openVpnSettings}
              onOpenInterval={() => setIntervalOpen(true)}
            />
          )}
        </div>

        <nav className="nav" aria-label="Main">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`tab${tab === id ? ' on' : ''}`}
              onClick={() => go(id)}
              aria-label={label}
              aria-current={tab === id ? 'page' : undefined}
            >
              <Icon size={21} strokeWidth={tab === id ? 2.2 : 1.8} />
            </button>
          ))}
        </nav>

        <Toast message={message} />

        <Sheet open={intervalOpen} onClose={() => setIntervalOpen(false)} title={t('interval.title')}>
          <div className="chips">
            {INTERVALS.map((sec) => (
              <button
                key={sec}
                className={`chip${state.interval === sec ? ' on' : ''}`}
                onClick={() => {
                  void run(() => api.saveSettings({ interval: sec }));
                  setIntervalOpen(false);
                }}
              >
                {intervalLabel(sec, t)}
              </button>
            ))}
          </div>
          <p className="fine">{t('interval.hint')}</p>
        </Sheet>
      </div>
    </I18nContext.Provider>
  );
}
