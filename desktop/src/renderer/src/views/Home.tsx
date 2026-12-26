import { useEffect, useState, type CSSProperties } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { Slide } from '@/components/Slide';
import { useLang } from '@/components/lang-provider';
import { cleanOutput, routeLabel } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { AppState, HistoryEntry } from '@/lib/types';
import type { Ui } from '@/lib/ui';

const SAMPLES = 60;

/** Live throughput, streamed through the current route once a second. */
function Bandwidth({ connected }: { connected: boolean }) {
  const { t } = useLang();
  const [samples, setSamples] = useState<number[]>([]);

  useEffect(() => {
    setSamples([]);
    if (!connected) return;

    const off = window.iprotate.onSpeedSample(sample => {
      if (!sample.ok || typeof sample.mbps !== 'number') return;
      const mbps = sample.mbps;
      setSamples(current => [...current, mbps].slice(-SAMPLES));
    });

    // A hidden window stays alive in the tray, so stop the test download with it.
    const watch = () =>
      void (document.visibilityState === 'hidden'
        ? window.iprotate.stopSpeedWatch()
        : window.iprotate.startSpeedWatch());
    document.addEventListener('visibilitychange', watch);
    watch();

    return () => {
      off();
      document.removeEventListener('visibilitychange', watch);
      void window.iprotate.stopSpeedWatch();
    };
  }, [connected]);

  const peak = Math.max(0.5, ...samples);
  const line = samples
    .map((value, i) => `${SAMPLES - samples.length + i},${(38 - (value / peak) * 34).toFixed(1)}`)
    .join(' L');

  return (
    <section>
      <h2>{t.overview.bandwidth}</h2>
      <p className="speed">
        {samples.length ? samples[samples.length - 1].toFixed(1) : '0.0'}
        <small>Mb/s</small>
      </p>
      <svg className="flow" viewBox={`0 0 ${SAMPLES - 1} 40`} preserveAspectRatio="none" aria-hidden="true">
        {samples.length > 1 ? (
          <>
            <path className="area" d={`M${line} L${SAMPLES - 1},40 L${SAMPLES - samples.length},40 Z`} />
            <path className="line" d={`M${line}`} />
          </>
        ) : (
          <path className="line idle" d={`M0,38 L${SAMPLES - 1},38`} />
        )}
      </svg>
    </section>
  );
}

/** The last meaningful line the rotation left behind, in words that say what to do. */
function failureText(state: AppState, t: Dict): string {
  if (!state.lastExit) return '';
  const raw =
    cleanOutput(state.lastExit.output)
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !/^\[info\]/i.test(line))
      .pop() || t.overview.failures.exitCode(state.lastExit.code);

  const text = raw.toLowerCase();
  const has = (...words: string[]) => words.some(word => text.includes(word));
  const say = t.overview.failures;

  if (has('tor') && has('not found', 'missing', 'enoent')) return say.torMissing;
  if (has('port') && has('in use')) return say.portInUse(state.torPort);
  if (has('bootstrap') && has('timeout')) return say.bootstrapTimeout;
  if (has('dead proxy', 'proxy failed', 'connection refused')) return say.deadProxy;
  if (has('econnrefused')) return say.connectionRefused;
  if (has('timeout', 'timed out')) return say.timeout;
  if (has('invalid proxy', 'bad proxy')) return say.invalidProxy;
  return raw;
}

export function Home({
  state,
  ui,
  previous,
  recent,
  onToggle,
}: {
  state: AppState;
  ui: Ui;
  previous: HistoryEntry | null;
  recent: HistoryEntry[];
  onToggle: () => void;
}) {
  const { t } = useLang();
  const connected = state.connected && state.running;
  const active = state.running || state.starting;
  const boot = state.tor.running ? state.tor.bootstrap : null;

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const left =
    connected && state.lastRotation
      ? Math.max(0, Math.ceil((state.lastRotation + state.interval * 1000 - now) / 1000))
      : null;

  // The bright edge of the glass: how far Tor has come, then the time until the next change.
  const edge = left !== null ? 1 - left / state.interval : active ? (boot ?? 0) / 100 : 0;

  const needsSetup =
    !active && !state.tor.installed && !state.tor.running && state.proxies.length === 0;

  const title = connected && state.ip ? state.ip : active ? t.overview.connecting : t.overview.idle;
  const place = connected
    ? [state.current?.city, state.country].filter(Boolean).join(', ') || t.common.unknown
    : active
      ? boot === null
        ? t.overview.firstExit
        : t.overview.bootstrapped(boot)
      : needsSetup
        ? t.overview.failures.torMissing
        : failureText(state, t) || t.overview.idleHint;

  // The address changes one digit after another, like a departure board.
  const digits = connected && state.ip ? [...state.ip] : null;

  const exits = [...new Map(recent.map(entry => [entry.ip, entry])).values()].slice(0, 3);

  const facts: [string, string][] = [
    [
      'Tor',
      state.tor.running ? (boot === null ? t.overview.on : `${boot}%`) : t.overview.off,
    ],
    [t.overview.pool, String(state.proxies.length)],
    [t.overview.systemWide, state.settings.systemWide ? t.overview.on : t.overview.off],
    ['Killswitch', state.protection.killswitch ? t.overview.on : t.overview.off],
  ];

  return (
    <div className="home">
      <span className={active ? 'edge live' : 'edge'} style={{ '--edge': edge } as CSSProperties} />

      <section className="who">
        <h1
          key={title}
          className={digits ? 'digits' : undefined}
          style={{ '--chars': Math.max(title.length, 12) } as CSSProperties}
          aria-label={title}
        >
          {digits
            ? digits.map((char, i) => (
                <span key={i} style={{ '--i': i } as CSSProperties}>
                  {char}
                </span>
              ))
            : title}
        </h1>
        <p className="place">{place}</p>
        {connected ? (
          <p className="route">
            {state.currentProxy ? routeLabel(state.currentProxy) : `Tor · 127.0.0.1:${state.torPort}`}
            {previous?.ip ? (
              <span>
                {t.overview.was} <s>{previous.ip}</s>
              </span>
            ) : null}
          </p>
        ) : null}
      </section>

      <section className="drive">
        <Slide
          on={active}
          busy={ui.busy}
          text={
            connected ? t.overview.slideToStop : active ? t.overview.connecting : t.overview.slideToStart
          }
          label={active ? t.overview.stopRouting : t.overview.startRouting}
          onToggle={onToggle}
        />
        <div className="next">
          <button
            className="btn"
            disabled={!connected || ui.busy}
            onClick={() => void ui.act(() => window.iprotate.changeIp(), '', t.app.changeFailed)}
          >
            {ui.busy && connected ? <Loader2 className="spin" /> : <RefreshCw />}
            {t.overview.changeIp}
          </button>
          <span>
            {left === null
              ? t.overview.changesEvery(state.interval)
              : left === 0
                ? t.overview.changingNow
                : t.overview.nextChange(left)}
          </span>
        </div>
      </section>

      <Bandwidth connected={connected} />

      <section className="exits-list">
        <h2>{t.overview.recentExits}</h2>
        {exits.length === 0 ? (
          <p className="quiet">{t.overview.noExits}</p>
        ) : (
          <ul>
            {exits.map(entry => (
              <li key={entry.ip}>
                <span title={entry.ip}>{entry.ip}</span>
                <span>{entry.city || entry.country || t.common.unknown}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <dl className="facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
