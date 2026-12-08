import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useLang } from '@/components/lang-provider';
import type { Lang } from '@/lib/i18n';

// Emoji flags do not render on Windows, so both flags are inline SVG.
function UKFlag() {
  const uid = useId().replace(/:/g, '');
  const outline = `uk-outline-${uid}`;
  const cross = `uk-cross-${uid}`;
  return (
    <svg viewBox="0 0 60 40" className="flag" aria-hidden="true">
      <clipPath id={outline}>
        <path d="M0,0 v40 h60 v-40 z" />
      </clipPath>
      <clipPath id={cross}>
        <path d="M30,20 h30 v20 z v20 h-30 z h-30 v-20 z v-20 h30 z" />
      </clipPath>
      <g clipPath={`url(#${outline})`}>
        <path d="M0,0 v40 h60 v-40 z" fill="#012169" />
        <path d="M0,0 L60,40 M60,0 L0,40" stroke="#fff" strokeWidth="8" />
        <path d="M0,0 L60,40 M60,0 L0,40" clipPath={`url(#${cross})`} stroke="#C8102E" strokeWidth="5" />
        <path d="M30,0 v40 M0,20 h60" stroke="#fff" strokeWidth="12" />
        <path d="M30,0 v40 M0,20 h60" stroke="#C8102E" strokeWidth="7" />
      </g>
    </svg>
  );
}

function TRFlag() {
  return (
    <svg viewBox="0 0 30 20" className="flag" aria-hidden="true">
      <rect width="30" height="20" fill="#E30A17" />
      <circle cx="11.5" cy="10" r="4.4" fill="#fff" />
      <circle cx="12.6" cy="10" r="3.5" fill="#E30A17" />
      <path
        d="M12 2l2.9 6.9 7.5.6-5.7 4.9 1.7 7.3L12 17.8 5.6 21.7l1.7-7.3L1.6 9.5l7.5-.6z"
        fill="#fff"
        transform="translate(16.7 6.5) scale(0.29)"
      />
    </svg>
  );
}

const OPTIONS: { lang: Lang; code: string; label: string; Flag: () => ReactNode }[] = [
  { lang: 'en', code: 'EN', label: 'English', Flag: UKFlag },
  { lang: 'tr', code: 'TR', label: 'Türkçe', Flag: TRFlag },
];

export function LanguageSwitch() {
  const { lang, setLang } = useLang();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = OPTIONS.find(option => option.lang === lang) ?? OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="lang-dd" ref={ref}>
      <button
        type="button"
        className="lang-trigger"
        onClick={() => setOpen(value => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Language: ${current.label}`}
      >
        <current.Flag />
        <span>{current.code}</span>
        <ChevronDown className={open ? 'flip' : undefined} />
      </button>

      {open ? (
        <ul className="lang-menu" role="listbox" aria-label="Language">
          {OPTIONS.map(({ lang: code, code: short, label, Flag }) => {
            const active = lang === code;
            return (
              <li key={code} role="option" aria-selected={active}>
                <button
                  type="button"
                  className={active ? 'on' : undefined}
                  onClick={() => {
                    setLang(code);
                    setOpen(false);
                  }}
                >
                  <Flag />
                  <b>{short}</b>
                  <span>{label}</span>
                  {active ? <Check /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
