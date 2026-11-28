import type { Lang } from './i18n';

const loc = (lang: Lang) => (lang === 'ar' ? 'ar-OM-u-nu-latn' : 'en-GB');
const cache = new Map<string, Intl.DateTimeFormat>();

function dtf(lang: Lang, tz: string, opts: Intl.DateTimeFormatOptions) {
  const key = lang + tz + JSON.stringify(opts);
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(loc(lang), { timeZone: tz, hourCycle: 'h23', ...opts }));
  return cache.get(key)!;
}

export const fmtTime = (ts: number | null | undefined, tz: string, lang: Lang, withSeconds = false) =>
  ts == null ? '—' : dtf(lang, tz, { hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}) }).format(ts * 1000);

export const fmtDate = (ts: number | null | undefined, tz: string, lang: Lang) =>
  ts == null ? '—' : dtf(lang, tz, { day: '2-digit', month: 'short' }).format(ts * 1000);

export const fmtDateTime = (ts: number | null | undefined, tz: string, lang: Lang) =>
  ts == null ? '—' : dtf(lang, tz, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ts * 1000);

export const fmtFull = (ts: number | null | undefined, tz: string, lang: Lang) =>
  ts == null ? '—' : dtf(lang, tz, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(ts * 1000);

export const fmtUtc = (ts: number) => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19);

export function tzOffsetLabel(tz: string) {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' })
      .formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value;
    return (part || 'UTC').replace('GMT', 'UTC');
  } catch {
    return tz;
  }
}

export const tzCity = (tz: string) => tz.split('/').pop()?.replace(/_/g, ' ') || tz;

export function fmtNum(v: number | null | undefined, digits = 1) {
  if (v == null || Number.isNaN(v)) return '—';
  return Number(v).toFixed(digits);
}

export function fmtDuration(sec: number | null | undefined, t: (k: any) => string) {
  if (sec == null) return '—';
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec}${t('sec')}`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} ${t('min')}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}${t('h')} ${m % 60 ? `${m % 60}${t('min')}` : ''}`.trim();
  return `${Math.floor(h / 24)}${t('d')} ${h % 24}${t('h')}`;
}

export function fmtAgo(ts: number | null | undefined, nowSec: number, t: (k: any) => string, lang: Lang) {
  if (ts == null) return '—';
  const s = nowSec - ts;
  if (s < 45) return t('just_now');
  const d = fmtDuration(s, t);
  return lang === 'ar' ? `منذ ${d}` : `${d} ${t('ago')}`;
}
