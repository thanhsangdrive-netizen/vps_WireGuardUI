// Timeline tab: one client at a time. Connections, IP changes, admin changes, and per hour the
// sites it used and where its data went, grouped by day.

import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Activity, Clock, Globe, Plug, Power, Search, type LucideIcon } from 'lucide-react';
import { t, tServer, locale } from '@/i18n';
import { get } from '@/lib/api';
import { fmtBytes, fmtDuration, fmtNum, fmtTime, fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { eventStyle, type EventTone } from '@/components/activity';
import { EmptyState } from '@/components/common';
import { Card } from '@/components/ui/card';
import { apiParams, filterKey, HOUR, ipOnly, ListError, ListHeader, ListSkeleton, WhoPicker } from './shared';
import type { TabProps } from './monitor-page';

const LIMIT = 300;

const TONE_CLASS: Record<EventTone, string> = {
  brand: 'bg-brand-soft text-brand-text',
  danger: 'bg-danger-soft text-danger',
  warning: 'bg-warning-soft text-warning',
  // No green: "good" entries use the neutral foreground
  good: 'bg-foreground/[0.06] text-foreground',
  '': 'bg-muted text-muted-foreground',
};

const KINDS: Record<string, [LucideIcon, EventTone]> = {
  connect: [Plug, 'good'],
  disconnect: [Power, ''],
  roam: [Globe, 'warning'],
  dns: [Search, ''],
  traffic: [Activity, ''],
};

function TopList({ items, more }: { items: string[]; more?: boolean }) {
  if (!items?.length) return null;
  return <span className="break-words font-mono text-[12px] text-muted-foreground">{items.join(', ')}{more ? ', …' : ''}</span>;
}

function ItemText({ i }: { i: any }) {
  switch (i.kind) {
    case 'connect':
      return <>{t('Connected from {ip}', { ip: ipOnly(i.endpoint) || t('an unknown address') })}</>;
    case 'disconnect':
      return <>{t('Disconnected after {time}. {down} received, {up} sent.', { time: fmtDuration(i.duration), down: fmtBytes(i.down), up: fmtBytes(i.up) })}</>;
    case 'roam':
      return <>{t('Public IP changed to {ip}', { ip: ipOnly(i.endpoint) })}</>;
    case 'event':
      return (
        <>
          {tServer(i.message)}
          {i.actor && <span className="text-muted-foreground"> · {i.actor === 'system' ? t('automatic') : i.actor}</span>}
        </>
      );
    case 'dns':
      return (
        <>
          {t('{n} lookups, {sites} sites', { n: fmtNum(i.queries), sites: fmtNum(i.sites) })}:{' '}
          <TopList items={i.top} more={i.sites > (i.top?.length || 0)} />
        </>
      );
    case 'traffic':
      return (
        <>
          {t('{n} connections to {d} addresses. {down} received, {up} sent.', { n: fmtNum(i.conns), d: fmtNum(i.destinations), down: fmtBytes(i.down), up: fmtBytes(i.up) })}
          {i.top?.length > 0 && <> <TopList items={i.top} /></>}
        </>
      );
    default:
      return null;
  }
}

export function TimelineTab({ f, clients, groups, setWho }: TabProps & { setWho: (v: string) => void }) {
  const id = f.who.startsWith('c:') ? f.who.slice(2) : '';
  const q = useQuery({
    queryKey: ['/api/monitor/timeline', filterKey({ ...f, q: '' }), id],
    queryFn: () => get(`/api/monitor/timeline?${apiParams(f, { q: '', limit: LIMIT })}`),
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
  const client = clients.find((c) => c.id === Number(id));
  const name = q.data?.client?.name || client?.name || '';

  if (!id) {
    return (
      <Card className="gap-0 overflow-hidden py-0 shadow-card">
        <ListHeader title={t('Timeline')} />
        <EmptyState
          icon={Clock}
          title={t('Choose a client')}
          description={t('The timeline shows one client at a time: connections, IP changes, changes made by admins, and per hour the sites it used and where its data went.')}
          actions={(
            <WhoPicker
              value=""
              onChange={setWho}
              clients={clients}
              groups={groups}
              withAll={false}
              withGroups={false}
              placeholder={t('Choose a client…')}
              label={t('Client')}
              className="w-72 max-w-full"
            />
          )}
        />
      </Card>
    );
  }

  const items: any[] = q.data?.items || [];
  const days: { key: string; ts: number; items: any[] }[] = [];
  for (const i of items) {
    const key = new Date(i.ts).toDateString();
    if (!days.length || days[days.length - 1].key !== key) days.push({ key, ts: i.ts, items: [] });
    days[days.length - 1].items.push(i);
  }
  const hourLabel = (ts: number) => `${fmtTime(ts)}–${fmtTime(ts + HOUR)}`;

  let body;
  if (q.isPending) body = <ListSkeleton />;
  else if (q.isError && !items.length) body = <ListError error={q.error} onRetry={() => q.refetch()} />;
  else if (!items.length) body = <EmptyState icon={Clock} title={t('Nothing in this period')} description={t('Try a longer time range.')} />;
  else {
    body = (
      <div className={cn('grid gap-7 px-4 py-5 sm:px-5', q.isPlaceholderData && 'opacity-60 transition-opacity')}>
        {days.map((d) => (
          <section key={d.key} className="grid gap-3">
            <h3 className="text-[13px] font-semibold text-muted-foreground first-letter:uppercase">
              {new Date(d.ts).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
            </h3>
            <ol className="grid">
              {d.items.map((i, n) => {
                let [Icon, tone] = KINDS[i.kind] || [Clock, ''];
                if (i.kind === 'event') [Icon, tone] = eventStyle(i.type);
                if (i.kind === 'event' && i.type === 'client.disable' && i.actor === 'system') tone = 'danger';
                const hourly = i.kind === 'dns' || i.kind === 'traffic';
                const time = hourly ? hourLabel(i.ts) : fmtTime(i.ts);
                const last = n === d.items.length - 1;
                return (
                  <li key={`${i.ts}-${i.kind}-${n}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 sm:grid-cols-[8.75rem_auto_minmax(0,1fr)]">
                    <span className="hidden whitespace-nowrap pt-1.5 text-right text-xs text-muted-foreground tabular-nums sm:block" title={fmtDateTime(i.ts)}>{time}</span>
                    <span className="relative flex justify-center">
                      <span className={cn('relative z-10 grid size-7 place-items-center rounded-full ring-4 ring-card', TONE_CLASS[tone])}>
                        <Icon className="size-3.5" />
                      </span>
                      {!last && <span className="absolute top-7 bottom-0 left-1/2 w-px -translate-x-1/2 bg-border" aria-hidden />}
                    </span>
                    <div className={cn('min-w-0 pt-1 text-sm leading-relaxed', !last && 'pb-4')}>
                      <span className="mr-2 text-xs text-muted-foreground tabular-nums sm:hidden">{time}</span>
                      <ItemText i={i} />
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
        {items.length >= LIMIT && (
          <p className="border-t pt-4 text-center text-xs text-muted-foreground">{t('Showing the latest 300 entries. Narrow the time range to see older ones.')}</p>
        )}
      </div>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <ListHeader
        title={(
          <>
            {t('Timeline')}
            {name && (
              <span className="flex min-w-0 items-center gap-2 font-normal text-muted-foreground">
                ·
                {q.data?.client?.deleted
                  ? <span className="truncate">{name} ({t('deleted')})</span>
                  : <a href={`#/clients/${id}`} className="truncate text-foreground hover:underline underline-offset-4">{name}</a>}
              </span>
            )}
          </>
        )}
      />

      {body}
    </Card>
  );
}
