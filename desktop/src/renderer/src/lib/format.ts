import type { Dict, Lang } from '@/lib/i18n';

export function formatTime(
  input: number | string | null | undefined,
  lang: Lang = 'en'
): string {
  if (input == null) return '—';
  const date = typeof input === 'number' ? new Date(input) : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

type Relative = Pick<
  Dict['common'],
  'never' | 'justNow' | 'secondsAgo' | 'minutesAgo' | 'hoursAgo' | 'daysAgo'
>;

const ENGLISH_RELATIVE: Relative = {
  never: 'never',
  justNow: 'just now',
  secondsAgo: n => `${n}s ago`,
  minutesAgo: n => `${n}m ago`,
  hoursAgo: n => `${n}h ago`,
  daysAgo: n => `${n}d ago`,
};

export function timeAgo(
  input: number | string | null | undefined,
  t: Relative = ENGLISH_RELATIVE
): string {
  if (input == null) return t.never;
  const ts = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(ts)) return t.never;

  const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (seconds < 5) return t.justNow;
  if (seconds < 60) return t.secondsAgo(seconds);

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t.minutesAgo(minutes);

  const hours = Math.round(minutes / 60);
  if (hours < 24) return t.hoursAgo(hours);

  return t.daysAgo(Math.round(hours / 24));
}

export function nextRotationIn(
  lastRotation: number | null,
  intervalSeconds: number
): number | null {
  if (!lastRotation) return null;
  return Math.max(0, Math.round((lastRotation + intervalSeconds * 1000 - Date.now()) / 1000));
}

export function countryLabel(country?: string | null, code?: string | null): string {
  if (country && code) return `${country} · ${code}`;
  return country || code || 'Unknown';
}

export function routeLabel(proxy?: string | null): string {
  if (!proxy) return '';
  try {
    const url = new URL(proxy);
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
      return `Tor · ${url.hostname}:${url.port}`;
    }
    return `${url.protocol.replace(':', '')} · ${url.hostname}${url.port ? `:${url.port}` : ''}`;
  } catch {
    return proxy;
  }
}

export function cleanOutput(text?: string | null): string {
  if (!text) return '';
  return text.replace(/\x1b\[[0-9;]*m/g, '').trim();
}
