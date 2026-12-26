import { useId, type ReactNode } from 'react';

/** A setting: what it is on the left, the control on the right. */
export function Row({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="row">
      <div>
        <strong>{title}</strong>
        {text ? <small>{text}</small> : null}
      </div>
      {children}
    </div>
  );
}

export function SwitchRow({
  title,
  text,
  on,
  disabled,
  onToggle,
}: {
  title: string;
  text?: string;
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  return (
    <div className="row">
      <div>
        <strong id={id}>{title}</strong>
        {text ? <small id={`${id}t`}>{text}</small> : null}
      </div>
      <button
        className="switch"
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        aria-describedby={text ? `${id}t` : undefined}
        disabled={disabled}
        onClick={onToggle}
      />
    </div>
  );
}

/** A small set of choices where the current one stays visible. */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onPick: (value: T) => void;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button key={option} aria-pressed={option === value} onClick={() => onPick(option)}>
          {text}
        </button>
      ))}
    </div>
  );
}
