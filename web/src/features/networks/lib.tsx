// Helpers shared by the networks list, the network page and the map.

import { ArrowDown, ArrowUp } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { fmtRate } from '@/lib/format';
import { invalidate, useApiQuery } from '@/lib/query';
import type { Client, Status } from '@/lib/types';
import { StatusDot } from '@/components/common';

export const splitList = (v?: string | null) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

/** Clients send everything through the VPN. */
export const isFullTunnel = (allowedIps?: string | null) => {
  const a = splitList(allowedIps);
  return a.includes('0.0.0.0/0') || a.includes('::/0');
};

/** "Full tunnel" when clients send everything through the VPN, otherwise "Split tunnel". */
export const tunnelMode = (allowedIps?: string | null) => (isFullTunnel(allowedIps) ? t('Full tunnel') : t('Split tunnel'));

/** An address without its prefix length: 10.8.0.2/32 -> 10.8.0.2. */
export const bareIp = (a?: string | null) => String(a || '').split('/')[0];

/** Per-network numbers from the client list. */
export function networkStats(id: number, clients: Client[] = []) {
  const mine = clients.filter((c) => c.interfaceId === id);
  return {
    total: mine.length,
    online: mine.filter((c) => c.online).length,
    enabled: mine.filter((c) => c.enabled).length,
    down: mine.reduce((a, c) => a + (c.totalDown || 0), 0),
    up: mine.reduce((a, c) => a + (c.totalUp || 0), 0),
    downRate: mine.reduce((a, c) => a + (c.downRate || 0), 0),
    upRate: mine.reduce((a, c) => a + (c.upRate || 0), 0),
  };
}

/** Live state of one interface from /api/status. */
export const ifaceStatus = (status: Status | undefined, id: number): { up: boolean; lastError?: string | null; lastAppliedAt?: number | null; online?: number; clients?: number } =>
  (status?.interfaces || []).find((i) => i.id === id) || { up: false };

/** Every network (interface) with its settings. */
export const useInterfaces = () => useApiQuery<any[]>('/api/interfaces');

/** Reload what changes when a network changes. */
export function networksChanged() {
  invalidate('/api/interfaces');
  invalidate('/api/status');
  invalidate('/api/clients');
}

/** Download / upload speed pair, with arrows in the chart colours. */
export function Rates({ down, up, className }: { down: number; up: number; className?: string }) {
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums', className)}>
      <span className="inline-flex items-center gap-0.5" title={t('Download')}>
        <ArrowDown className="size-3.5 text-chart-down" aria-hidden />
        <span className="sr-only">{t('Download')}</span>
        {fmtRate(down)}
      </span>
      <span className="inline-flex items-center gap-0.5" title={t('Upload')}>
        <ArrowUp className="size-3.5 text-chart-up" aria-hidden />
        <span className="sr-only">{t('Upload')}</span>
        {fmtRate(up)}
      </span>
    </span>
  );
}

/** "Running" / "Down" badge for an interface. */
export function RunningBadge({ up, className }: { up: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        up ? 'border-border bg-background text-foreground' : 'border-danger-border bg-danger-soft text-danger',
        className,
      )}
    >
      <StatusDot online={up} tone={up ? undefined : 'danger'} />
      {up ? t('Running') : t('Down')}
    </span>
  );
}

/** Small tag (tunnel mode, DNS, isolation). */
export function Tag({ children, className, title }: { children: React.ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex max-w-full items-center gap-1 truncate rounded-md border bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground/80', className)}>
      {children}
    </span>
  );
}

/** "Networks | Map" switch shown on both pages. */
export function NetworkTabs({ active, count }: { active: 'list' | 'map'; count?: number }) {
  const item = (key: 'list' | 'map', href: string, label: string, extra?: React.ReactNode) => (
    <a
      href={href}
      aria-current={active === key ? 'page' : undefined}
      className={cn(
        'inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        active === key ? 'bg-background text-foreground shadow-sm dark:bg-input/40' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
      {extra}
    </a>
  );
  return (
    <nav aria-label={t('Networks sections')} className="inline-flex w-fit items-center gap-0.5 rounded-lg bg-muted p-[3px]">
      {item('list', '#/networks', t('Networks'), count !== undefined ? (
        <span className="rounded-full bg-muted-foreground/15 px-1.5 text-[11px] font-semibold tabular-nums text-foreground/70">{count}</span>
      ) : null)}
      {item('map', '#/networks/map', t('Map'))}
    </nav>
  );
}
