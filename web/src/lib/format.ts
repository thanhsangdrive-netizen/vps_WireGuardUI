// Formatting helpers: bytes, rates, times, durations, CSV.

import { t, locale } from '@/i18n';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function fmtBytes(n: number | null | undefined, { digits }: { digits?: number } = {}): string {
  let v = Number(n) || 0;
  if (v < 1024) return `${Math.round(v)} B`;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++; }
  const d = digits ?? (v >= 100 ? 0 : v >= 10 ? 1 : 2);
  return `${v.toFixed(d)} ${UNITS[i]}`;
}

/** Split into value + unit for stat tiles: [ '46.5', 'GB' ]. */
export function bytesParts(n: number): [string, string] {
  const s = fmtBytes(n);
  const i = s.lastIndexOf(' ');
  return [s.slice(0, i), s.slice(i + 1)];
}

export const fmtRate = (bps: number) => `${fmtBytes(bps, { digits: bps >= 1024 * 100 ? 0 : 1 })}/s`;

/** Compact axis label for bytes (clean steps). */
export function fmtAxisBytes(n: number): string {
  if (!n) return '0';
  return fmtBytes(n).replace(/\.0+ /, ' ').replace(/(\.\d*?)0+ /, '$1 ');
}

export const fmtNum = (n: number | null | undefined) => new Intl.NumberFormat(locale).format(n || 0);

export const fmtPct = (part: number, total: number) => {
  if (!total) return '0%';
  const p = (part / total) * 100;
  return `${p.toFixed(p < 10 ? 1 : 0)}%`;
};

export function timeAgo(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return t('never');
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 10) return t('just now');
  if (s < 60) return t('{n}s ago', { n: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('{n} min ago', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{n} h ago', { n: h });
  const d = Math.round(h / 24);
  if (d < 30) return t('{n} d ago', { n: d });
  return fmtDate(ts);
}

export function timeUntil(ts: number, now = Date.now()): string {
  const s = Math.round((ts - now) / 1000);
  if (s <= 0) return t('expired');
  const m = Math.floor(s / 60);
  if (m < 60) return t('in {n} min', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('in {n} h', { n: h });
  return t('in {n} days', { n: Math.floor(h / 24) });
}

export function fmtDuration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return t('< 1 min');
  if (m < 60) return t('{n} min', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('{h}h {m}m', { h, m: String(m % 60).padStart(2, '0') });
  const d = Math.floor(h / 24);
  return t('{d}d {h}h', { d, h: h % 24 });
}

export const fmtDate = (ts: number) => new Date(ts).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
export const fmtDateTime = (ts: number) => new Date(ts).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

export function initials(name: string): string {
  const parts = String(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] || '')).toUpperCase();
}

/** Minutes behind UTC, as the API's tz= parameter expects. */
export const tz = () => new Date().getTimezoneOffset();

/** Download rows (array of arrays) as a CSV file (UTF-8 with BOM, so Excel reads accents). */
export function downloadCsv(filename: string, rows: unknown[][]) {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = rows.map((r) => r.map(cell).join(',')).join('\r\n');
  downloadBlob(filename, new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }));
}

/** Save a Blob as a file. */
export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Time range presets shared by charts. */
export const RANGES = [
  { key: '1h', label: '1H' },
  { key: '24h', label: '24H' },
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
] as const;
export type RangeKey = (typeof RANGES)[number]['key'];

export const rangeLabel = (r: string) => ({
  '1h': t('last hour'),
  '24h': t('last 24 hours'),
  '7d': t('last 7 days'),
  '30d': t('last 30 days'),
  '90d': t('last 90 days'),
} as Record<string, string>)[r] || r;

export interface RangeFormat {
  tickLabel: (ts: number) => string;
  titleLabel: (ts: number) => string;
  isTick: ((ts: number, i: number, n: number) => boolean) | null;
}

/** Axis and tooltip formatting per range. */
export function rangeFormat(range: string): RangeFormat {
  const time = (ts: number) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (ts: number) => new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const weekday = (ts: number) => `${new Date(ts).toLocaleDateString(locale, { weekday: 'short' })} ${new Date(ts).getDate()}`;
  switch (range) {
    case '1h':
      return { tickLabel: time, titleLabel: time, isTick: (ts) => new Date(ts).getMinutes() % 10 === 0 };
    case '24h':
      return {
        tickLabel: time,
        titleLabel: (ts) => `${time(ts)} - ${time(ts + 15 * 60000)}`,
        isTick: (ts) => { const d = new Date(ts); return d.getMinutes() === 0 && d.getHours() % 4 === 0; },
      };
    case '7d':
      return { tickLabel: weekday, titleLabel: (ts) => `${weekday(ts)}, ${time(ts)}`, isTick: (ts) => new Date(ts).getHours() === 0 };
    default:
      return {
        tickLabel: day,
        titleLabel: (ts) => new Date(ts).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' }),
        isTick: null,
      };
  }
}

/** Percent change vs a previous period, e.g. "▲ 12%". Up is neutral for traffic. */
export function deltaLabel(cur: number, prev: number): string {
  if (!prev) return '';
  const pct = ((cur - prev) / prev) * 100;
  if (!Number.isFinite(pct)) return '';
  return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(pct > -10 && pct < 10 ? 1 : 0)}%`;
}
