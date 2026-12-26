import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Glass } from '@/components/Glass';
import { useLang } from '@/components/lang-provider';

/** The native modal brings the focus trap, Escape and focus return with it. */
export function Dialog({
  title,
  text,
  wide,
  onClose,
  children,
}: {
  title: string;
  text?: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : undefined}
      aria-labelledby={id}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      // Press, not click: dragging a text selection out of the box must not close it.
      onPointerDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <Glass className="box">
        <h2 id={id}>{title}</h2>
        {text ? <p>{text}</p> : null}
        {children}
      </Glass>
    </dialog>
  );
}

export function Confirm({
  title,
  text,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useLang();
  return (
    <Dialog title={title} text={text} onClose={onClose}>
      <footer>
        <button className="btn" onClick={onClose}>
          {t.common.cancel}
        </button>
        <button
          className="btn danger"
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          {action}
        </button>
      </footer>
    </Dialog>
  );
}
