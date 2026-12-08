import { useEffect, useState } from 'react';
import { ArrowDownToLine, LogOut } from 'lucide-react';
import { useLang } from '@/components/lang-provider';
import type { CloseAction } from '@/lib/types';

export function ClosePrompt({ onDone }: { onDone: () => void }) {
  const { t } = useLang();
  const [choice, setChoice] = useState<'tray' | 'quit'>('tray');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choices: {
    value: Extract<CloseAction, 'tray' | 'quit'>;
    label: string;
    hint: string;
    icon: typeof LogOut;
  }[] = [
    { value: 'tray', label: t.close.keep, hint: t.close.keepHint, icon: ArrowDownToLine },
    { value: 'quit', label: t.close.quit, hint: t.close.quitHint, icon: LogOut },
  ];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDone();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  async function answer(remember: boolean) {
    setBusy(true);
    const result = await window.iprotate.respondClose(choice, remember);
    setBusy(false);
    if (!result.ok) {
      setError(result.error || t.close.failed);
      return;
    }
    onDone();
  }

  return (
    <div className="cover" role="dialog" aria-modal="true" aria-labelledby="close-title">
      <div className="cbox">
        <h2 id="close-title">{t.close.title}</h2>
        <p>{t.close.sub}</p>

        <div className="opts">
          {choices.map(item => {
            const Icon = item.icon;
            const on = choice === item.value;
            return (
              <button
                key={item.value}
                className={`opt${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => setChoice(item.value)}
              >
                <Icon />
                <div>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </div>
                <span className="tick" />
              </button>
            );
          })}
        </div>

        {error ? <div className="sub err">{error}</div> : null}

        <div className="cbox-foot">
          <button className="b" onClick={onDone} disabled={busy}>
            {t.close.cancel}
          </button>
          <button className="b" onClick={() => void answer(false)} disabled={busy}>
            {t.close.once}
          </button>
          <button className="b pr" onClick={() => void answer(true)} disabled={busy}>
            {t.close.save}
          </button>
        </div>

        <div className="sub cbox-note">{t.close.note}</div>
      </div>
    </div>
  );
}
