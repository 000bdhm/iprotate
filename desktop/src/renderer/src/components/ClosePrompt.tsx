import { useState } from 'react';
import { ArrowDownToLine, LogOut } from 'lucide-react';
import { Dialog } from '@/components/Dialog';
import { useLang } from '@/components/lang-provider';
import type { Ui } from '@/lib/ui';

export function ClosePrompt({ ui, onDone }: { ui: Ui; onDone: () => void }) {
  const { t } = useLang();
  const [remember, setRemember] = useState(false);

  // Cancelling has to be reported too: the main process hides the window by itself
  // when it hears nothing for 15 seconds.
  async function answer(action: 'tray' | 'quit' | 'cancel') {
    onDone();
    const result = await window.iprotate.respondClose(action, remember);
    if (!result.ok) ui.say(result.error || t.close.failed, true);
  }

  return (
    <Dialog title={t.close.title} text={t.close.sub} onClose={() => void answer('cancel')}>
      <div className="exits">
        <button onClick={() => void answer('tray')}>
          <ArrowDownToLine />
          <strong>{t.close.keep}</strong>
          <small>{t.close.keepHint}</small>
        </button>
        <button onClick={() => void answer('quit')}>
          <LogOut />
          <strong>{t.close.quit}</strong>
          <small>{t.close.quitHint}</small>
        </button>
      </div>
      <footer>
        <label className="check">
          <input
            type="checkbox"
            checked={remember}
            onChange={event => setRemember(event.target.checked)}
          />
          {t.close.remember}
        </label>
        <button className="btn" onClick={() => void answer('cancel')}>
          {t.common.cancel}
        </button>
      </footer>
    </Dialog>
  );
}
