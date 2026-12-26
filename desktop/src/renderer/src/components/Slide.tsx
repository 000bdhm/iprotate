import { useRef } from 'react';
import { Power } from 'lucide-react';

const KNOB = 52;
const INSET = 4;

/** The main switch. It takes a real slide, so a stray click never exposes the address. */
export function Slide({
  on,
  busy,
  text,
  label,
  onToggle,
}: {
  on: boolean;
  busy: boolean;
  text: string;
  label: string;
  onToggle: () => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const from = useRef<number | null>(null);

  function room() {
    return track.current!.clientWidth - KNOB - INSET * 2;
  }

  function move(event: React.PointerEvent) {
    if (from.current === null) return;
    const left = (on ? room() : 0) + event.clientX - from.current;
    knob.current!.style.left = `${INSET + Math.min(room(), Math.max(0, left))}px`;
  }

  function release(event: React.PointerEvent) {
    if (from.current === null) return;
    const delta = (event.clientX - from.current) * (on ? -1 : 1);
    from.current = null;
    track.current!.classList.remove('held');
    knob.current!.style.left = '';

    if (delta > room() * 0.45) {
      if (!busy) onToggle();
    } else if (Math.abs(delta) < 4) {
      // A plain click: show which way it goes.
      const hint = `${on ? -26 : 26}px`;
      knob.current!.animate([{ translate: 0 }, { translate: hint }, { translate: 0 }], {
        duration: 420,
        easing: 'ease-out',
      });
    }
  }

  return (
    <div
      ref={track}
      className="slide"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-disabled={busy}
      tabIndex={0}
      onPointerDown={event => {
        from.current = event.clientX;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.classList.add('held');
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={() => {
        from.current = null;
        track.current!.classList.remove('held');
        knob.current!.style.left = '';
      }}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (!busy) onToggle();
      }}
    >
      <span className="slide-text">{text}</span>
      <span ref={knob} className="knob">
        <Power />
      </span>
    </div>
  );
}
