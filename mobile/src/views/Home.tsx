import { useEffect, useMemo, useState } from 'react';
import { Power } from 'lucide-react';
import type { AppState, HistoryEntry, Mode } from '@/lib/types';
import { errorText, useI18n } from '@/lib/i18n';
import { clock, speed } from '@/lib/format';
import { Flag, Morph } from '@/components/ui';
import { useRate } from '@/lib/hooks';
import { DotMap } from '@/components/DotMap';

interface Props {
  state: AppState;
  history: HistoryEntry[];
  onToggle: () => void;
  onChangeIp: () => Promise<void>;
  onMode: (m: Mode) => void;
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function Home({ state: s, history, onToggle, onChangeIp, onMode }: Props) {
  const { t } = useI18n();
  const now = useNow(1000);
  const [changing, setChanging] = useState(false);
  const [open, setOpen] = useState(false);

  const down = useRate(s.traffic.down, s.running);
  const up = useRate(s.traffic.up, s.running);

  const status = s.running ? 'on' : s.starting ? 'starting' : 'off';
  const route = s.mode === 'pool' ? t('mode.pool') : t('mode.tor');

  const secondsLeft = s.nextRotation ? Math.max(0, (s.nextRotation - now) / 1000) : null;
  const progress = s.running ? 1 : s.starting ? 0.28 : 0;
  const dash = 201;

  const rotations = useMemo(() => history.filter((h) => h.event === 'rotation').length, [history]);
  const countries = useMemo(
    () => new Set(history.filter((h) => h.event === 'rotation' && h.countryCode).map((h) => h.countryCode)).size,
    [history],
  );
  const points = useMemo(
    () => history.filter((h) => h.event === 'rotation' && h.lat != null && h.lon != null).map((h) => ({ lat: h.lat!, lon: h.lon! })),
    [history],
  );
  const current = useMemo(
    () => (s.running && s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : null),
    [s.running, s.lat, s.lon],
  );
  const trail = useMemo(() => (s.running ? points.slice(-8) : []), [s.running, points]);
  const recent = useMemo(() => history.filter((h) => h.event === 'rotation' && h.ip).slice(-6).reverse(), [history]);

  const change = async () => {
    setChanging(true);
    try {
      await onChangeIp();
    } finally {
      setChanging(false);
    }
  };

  const label = s.running ? t('hero.on') : s.starting ? t('hero.starting') : t('hero.off');
  const ipLabel = s.running ? (s.mode === 'pool' ? t('home.ipProxy') : t('home.ipTor')) : t('home.ipReal');
  const ipText = s.running ? (s.ip ?? t('ip.unknown')) : '###.###.###.##';
  const where = s.country ?? t('home.now');
  const via = s.running ? [s.city, t('ip.via', { route })].filter(Boolean).join(', ') : t('home.connectHint');

  const stage = s.starting
    ? s.stage
      ? t(`hero.stage.${s.stage}` as const) + (s.stage === 'tor' && s.bootstrap > 0 ? ` · ${s.bootstrap}%` : '')
      : t('hero.starting')
    : null;

  return (
    <>
      <DotMap current={current} trail={trail} status={status} />
      <div className="veil" />

      <div className="status">
        <div className="lb">
          <i />
          <span>{label}</span>
        </div>
        <div className="ip">
          <span>{ipLabel}</span>{' '}
          <b>
            <Morph text={ipText} />
          </b>
        </div>
      </div>

      {s.error && (
        <div className="err" role="alert">
          {errorText(t, s.error)}
        </div>
      )}

      <section className="panel">
        <div className="pm">
          <button className="who" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={t('home.recents')}>
            <Flag code={s.countryCode} />
            <span>
              <b>{where}</b>
              <i>{via}</i>
            </span>
          </button>
          <button
            className={`ringbtn${s.starting ? ' spin' : ''}`}
            onClick={onToggle}
            aria-label={s.running ? t('hero.tapStop') : t('hero.tapStart')}
          >
            <svg className="r" viewBox="0 0 68 68">
              <circle className="bg" cx="34" cy="34" r="32" />
              <circle
                className="pr"
                cx="34"
                cy="34"
                r="32"
                style={{ strokeDasharray: dash, strokeDashoffset: dash * (1 - Math.min(1, Math.max(0, progress))) }}
              />
            </svg>
            <Power className="pw" size={24} strokeWidth={1.8} />
          </button>
        </div>

        {s.running && (
          <div className="meta">
            <div>
              {t('ip.nextIn', { t: secondsLeft === null ? '—' : clock(secondsLeft) })} ·{' '}
              {rotations === 1 ? t('home.rotOne', { n: 1 }) : t('home.rotMany', { n: rotations })} ·{' '}
              {countries === 1 ? t('home.countryOne', { n: 1 }) : t('home.countryMany', { n: countries })}
            </div>
            <div className="traffic">
              {t('traffic.down')} {speed(down)} · {t('traffic.up')} {speed(up)}
            </div>
          </div>
        )}
        {stage && <div className="meta">{stage}</div>}

        <div className="acts">
          <button disabled={!s.running || changing} onClick={() => void change()}>
            {changing ? t('ip.changing') : t('ip.change')}
          </button>
          <button disabled={s.running || s.starting} onClick={() => onMode(s.mode === 'pool' ? 'tor' : 'pool')}>
            {t('home.route', { route })}
          </button>
        </div>

        {s.platform === 'ios' && <p className="fine">{t('home.iosNote')}</p>}

        {open && (
          <div className="rec">
            {recent.length === 0 ? (
              <p className="empty">{t('home.recents')}</p>
            ) : (
              recent.map((h, i) => (
                <div className="item" key={`${h.time}-${i}`}>
                  <Flag code={h.countryCode} />
                  <div className="t">
                    <b>{h.country}</b>
                    <span>{h.city}</span>
                  </div>
                  <span className="ipx">{h.ip}</span>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </>
  );
}
