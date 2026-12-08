import { useEffect } from 'react';
import { useLang } from '@/components/lang-provider';

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLang();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="cover" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="cbox">
        <h2 id="confirm-title">{title}</h2>
        <p>{message}</p>
        <div className="cbox-foot">
          <button className="b" onClick={onCancel}>
            {t.common.cancel}
          </button>
          <button
            className="b pr"
            style={danger ? { background: '#ff6b60', borderColor: '#ff6b60', color: '#000' } : undefined}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
