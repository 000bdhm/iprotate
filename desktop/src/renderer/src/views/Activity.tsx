import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useLang } from '@/components/lang-provider';
import { formatTime, timeAgo } from '@/lib/format';
import type { AppState, HistoryEntry } from '@/lib/types';

export function Activity({ state, onRefresh }: { state: AppState; onRefresh: () => Promise<void> }) {
  const { lang, t } = useLang();
  const lastRotationTime = state.lastRotation
    ? new Date(state.lastRotation)
    : null;
  const [, setTick] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function eventLabel(event: HistoryEntry['event']): string {
    if (event === 'rotation') return t.activity.changed;
    if (event === 'rotation_failed') return t.activity.failed;
    if (event === 'proxy_failed') return t.activity.proxyFailed;
    return event;
  }

  useEffect(() => {
    // Re-render every 30 seconds so the relative time stays honest.
    const interval = setInterval(() => setTick(tick => tick + 1), 30_000);
    return () => clearInterval(interval);
  }, []);

  async function clearLog() {
    setConfirmClear(false);
    const result = await window.iprotate.clearLog();
    if (!result.ok) setError(result.error || t.activity.clearFailed);
    else setError(null);
    await onRefresh();
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <h1>{t.activity.title}</h1>
          <div className="sub">{t.activity.sub}</div>
        </div>
        <div>
          {lastRotationTime ? (
            <span className="sub" style={{ marginBottom: 8 }}>
              {t.activity.lastRotation(timeAgo(state.lastRotation, t.common))}
            </span>
          ) : (
            <span className="sub" style={{ marginBottom: 8, color: 'var(--dim)' }}>
              {t.activity.noRotation}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="b" onClick={() => void window.iprotate.openPath('log')}>
            {t.activity.openLog}
          </button>
          <button className="b" onClick={() => setConfirmClear(true)}>
            {t.activity.clearLog}
          </button>
        </div>
      </div>

      {error ? <div className="sub err">{error}</div> : null}

      <table>
        <thead>
          <tr>
            <th>{t.activity.time}</th>
            <th>{t.activity.event}</th>
            <th>{t.activity.exit}</th>
            <th>{t.activity.location}</th>
          </tr>
        </thead>
        <tbody>
          {state.history.length === 0 ? (
            <tr>
              <td colSpan={4} className="sub">
                {t.activity.empty}
              </td>
            </tr>
          ) : (
            state.history.map((entry, index) => (
              <tr key={`${entry.time}-${index}`}>
                <td className="mono">{formatTime(entry.time, lang)}</td>
                <td>{eventLabel(entry.event)}</td>
                <td className="mono">
                  {entry.event === 'rotation'
                    ? entry.ip || '—'
                    : entry.proxy || entry.error || t.activity.unknownError}
                </td>
                <td>
                  {[entry.city, entry.country].filter(Boolean).join(', ') || '—'}
                  <span className="sub"> · {timeAgo(entry.time, t.common)}</span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {confirmClear ? (
        <ConfirmDialog
          title={t.activity.confirmTitle}
          message={t.activity.confirmBody}
          confirmLabel={t.activity.confirmLabel}
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => void clearLog()}
        />
      ) : null}
    </>
  );
}
