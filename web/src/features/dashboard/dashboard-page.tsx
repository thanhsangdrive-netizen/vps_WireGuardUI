// Dashboard: the VPN at a glance. Setup checklist, KPIs, live throughput, server, traffic, top
// clients, who is connected and recent activity.

import { useMemo, useState } from 'react';
import { keepPreviousData } from '@tanstack/react-query';
import { ArrowDownUp, CalendarDays, Clock, Plug, Plus, Zap } from 'lucide-react';
import type { PageProps } from '@/app/routes';
import { useApp } from '@/app/context';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { useApiQuery } from '@/lib/query';
import { bytesParts, fmtBytes, fmtRate, rangeLabel, tz } from '@/lib/format';
import type { Client } from '@/lib/types';
import { locale } from '@/i18n';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, InitialsAvatar, Page, PageHeader, StatCard } from '@/components/common';
import { BarList, ChartLegend, RangePicker, Sparkline, TimeSeriesChart } from '@/components/charts';
import { EventList, type AuditEvent } from '@/components/activity';
import { openOnboarding } from '@/features/onboarding/onboarding';
import { GetStarted } from './get-started';
import { ServerCard } from './server-card';
import {
  axisBytes, DownUp, HeaderLink, LiveBadge, MiniBar, Panel, PanelSkeleton, SplitBar, Swatch, TilesSkeleton,
  readStore, sparkValues, startOfToday, TILE_GRID, trafficName, writeStore,
} from './parts';

const RANGE_KEYS = ['1h', '24h', '7d', '30d', '90d'];
const SLOW_MS = 30_000;

const liveTime = (ts: number) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
const liveTitle = (ts: number) => new Date(ts).toLocaleTimeString(locale);
const liveAxis = (v: number) => (v ? `${axisBytes(v)}/s` : '0');

export default function DashboardPage(_props: PageProps) {
  const app = useApp();
  const [range, setRangeState] = useState(() => {
    const r = readStore('range', '24h');
    return RANGE_KEYS.includes(r) ? r : '24h';
  });
  const setRange = (r: string) => { setRangeState(r); writeStore('range', r); };

  const summary = useApiQuery<any>(`/api/summary?tz=${tz()}`, { refetchInterval: SLOW_MS });
  const clientsQ = useApiQuery<Client[]>('/api/clients', { refetchInterval: SLOW_MS });
  const day = useApiQuery<any>(`/api/analytics?range=24h&tz=${tz()}`, { refetchInterval: SLOW_MS });
  const traffic = useApiQuery<any>(`/api/analytics?range=${range}&tz=${tz()}`, { refetchInterval: SLOW_MS, placeholderData: keepPreviousData });
  const events = useApiQuery<AuditEvent[]>('/api/events?limit=8', { refetchInterval: SLOW_MS });
  const groups = useApiQuery<any>('/api/groups', { refetchInterval: 60_000 });
  const live = useApiQuery<any>('/api/live', {
    refetchInterval: (q) => Math.max(2000, (q.state.data as any)?.pollMs || 5000),
    staleTime: 0,
  });

  const clients = clientsQ.data || [];
  const newClient = () => app.newClient();

  const header = (
    <PageHeader
      title={t('Dashboard')}
      description={t('Your VPN at a glance: who is connected and how much traffic flows.')}
      actions={<Button variant="outline" onClick={() => openOnboarding()}><Zap />{t('Setup guide')}</Button>}
    />
  );

  if (summary.error || clientsQ.error) {
    return (
      <Page>
        {header}
        <ErrorState error={summary.error || clientsQ.error} onRetry={() => { summary.refetch(); clientsQ.refetch(); }} />
      </Page>
    );
  }

  if (!summary.data || !clientsQ.data) {
    return (
      <Page>
        {header}
        <TilesSkeleton />
        <div className="grid gap-4 lg:grid-cols-3">
          <PanelSkeleton className="lg:col-span-2" height={220} />
          <PanelSkeleton height={220} />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <PanelSkeleton className="lg:col-span-2" />
          <PanelSkeleton />
        </div>
      </Page>
    );
  }

  return (
    <Page>
      {header}
      <GetStarted
        status={app.status}
        clients={clients}
        groupCount={groups.data?.groups?.length ?? 0}
        initialPassword={app.initialPassword}
        onNewClient={newClient}
      />
      <Tiles summary={summary.data} live={live.data} day={day.data} />
      <div className="grid gap-4 lg:grid-cols-3">
        <LiveCard live={live.data} className="lg:col-span-2" />
        <ServerCard status={app.status} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title={t('Traffic')}
          sub={rangeLabel(range)}
          actions={(
            <>
              <ChartLegend className="max-sm:hidden" />
              <RangePicker value={range} onChange={setRange} />
            </>
          )}
        >
          {traffic.data ? (
            <div className={cn('transition-opacity', traffic.isPlaceholderData && 'opacity-60')}>
              <TimeSeriesChart
                data={traffic.data.series}
                range={range}
                height={260}
                axisFormat={axisBytes}
                ariaLabel={range === '24h' ? t('Traffic over the last 24 hours') : t('Traffic over time')}
              />
              <ChartLegend className="mt-3 justify-center sm:hidden" />
            </div>
          ) : (
            <div className="h-[260px] animate-pulse rounded-lg bg-muted" />
          )}
        </Panel>
        <Panel title={t('Top clients')} sub={rangeLabel(range)} actions={<HeaderLink href={`#/analytics?range=${range}`}>{t('Analytics')}</HeaderLink>}>
          {traffic.data ? (
            <div className={cn('transition-opacity', traffic.isPlaceholderData && 'opacity-60')}>
              <BarList
                rows={(traffic.data.top || []).map((r: any) => ({
                  id: r.id,
                  name: trafficName(r),
                  down: r.down,
                  up: r.up,
                  href: r.deleted ? undefined : `#/clients/${r.id}`,
                }))}
                limit={6}
                emptyText={range === '24h' ? t('No traffic in the last 24 hours') : t('No traffic in the {range}.', { range: rangeLabel(range) })}
              />
            </div>
          ) : (
            <div className="grid gap-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-8 animate-pulse rounded bg-muted" />)}</div>
          )}
        </Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ConnectedNow clients={clients} live={live.data} onNewClient={newClient} />
        <Panel title={t('Recent activity')} actions={<HeaderLink href="#/monitor?tab=log">{t('View all')}</HeaderLink>} flush>
          {events.data ? (
            <EventList events={events.data} className="px-5" />
          ) : (
            <div className="grid gap-3 p-5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded bg-muted" />)}</div>
          )}
        </Panel>
      </div>
    </Page>
  );
}

// ------------------------------------------------------------------ KPI tiles

function Tiles({ summary, live, day }: { summary: any; live: any; day: any }) {
  const g: { t: number; down: number; up: number }[] = live?.global || [];
  const now = g[g.length - 1] || { down: 0, up: 0 };
  const today = summary.today.down + summary.today.up;
  const month = summary.month.down + summary.month.up;
  const [tv, tu] = bytesParts(today);
  const [mv, mu] = bytesParts(month);
  const rate = fmtRate(now.down + now.up);
  const ri = rate.indexOf(' ');
  const online = live ? live.clients.filter((c: any) => c.online).length : summary.clients.online;
  const disabled = summary.clients.total - summary.clients.enabled;
  const yesterday = summary.yesterday ? summary.yesterday.down + summary.yesterday.up : 0;
  const todaySeries = useMemo(() => {
    const from = startOfToday();
    return (day?.series || []).filter((p: any) => p.t >= from).map((p: any) => p.down + p.up);
  }, [day]);

  return (
    <div className={TILE_GRID}>
      <StatCard
        label={t('Online now')}
        icon={Plug}
        value={online}
        unit={`/ ${summary.clients.enabled}`}
        href="#/clients"
        sub={(
          <span className="flex flex-wrap gap-x-3">
            <span>{summary.clients.total === 1 ? t('{n} client', { n: 1 }) : t('{n} clients', { n: summary.clients.total })}</span>
            {disabled > 0 && <span>{t('{n} disabled', { n: disabled })}</span>}
          </span>
        )}
      >
        <MiniBar value={online} max={summary.clients.enabled} tone="online" label={t('Online now')} className="mb-2" />
      </StatCard>
      <StatCard
        label={t('Throughput')}
        icon={Zap}
        value={rate.slice(0, ri)}
        unit={rate.slice(ri + 1)}
        sub={<DownUp down={now.down} up={now.up} format={fmtRate} />}
      >
        <Sparkline values={sparkValues(g.slice(-60).map((p) => p.down + p.up))} height={32} />
      </StatCard>
      <StatCard
        label={t('Traffic today')}
        icon={ArrowDownUp}
        value={tv}
        unit={tu}
        href="#/analytics?range=24h"
        sub={<DownUp down={summary.today.down} up={summary.today.up} />}
      >
        <Sparkline values={sparkValues(todaySeries)} height={32} />
      </StatCard>
      <StatCard
        label={t('This month')}
        icon={CalendarDays}
        value={mv}
        unit={mu}
        href="#/analytics?range=30d"
        sub={(
          <span className="flex flex-wrap gap-x-3">
            <span>{t('All time {total}', { total: fmtBytes(summary.allTime.down + summary.allTime.up) })}</span>
            {yesterday > 0 && <span>{t('Yesterday {total}', { total: fmtBytes(yesterday) })}</span>}
          </span>
        )}
      >
        <div className="grid gap-2 pb-0.5">
          <SplitBar down={summary.month.down} up={summary.month.up} />
          <DownUp down={summary.month.down} up={summary.month.up} className="text-xs text-muted-foreground" />
        </div>
      </StatCard>
    </div>
  );
}

// ------------------------------------------------------------------ live throughput

function LiveCard({ live, className }: { live: any; className?: string }) {
  const g: { t: number; down: number; up: number }[] = live?.global || [];
  // One tick every two minutes, on the minute (samples come every few seconds)
  const isTick = (ts: number, i: number) => {
    const m = Math.floor(ts / 60000);
    return i > 0 && m !== Math.floor(g[i - 1].t / 60000) && m % 2 === 0;
  };
  return (
    <Panel
      className={className}
      title={t('Live throughput')}
      badge={<LiveBadge />}
      sub={t('last 10 minutes')}
      actions={<ChartLegend />}
    >
      {g.length >= 3 ? (
        <TimeSeriesChart
          data={g}
          height={248}
          format={fmtRate}
          axisFormat={liveAxis}
          tickLabel={liveTime}
          isTick={isTick}
          titleLabel={liveTitle}
          emptyText={t('No traffic right now')}
          ariaLabel={t('Live download and upload throughput')}
        />
      ) : (
        <div className="grid h-[248px] place-items-center rounded-lg border border-dashed bg-muted/30 px-6 text-center">
          <div className="flex max-w-sm flex-col items-center gap-2 text-sm text-muted-foreground">
            <Clock className="size-5 animate-pulse" />
            {t('Collecting live data. The chart fills in over the next few seconds…')}
          </div>
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ connected now

function ConnectedNow({ clients, live, onNewClient }: { clients: Client[]; live: any; onNewClient: () => void }) {
  const byId = new Map<number, any>((live?.clients || []).map((c: any) => [c.id, c]));
  const online = clients
    .map((c) => ({ ...c, ...(byId.get(c.id) || {}) }))
    .filter((c) => c.online)
    .sort((a, b) => b.downRate + b.upRate - (a.downRate + a.upRate));
  const rows = online.slice(0, 8);

  return (
    <Panel
      title={t('Connected now')}
      sub={clients.length ? t('{n} online', { n: online.length }) : undefined}
      actions={<HeaderLink href="#/clients">{t('All clients')}</HeaderLink>}
      flush
    >
      {!clients.length ? (
        <EmptyState
          compact
          icon={Plug}
          title={t('No clients yet')}
          description={t('Create one for each phone, laptop, server or router that should use the VPN.')}
          actions={<Button size="sm" onClick={onNewClient}><Plus />{t('Create your first client')}</Button>}
        />
      ) : !rows.length ? (
        <EmptyState compact icon={Plug} title={t('No one is connected')} description={t('Clients appear here as soon as their tunnel is up.')} />
      ) : (
        <ul className="divide-y">
          {rows.map((c) => (
            <li key={c.id}>
              <a href={`#/clients/${c.id}`} className="flex items-center gap-3 px-5 py-2.5 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/60">
                <InitialsAvatar name={c.name} online />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="truncate text-xs text-muted-foreground tabular-nums">
                    {String(c.address || '').split('/')[0]}
                    {c.endpoint ? ` · ${t('from {ip}', { ip: String(c.endpoint).replace(/:\d+$/, '') })}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1.5" title={t('Download')}><Swatch dir="down" /><span className="sr-only">{t('Download')}</span>{fmtRate(c.downRate || 0)}</span>
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground" title={t('Upload')}><Swatch dir="up" /><span className="sr-only">{t('Upload')}</span>{fmtRate(c.upRate || 0)}</span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
