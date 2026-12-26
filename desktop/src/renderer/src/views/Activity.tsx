import { useState } from 'react';
import { FileText, Trash2 } from 'lucide-react';
import { Confirm } from '@/components/Dialog';
import { useLang } from '@/components/lang-provider';
import { formatTime, timeAgo } from '@/lib/format';
import type { AppState } from '@/lib/types';
import type { Ui } from '@/lib/ui';

export function Activity({ state, ui }: { state: AppState; ui: Ui }) {
  const { lang, t } = useLang();
  const [confirm, setConfirm] = useState(false);

  const labels: Record<string, string> = {
    rotation: t.activity.changed,
    rotation_failed: t.activity.failed,
    proxy_failed: t.activity.proxyFailed,
  };

  return (
    <>
      <header>
        <div>
          <h1>{t.activity.title}</h1>
          <p>
            {state.lastRotation
              ? t.activity.lastRotation(timeAgo(state.lastRotation, t.common))
              : t.activity.sub}
          </p>
        </div>
        <button className="btn" onClick={() => void window.iprotate.openPath('log')}>
          <FileText />
          {t.activity.openLog}
        </button>
        <button className="btn" disabled={!state.history.length} onClick={() => setConfirm(true)}>
          <Trash2 />
          {t.activity.clearLog}
        </button>
      </header>

      {state.history.length === 0 ? (
        <p className="empty">{t.activity.empty}</p>
      ) : (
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
            {state.history.map((entry, index) => (
              <tr key={`${entry.time}-${index}`}>
                <td>
                  {formatTime(entry.time, lang)}
                  <small>{timeAgo(entry.time, t.common)}</small>
                </td>
                <td>
                  <span className={entry.event === 'rotation' ? 'tag good' : 'tag bad'}>
                    {labels[entry.event] ?? entry.event}
                  </span>
                </td>
                <td className="long">
                  {entry.event === 'rotation'
                    ? entry.ip || '—'
                    : entry.proxy || entry.error || t.activity.unknownError}
                </td>
                <td>{[entry.city, entry.country].filter(Boolean).join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {confirm ? (
        <Confirm
          title={t.activity.confirmTitle}
          text={t.activity.confirmBody}
          action={t.activity.confirmLabel}
          onClose={() => setConfirm(false)}
          onConfirm={() =>
            void ui.act(
              () => window.iprotate.clearLog(),
              t.settings.application.logCleared,
              t.activity.clearFailed
            )
          }
        />
      ) : null}
    </>
  );
}
