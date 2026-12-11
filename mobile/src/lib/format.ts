import type { T } from './i18n';

export function timeAgo(input: number | string | null | undefined, t: T): string {
  if (input == null) return t('common.never');
  const ts = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(ts)) return t('common.never');
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 5) return t('ago.now');
  if (s < 60) return t('ago.s', { n: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('ago.m', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('ago.h', { n: h });
  return t('ago.d', { n: Math.round(h / 24) });
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function intervalLabel(seconds: number, t: T): string {
  if (seconds < 60) return t('unit.s', { n: seconds });
  if (seconds < 3600) return t('unit.m', { n: Math.round(seconds / 60) });
  return t('unit.h', { n: Math.round(seconds / 3600) });
}

export function speed(bytesPerSecond: number): string {
  const v = Math.max(0, bytesPerSecond);
  if (v < 1024) return `${Math.round(v)} B/s`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10_240 ? 1 : 0)} KB/s`;
  return `${(v / 1024 / 1024).toFixed(1)} MB/s`;
}

/** A proxy URL without its credentials, safe to put on screen. */
export function proxyLabel(url?: string | null, t?: T): string {
  if (!url) return '';
  if (url === 'tor') return t ? t('act.route.tor') : 'Tor';
  return url.replace(/^([a-z0-9]+:\/\/)[^@/]*@/i, '$1');
}

export function hostOf(url: string): string {
  return proxyLabel(url).replace(/^[a-z0-9]+:\/\//i, '');
}

export function schemeOf(url: string): string {
  const m = url.match(/^([a-z0-9]+):\/\//i);
  return m ? m[1].toUpperCase().replace('SOCKS5H', 'SOCKS5') : '';
}
