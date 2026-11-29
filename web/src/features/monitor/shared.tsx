// Monitoring page: constants, URL state, list queries and small building blocks shared by the tabs.

import { useState, type ReactNode } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronsUpDown, EyeOff, RefreshCw, User, Users } from 'lucide-react';
import { t } from '@/i18n';
import { get } from '@/lib/api';
import { fmtNum } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Client, Group } from '@/lib/types';
import { EmptyState, GroupDot } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const PAGE = 100;

export const RANGE_KEYS = ['1h', '24h', '7d', '30d', 'custom'] as const;
export const RANGE_MS: Record<string, number> = { '1h': HOUR, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };

export const TAB_KEYS = ['sites', 'traffic', 'connections', 'timeline', 'log', 'block'] as const;
export type TabKey = (typeof TAB_KEYS)[number];

export const EVENT_TYPES = [
  { key: '', label: t('All events') },
  { key: 'client', label: t('Clients') },
  { key: 'auth', label: t('Sign-ins & password') },
  { key: 'settings', label: t('Settings') },
  { key: 'server', label: t('Server, interfaces & updates') },
  { key: 'group', label: t('Groups') },
  { key: 'backup', label: t('Backup & import') },
  { key: 'monitor', label: t('Monitoring') },
  { key: 'block', label: t('Blocking') },
];

export const RETENTION = [7, 14, 30, 90, 180, 365];

// Well-known ports, so "443" reads as "HTTPS"
const SERVICES: Record<number, string> = {
  20: 'FTP', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 123: 'NTP', 143: 'IMAP',
  443: 'HTTPS', 445: 'SMB', 465: 'SMTPS', 587: 'SMTP', 853: 'DNS over TLS', 993: 'IMAPS', 995: 'POP3S', 1194: 'OpenVPN',
  1433: 'SQL Server', 3306: 'MySQL', 3389: 'Remote Desktop', 3478: 'STUN', 5060: 'SIP', 5222: 'XMPP', 5228: 'Google Play',
  5432: 'PostgreSQL', 5900: 'VNC', 6379: 'Redis', 8080: 'HTTP', 8443: 'HTTPS', 19302: 'Google Meet', 51820: 'WireGuard',
};
export const service = (proto: string | null, port: number | null) =>
  (proto === 'udp' && port === 443 ? 'QUIC' : (port && SERVICES[port]) || '');

/** "198.51.100.7:51820" or "[2001:db8::1]:51820" -> the address alone. */
export const ipOnly = (endpoint: unknown) =>
  String(endpoint || '').replace(/^\[([^\]]+)\]:\d+$/, '$1').replace(/^([^:]+):\d+$/, '$1');

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(ts: number) {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

// ---------------------------------------------------------------- preferences

export interface Prefs { range: string; sitesBy: 'base' | 'domain'; trafficBy: 'destination' | 'domain' | 'port' }
const PREFS_KEY = 'wgui-monitor';

export function loadPrefs(): Prefs {
  let saved: Partial<Prefs> = {};
  try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch { /* private mode */ }
  return {
    range: RANGE_MS[saved.range as string] ? (saved.range as string) : '24h',
    sitesBy: saved.sitesBy === 'domain' ? 'domain' : 'base',
    trafficBy: saved.trafficBy === 'domain' || saved.trafficBy === 'port' ? saved.trafficBy : 'destination',
  };
}
export function savePrefs(p: Prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* private mode */ }
}

// ---------------------------------------------------------------- filters

/** Everything the lists are filtered by. `who` is '', 'c:<id>' or 'g:<id>'. */
export interface Filters {
  range: string;
  from: number;
  to: number;
  who: string;
  q: string;
}

/** The time window: fixed for a custom range, else ending now (computed when a request starts). */
export function windowOf(f: Filters) {
  if (f.range === 'custom') return { from: f.from, to: f.to };
  const to = Date.now();
  return { from: to - (RANGE_MS[f.range] || DAY), to };
}

/** Query string for the monitoring API: window, client or group, search, plus extras. */
export function apiParams(f: Filters, extra: Record<string, string | number | undefined | null> = {}) {
  const p = new URLSearchParams();
  const w = windowOf(f);
  p.set('from', String(w.from));
  p.set('to', String(w.to));
  if (f.who.startsWith('c:')) p.set('client', f.who.slice(2));
  if (f.who.startsWith('g:')) p.set('group', f.who.slice(2));
  if (f.q && !('q' in extra)) p.set('q', f.q);
  for (const [k, v] of Object.entries(extra)) if (v !== '' && v !== undefined && v !== null) p.set(k, String(v));
  return p;
}

/** Cache key part for the filters (custom ranges by their bounds, presets by name). */
export const filterKey = (f: Filters) => ({ range: f.range, from: f.range === 'custom' ? f.from : 0, to: f.range === 'custom' ? f.to : 0, who: f.who, q: f.q });

export interface Paged<T = any> { total: number; rows: T[]; [k: string]: any }

/**
 * A list that loads PAGE rows at a time ("Load more"). The query key starts with the API path,
 * so invalidate('/api/monitor') reloads it. `shape` is stored with the data, so rows fetched for
 * one grouping are never drawn with the columns of another while the next one loads.
 */
export function usePagedList<T = any>(path: string, f: Filters, extra: Record<string, string | number | undefined | null>, shape = '') {
  const q = useInfiniteQuery({
    queryKey: [path, filterKey(f), extra],
    queryFn: async ({ pageParam }) => {
      const r = await get<Paged<T>>(`${path}?${apiParams(f, { ...extra, limit: PAGE, offset: pageParam })}`);
      return { ...r, shape } as Paged<T> & { shape: string };
    },
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const n = pages.reduce((a, p) => a + p.rows.length, 0);
      return n < last.total && last.rows.length ? n : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const pages = q.data?.pages || [];
  const rows = pages.flatMap((p) => p.rows);
  const first = pages[0];
  return { ...q, rows, total: first?.total ?? 0, first, shape: first?.shape ?? shape };
}

// ---------------------------------------------------------------- small pieces

export function CountBadge({ n, className }: { n: number; className?: string }) {
  return <span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground tabular-nums', className)}>{fmtNum(n)}</span>;
}

/** Card header of a list: title with a count, controls on the right. */
export function ListHeader({ title, count, children, className }: { title: ReactNode; count?: number; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2.5 border-b px-4 py-3 sm:px-5', className)}>
      <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold tracking-tight">
        {title}
        {count !== undefined && <CountBadge n={count} />}
      </h2>
      {children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** "Load more" with "100 of 1,306". */
export function LoadMore({ shown, total, onMore, loading }: { shown: number; total: number; onMore: () => void; loading?: boolean }) {
  if (shown >= total) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t px-4 py-3 sm:px-5">
      <span className="text-xs text-muted-foreground tabular-nums">{t('{shown} of {total}', { shown: fmtNum(shown), total: fmtNum(total) })}</span>
      <Button variant="outline" size="sm" onClick={onMore} loading={loading}>{t('Load more')}</Button>
    </div>
  );
}

/** Skeleton rows while a list loads. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="grid gap-3 p-4 sm:p-5" aria-busy="true" aria-label={t('Loading…')}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          <Skeleton className="h-4 flex-1" style={{ maxWidth: `${70 - (i % 3) * 12}%` }} />
          <Skeleton className="h-4 w-16" />
          <Skeleton className="hidden h-4 w-24 md:block" />
        </div>
      ))}
    </div>
  );
}

export function ListError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <EmptyState
      icon={AlertTriangle}
      title={t('Could not load this list')}
      description={error instanceof Error ? error.message : String(error ?? '')}
      actions={<Button variant="outline" onClick={onRetry}><RefreshCw />{t('Try again')}</Button>}
    />
  );
}

/** Thin horizontal bar in front of a number (share of the largest row). */
export function InlineBar({ value, max, className }: { value: number; max: number; className?: string }) {
  return (
    <span className="hidden h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted sm:inline-flex" aria-hidden>
      <span className={cn('h-full rounded-full bg-brand/70', className)} style={{ width: `${Math.max(3, Math.round((value / (max || 1)) * 100))}%` }} />
    </span>
  );
}

/** Download | upload split bar. */
export function SplitBar({ down, up, max }: { down: number; up: number; max: number }) {
  const sum = down + up;
  return (
    <span className="hidden h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted sm:inline-flex" aria-hidden>
      <span className="flex h-full gap-px" style={{ width: `${Math.max(3, Math.round((sum / (max || 1)) * 100))}%` }}>
        {down > 0 && <span className="h-full bg-chart-down" style={{ flex: down }} />}
        {up > 0 && <span className="h-full bg-chart-up" style={{ flex: up }} />}
      </span>
    </span>
  );
}

/** Link to a client, or its name greyed out when it was deleted. */
export function WhoCell({ id, name, deleted, fallback }: { id: number; name?: string | null; deleted?: boolean; fallback?: string }) {
  if (deleted) return <span className="text-muted-foreground">{name || t('Deleted client')} ({t('deleted')})</span>;
  return <a href={`#/clients/${id}`} className="font-medium hover:underline underline-offset-4">{name || fallback || `#${id}`}</a>;
}

/** Two- or three-way segmented control for a card header. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label}>
      {options.map(([k, l]) => (
        <ToggleGroupItem key={k} value={k} className="px-2.5 text-xs font-medium data-[state=on]:bg-foreground data-[state=on]:text-background">
          {l}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

// ---------------------------------------------------------------- client / group picker

/**
 * Searchable picker for "all", a group or a client. Values: '' or 'all' (see allValue),
 * 'g:<id>', 'c:<id>'.
 */
export function WhoPicker({
  value, onChange, clients, groups, allLabel = t('All clients'), allValue = '', withGroups = true, withAll = true,
  placeholder, label, id, className, invalid,
}: {
  value: string;
  onChange: (v: string) => void;
  clients: Client[];
  groups: Group[];
  allLabel?: string;
  allValue?: string;
  withGroups?: boolean;
  withAll?: boolean;
  placeholder?: string;
  label: string;
  id?: string;
  className?: string;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const group = value.startsWith('g:') ? groups.find((g) => g.id === Number(value.slice(2))) : null;
  const client = value.startsWith('c:') ? clients.find((c) => c.id === Number(value.slice(2))) : null;
  const pick = (v: string) => { setOpen(false); if (v !== value) onChange(v); };
  const current = group
    ? <><GroupDot color={group.color} /><span className="truncate">{group.name}</span></>
    : client || value.startsWith('c:') || value.startsWith('g:')
      ? <><User className="text-muted-foreground" /><span className="truncate">{client ? client.name : `#${value.slice(2)}`}</span></>
      : withAll && value === allValue
        ? <><Users className="text-muted-foreground" /><span className="truncate">{allLabel}</span></>
        : <span className="truncate text-muted-foreground">{placeholder || allLabel}</span>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          aria-invalid={invalid || undefined}
          className={cn('justify-between gap-2 px-3 font-normal', className)}
        >
          <span className="flex min-w-0 items-center gap-2">{current}</span>
          <ChevronsUpDown className="text-muted-foreground opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder={t('Search clients and groups…')} />
          <CommandList>
            <CommandEmpty>{t('No results')}</CommandEmpty>
            {withAll && (
              <CommandGroup>
                <CommandItem value={`all ${allLabel}`} onSelect={() => pick(allValue)}>
                  <Users />
                  <span className="truncate">{allLabel}</span>
                  {value === allValue && <Check className="ml-auto" />}
                </CommandItem>
              </CommandGroup>
            )}
            {withGroups && groups.length > 0 && (
              <CommandGroup heading={t('Groups')}>
                {groups.map((g) => (
                  <CommandItem key={g.id} value={`g:${g.id} ${g.name}`} onSelect={() => pick(`g:${g.id}`)}>
                    <GroupDot color={g.color} className="mx-1" />
                    <span className="truncate">{g.name}</span>
                    {value === `g:${g.id}` && <Check className="ml-auto" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading={t('Clients')}>
              {clients.map((c) => (
                <CommandItem key={c.id} value={`c:${c.id} ${c.name}`} onSelect={() => pick(`c:${c.id}`)}>
                  <User />
                  <span className="truncate">{c.name}</span>
                  {c.monitor === false && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title={t('Left out of monitoring: its sites and traffic are not logged')}>
                      <EyeOff className="size-3" />{t('not monitored')}
                    </span>
                  )}
                  {value === `c:${c.id}` && <Check className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
