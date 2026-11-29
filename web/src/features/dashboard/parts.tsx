// Small building blocks shared by the dashboard and analytics pages.

import { useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { fmtAxisBytes, fmtBytes } from '@/lib/format';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusDot } from '@/components/common';

/** Card with a title row (title, badge, sub line, actions on the right) and a body. */
export function Panel({
  title, badge, sub, actions, children, className, flush, bodyClassName,
}: {
  title: ReactNode;
  badge?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Body without padding (lists and tables run edge to edge). */
  flush?: boolean;
  bodyClassName?: string;
}) {
  return (
    <Card className={cn('min-w-0 gap-0 py-0 shadow-card', className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight">{title}</h2>
            {badge}
          </div>
          {sub && <p className="mt-0.5 text-sm text-muted-foreground">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{actions}</div>}
      </div>
      <div className={cn('min-w-0 flex-1', flush ? 'border-t' : 'px-5 pb-5', bodyClassName)}>{children}</div>
    </Card>
  );
}

/** Small "Live" pill with a pulsing dot. */
export function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
      <StatusDot online className="size-1.5" />
      {t('Live')}
    </span>
  );
}

/** Text link for a card header ("All clients", "View all"). */
export function HeaderLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="text-sm font-medium text-brand-text underline-offset-4 hover:underline">
      {children}
    </a>
  );
}

/** Colour square for download / upload next to a value. */
export function Swatch({ dir, className }: { dir: 'down' | 'up'; className?: string }) {
  return <span className={cn('inline-block size-2 shrink-0 rounded-[3px]', dir === 'down' ? 'bg-chart-down' : 'bg-chart-up', className)} aria-hidden />;
}

/** "■ 1.2 GB  ■ 340 MB": download and upload values with their colour keys and names for screen readers. */
export function DownUp({ down, up, format = fmtBytes, className }: { down: number; up: number; format?: (v: number) => string; className?: string }) {
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums', className)}>
      <span className="inline-flex items-center gap-1.5" title={t('Download')}>
        <Swatch dir="down" /><span className="sr-only">{t('Download')}</span>{format(down)}
      </span>
      <span className="inline-flex items-center gap-1.5" title={t('Upload')}>
        <Swatch dir="up" /><span className="sr-only">{t('Upload')}</span>{format(up)}
      </span>
    </span>
  );
}

/** Download | upload split of one total, as a thin two-colour bar. */
export function SplitBar({ down, up, className }: { down: number; up: number; className?: string }) {
  return (
    <div className={cn('flex h-1.5 gap-0.5 overflow-hidden rounded-full', !(down + up) && 'bg-muted', className)} aria-hidden>
      {down > 0 && <div className="rounded-full bg-chart-down" style={{ flex: down }} />}
      {up > 0 && <div className="rounded-full bg-chart-up" style={{ flex: up }} />}
    </div>
  );
}

/** Thin progress bar in a neutral, brand or status tone (online share, setup progress, memory). */
export function MiniBar({ value, max, tone = 'brand', className, label }: { value: number; max: number; tone?: 'brand' | 'online' | 'warning' | 'danger' | 'neutral'; className?: string; label?: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const fill = { brand: 'bg-brand', online: 'bg-online', warning: 'bg-warning', danger: 'bg-danger', neutral: 'bg-foreground/60' }[tone];
  return (
    <div
      className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <div className={cn('h-full rounded-full transition-[width] duration-500', fill)} style={{ width: `${pct.toFixed(1)}%` }} />
    </div>
  );
}

/** Change vs the previous period. Up is neutral for traffic (not good or bad), so no colour. */
export function Delta({ cur, prev, className }: { cur: number; prev: number; className?: string }) {
  if (!prev) return null;
  const pct = ((cur - prev) / prev) * 100;
  if (!Number.isFinite(pct)) return null;
  const Icon = pct >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn('inline-flex items-center gap-0.5 rounded-md border bg-muted/60 px-1.5 py-px text-[11px] font-medium text-foreground tabular-nums', className)}>
      <Icon className="size-3" aria-hidden />
      <span className="sr-only">{pct >= 0 ? '+' : '-'}</span>
      {Math.abs(pct).toFixed(pct > -10 && pct < 10 ? 1 : 0)}%
    </span>
  );
}

/** Tooltip box in the same style as the shared charts. */
export function TipBox({ title, rows }: { title: ReactNode; rows: { label: string; value: string; swatch?: 'down' | 'up'; total?: boolean }[] }) {
  return (
    <div className="min-w-44 rounded-lg border bg-popover px-3 py-2.5 text-xs text-popover-foreground shadow-lg">
      <div className="mb-1.5 font-medium">{title}</div>
      <div className="grid gap-1">
        {rows.map((r) => (
          <div key={r.label} className={cn('flex items-center gap-2', r.total && 'mt-1 border-t pt-1.5')}>
            {r.swatch && <Swatch dir={r.swatch} />}
            <span className="text-muted-foreground">{r.label}</span>
            <span className={cn('ml-auto pl-3 tabular-nums', r.total ? 'font-semibold' : 'font-medium')}>{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tooltip that follows the pointer. */
export function useFloatingTip() {
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  const node = tip && (
    <div className="pointer-events-none fixed z-50" style={{ left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - 230)), top: tip.y + 14 }}>
      {tip.content}
    </div>
  );
  return {
    show: (e: React.PointerEvent, content: ReactNode) => { if (e.pointerType !== 'touch') setTip({ x: e.clientX, y: e.clientY, content }); },
    hide: () => setTip(null),
    node,
  };
}

/** Placeholder for a row of four stat cards. */
export function TilesSkeleton() {
  return (
    <div className={TILE_GRID}>
      {[0, 1, 2, 3].map((i) => (
        <Card key={i} className="gap-3 p-5 shadow-card">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-3 w-36" />
          <Skeleton className="mt-2 h-6 w-full" />
        </Card>
      ))}
    </div>
  );
}

/** Placeholder for a card with a title and a chart or list. */
export function PanelSkeleton({ className, height = 240 }: { className?: string; height?: number }) {
  return (
    <Card className={cn('gap-4 p-5 shadow-card', className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="grid gap-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24" /></div>
        <Skeleton className="h-7 w-28" />
      </div>
      <Skeleton className="w-full rounded-lg" style={{ height }} />
    </Card>
  );
}

const DASH_KEYS = { dismissed: 'wgui-onboard-dismissed', range: 'wgui-dash-range' };

export function readStore(key: keyof typeof DASH_KEYS | string, fallback = ''): string {
  try { return localStorage.getItem(DASH_KEYS[key as keyof typeof DASH_KEYS] || key) ?? fallback; } catch { return fallback; }
}

export function writeStore(key: keyof typeof DASH_KEYS | string, value: string) {
  try { localStorage.setItem(DASH_KEYS[key as keyof typeof DASH_KEYS] || key, value); } catch { /* storage blocked */ }
}

/** Display name of a client in traffic lists (the server names deleted ones "Deleted client #7"). */
export const trafficName = (r: { id: number; name: string; deleted?: boolean }) => (r.deleted ? `${t('Deleted client')} #${r.id}` : r.name);

/** Start of today in local time (ms). */
export function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Axis label for bytes that never wraps (the chart breaks labels at spaces). */
export const axisBytes = (v: number) => fmtAxisBytes(v).replace(/ /g, '\u00a0');

/** Sparkline values, or none when everything is zero (the sparkline then draws a neutral baseline). */
export const sparkValues = (values: number[]) => (values.some((v) => v > 0) ? values : []);

/** Grid of four stat cards: 2 x 2 on phones (tighter, label icons hidden), one row on wide screens. */
export const TILE_GRID = [
  'grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4',
  'max-sm:[&_[data-slot=card-content]]:p-4 max-sm:[&_.text-3xl]:text-2xl',
  'max-sm:[&_[data-slot=card-content]>div:first-child]:text-[13px] max-sm:[&_[data-slot=card-content]>div:first-child>svg]:hidden',
].join(' ');
