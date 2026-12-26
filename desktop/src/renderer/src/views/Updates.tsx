import { ArrowDownToLine, RefreshCw } from 'lucide-react';
import { SwitchRow } from '@/components/Row';
import { useLang } from '@/components/lang-provider';
import { timeAgo } from '@/lib/format';
import type { AppState } from '@/lib/types';
import type { Ui } from '@/lib/ui';

/** Release notes are Markdown from GitHub. They are shown as plain text: nothing in them runs or links. */
function Notes({ text }: { text: string }) {
  const blocks: { kind: 'h' | 'item' | 'p'; text: string }[] = [];
  let open = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '');
    // Tables list the files of a release, which this app fetches by itself.
    if (!line || line.startsWith('|')) {
      open = false;
    } else if (line.startsWith('#')) {
      blocks.push({ kind: 'h', text: line.replace(/^#+\s*/, '') });
      open = false;
    } else if (/^[-*] /.test(line)) {
      blocks.push({ kind: 'item', text: line.slice(2) });
      open = true;
    } else if (open) {
      blocks[blocks.length - 1].text += ` ${line}`;
    } else {
      blocks.push({ kind: 'p', text: line });
      open = true;
    }
  }

  // A heading with nothing left under it goes too.
  const kept = blocks.filter((block, index) => block.kind !== 'h' || (blocks[index + 1]?.kind ?? 'h') !== 'h');

  return kept.map((block, index) =>
    block.kind === 'h' ? (
      <h3 key={index}>{block.text}</h3>
    ) : (
      <p key={index} className={block.kind === 'item' ? 'item' : undefined}>
        {block.text}
      </p>
    )
  );
}

export function Updates({ state, ui }: { state: AppState; ui: Ui }) {
  const { t, lang } = useLang();
  const u = t.settings.updates;
  const { update, settings } = state;
  const { status, version = '' } = update;
  const title = u.status[status](version);
  const waiting = status === 'checking' || status === 'downloading' || status === 'installing';

  return (
    <div className="rows">
      <div className="update">
        <strong role="status">{title}</strong>
        <p>
          {status === 'ready'
            ? u.readyHint
            : status === 'available'
              ? u.availableHint
              : status === 'error'
                ? update.error
                : status === 'downloading'
                  ? new Intl.NumberFormat(lang, { style: 'percent' }).format((update.percent ?? 0) / 100)
                  : u.installed(
                      state.version,
                      update.checkedAt ? timeAgo(update.checkedAt, t.common) : null
                    )}
        </p>
        {status === 'downloading' ? (
          <progress max={100} value={update.percent ?? 0} aria-label={title} />
        ) : null}

        {status === 'ready' ? (
          <button
            className="btn main"
            disabled={ui.busy}
            onClick={() => void ui.act(() => window.iprotate.installUpdate(), '', u.failed)}
          >
            <ArrowDownToLine />
            {u.install}
          </button>
        ) : status === 'available' ? (
          <button className="btn main" onClick={() => window.open(update.url)}>
            {u.open}
          </button>
        ) : (
          <button
            className="btn"
            disabled={ui.busy || waiting}
            onClick={() => void ui.act(() => window.iprotate.checkForUpdates(), '', u.failed)}
          >
            <RefreshCw />
            {status === 'error' ? u.retry : u.check}
          </button>
        )}
      </div>

      <SwitchRow
        title={u.beta}
        text={u.betaDesc}
        on={settings.betaUpdates}
        disabled={ui.busy || status === 'installing'}
        onToggle={() =>
          void ui.act(
            () => window.iprotate.saveSettings({ betaUpdates: !settings.betaUpdates }),
            settings.betaUpdates ? u.betaOff : u.betaOn,
            t.settings.routing.settingFailed
          )
        }
      />
      {update.auto ? null : <p className="quiet">{u.autoOff}</p>}

      {update.notes ? (
        <div className="release" aria-label={u.notes} role="region">
          <Notes text={update.notes} />
        </div>
      ) : null}
    </div>
  );
}
