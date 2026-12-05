import type { SpeedRating } from '../../shared/types';

export function fmtDuration(ms?: number): string {
  if (ms === undefined) return '–';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms >= 60_000) return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function fmtBytes(n: number): string {
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(1)} MB`;
  return `${Math.max(0, Math.round(n / 1024))} KB`;
}

export function shortUrl(url: string): { path: string; host: string } {
  try {
    const u = new URL(url);
    return { path: `${u.pathname}${u.search}${u.hash}` || '/', host: u.host };
  } catch {
    return { path: url, host: '' };
  }
}

export const RATING_LABEL: Record<SpeedRating, string> = {
  fast: 'Fast',
  ok: 'Acceptable',
  slow: 'Slow',
  'very-slow': 'Very slow',
  critical: 'Unusable (over 1 min)',
};

export function fmtAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
