import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Globe, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

/** Digits scramble into place when the text changes, like the design reference. */
export function Morph({ text }: { text: string }) {
  const [shown, setShown] = useState(text);
  const current = useRef(text);
  useEffect(() => {
    const from = current.current;
    if (from === text) return;
    current.current = text;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(text);
      return;
    }
    const t0 = performance.now();
    const n = Math.max(from.length, text.length);
    const id = setInterval(() => {
      const p = (performance.now() - t0) / 1100;
      if (p >= 1) {
        setShown(text);
        clearInterval(id);
        return;
      }
      let out = '';
      for (let i = 0; i < n; i++) {
        const ch = text[i] ?? '';
        out += p >= (0.45 * i) / n + 0.55 || ch === '.' || ch === '' ? ch : '0123456789#'[Math.floor(Math.random() * 11)];
      }
      setShown(out);
    }, 45);
    return () => clearInterval(id);
  }, [text]);
  return <>{shown}</>;
}

/** A real SVG country flag from flag-icons, or a globe when the country is unknown. */
export function Flag({ code, className = 'fl' }: { code?: string | null; className?: string }) {
  const c = code?.toLowerCase();
  if (c && /^[a-z]{2}$/.test(c)) return <span className={`fi fi-${c} ${className}`} aria-hidden />;
  return <Globe className={className} style={{ width: '1em', height: '1em' }} strokeWidth={1.5} aria-hidden />;
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`sw${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function Segmented<V extends string>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: V;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
  disabled?: boolean;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className={`seg${disabled ? ' disabled' : ''}`} role="tablist">
      <span
        className="seg-thumb"
        style={{ width: `calc((100% - 8px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          disabled={disabled}
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  // Keep the sheet mounted briefly after closing so it can slide out.
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) setMounted(true);
    else {
      const id = setTimeout(() => setMounted(false), 260);
      return () => clearTimeout(id);
    }
  }, [open]);
  if (!mounted) return null;
  return (
    <div className={`sheet-root${open ? ' open' : ''}`}>
      <div className="sheet-backdrop" onClick={onClose} />
      <section className="sheet" role="dialog" aria-label={title}>
        <div className="sheet-grab" />
        <header className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={20} />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  );
}

export function Toast({ message }: { message: string | null }) {
  return <div className={`toast${message ? ' show' : ''}`}>{message}</div>;
}
