import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { AppEntry, AppState, SplitMode } from '@/lib/types';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/bridge';
import { Segmented } from '@/components/ui';

type PickMode = 'all' | SplitMode;

interface Props {
  state: AppState;
  refresh: () => Promise<void>;
}

export function Apps({ state: s, refresh }: Props) {
  const { t } = useI18n();
  const [apps, setApps] = useState<AppEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [picker, setPicker] = useState(false);
  const [showSystem, setShowSystem] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(s.split.apps));
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    api
      .listApps()
      .then((r) => {
        if (!cancelled && r.ok) setApps(r.apps);
      })
      .catch(() => {
        if (!cancelled) setApps([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const save = (next: Set<string>) => {
    setSelected(next);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      await api.setSplit({ apps: [...next] });
      await refresh();
    }, 350);
  };

  const toggle = (pkg: string) => {
    const next = new Set(selected);
    if (next.has(pkg)) next.delete(pkg);
    else next.add(pkg);
    save(next);
  };

  /** Slips the row out before it disappears from the list. */
  const removeApp = (pkg: string) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      toggle(pkg);
      return;
    }
    setLeaving((v) => new Set(v).add(pkg));
    setTimeout(() => toggle(pkg), 200);
  };

  const mode: PickMode = !s.split.enabled ? 'all' : s.split.mode;
  const setMode = async (m: PickMode) => {
    await api.setSplit(m === 'all' ? { enabled: false } : { enabled: true, mode: m });
    await refresh();
  };

  const visible = useMemo(() => {
    if (!apps) return [];
    const q = query.trim().toLowerCase();
    return apps.filter((a) => {
      if (!showSystem && a.system && !selected.has(a.pkg)) return false;
      return !q || a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q);
    });
  }, [apps, query, showSystem, selected]);

  const chosen = useMemo(() => (apps ?? []).filter((a) => selected.has(a.pkg)), [apps, selected]);
  const emptyInclude = s.split.enabled && s.split.mode === 'include' && selected.size === 0;

  return (
    <section className={`screen${picker ? ' raised' : ''}`}>
      <h1 className="pg">{t('apps.title')}</h1>

      <Segmented<PickMode>
        value={mode}
        onChange={(m) => void setMode(m)}
        options={[
          { value: 'all', label: t('apps.mode.all') },
          { value: 'include', label: t('apps.mode.include') },
          { value: 'exclude', label: t('apps.mode.exclude') },
        ]}
      />

      <p className="hint">
        {mode === 'all' ? t('apps.allHint') : mode === 'include' ? t('apps.mode.includeHint') : t('apps.mode.excludeHint')}
      </p>
      {s.running && mode !== 'all' && <p className="hint">{t('apps.liveNote')}</p>}

      {emptyInclude && (
        <div className="warn" role="alert">
          <b>{t('apps.includeEmpty')}</b>
        </div>
      )}

      {mode !== 'all' && (
        <>
          {chosen.length > 0 ? (
            chosen.map((a) => (
              <div className={`item${leaving.has(a.pkg) ? ' leaving' : ''}`} key={a.pkg}>
                <span className="appic">
                  {a.icon ? <img src={a.icon} alt="" loading="lazy" /> : (a.name[0] ?? '?').toUpperCase()}
                </span>
                <div className="t">
                  <b>{a.name}</b>
                  <span>{a.pkg}</span>
                </div>
                <button className="rm" onClick={() => removeApp(a.pkg)} aria-label={t('apps.remove')}>
                  <X size={16} />
                </button>
              </div>
            ))
          ) : (
            <p className="empty">{t('apps.noneChosen')}</p>
          )}

          <button className="add" onClick={() => setPicker(true)}>
            {t('apps.addApps')}
          </button>
        </>
      )}

      {picker && (
        <div className="picker" role="dialog" aria-label={t('apps.pickTitle')}>
          <h1 className="pg">{t('apps.pickTitle')}</h1>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('apps.searchOrPkg')}
            aria-label={t('apps.search')}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <div className="rowacts">
            <button className={`chip${showSystem ? ' on' : ''}`} onClick={() => setShowSystem((v) => !v)}>
              {t('apps.showSystem')}
            </button>
          </div>
          <div className="list rows">
            {apps === null ? (
              <p className="empty">{t('apps.loading')}</p>
            ) : visible.length === 0 ? (
              <p className="empty">{t('apps.none')}</p>
            ) : (
              visible.map((a) => {
                const on = selected.has(a.pkg);
                return (
                  <button className="item" key={a.pkg} onClick={() => toggle(a.pkg)} aria-pressed={on}>
                    <span className="appic">
                      {a.icon ? <img src={a.icon} alt="" loading="lazy" /> : (a.name[0] ?? '?').toUpperCase()}
                    </span>
                    <div className="t">
                      <b>{a.name}</b>
                      <span>{a.pkg}</span>
                    </div>
                    <span className={`ck${on ? ' on' : ''}`}>{on && <Check size={13} strokeWidth={3} />}</span>
                  </button>
                );
              })
            )}
          </div>
          <button className="add" onClick={() => setPicker(false)}>
            {t('proxies.done')}
          </button>
        </div>
      )}
    </section>
  );
}
