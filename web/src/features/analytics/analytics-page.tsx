// Analytics: traffic over a time range, by group and by client, and when it happens.

import { useMemo, useState } from 'react';
import { keepPreviousData } from '@tanstack/react-query';
import { ArrowDownUp, ChartArea, Clock, Download, Sheet, Users, Activity } from 'lucide-react';
import type { PageProps } from '@/app/routes';
import { setQuery } from '@/app/router';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { useApiQuery } from '@/lib/query';
import { bytesParts, downloadCsv, fmtBytes, fmtDuration, rangeFormat, rangeLabel, tz } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ErrorState, Page, PageHeader, StatCard } from '@/components/common';
import { ChartLegend, Heatmap, RangePicker, Sparkline, TimeSeriesChart } from '@/components/charts';
import {
  axisBytes, Delta, DownUp, HeaderLink, Panel, PanelSkeleton, SplitBar, TilesSkeleton, readStore, sparkValues, TILE_GRID, trafficName, writeStore,
} from '@/features/dashboard/parts';
import { GroupUsage } from './group-usage';
import { ClientUsage } from './client-usage';

const RANGE_KEYS = ['1h', '24h', '7d', '30d', '90d'];
const RANGE_STORE = 'wgui-range';

function initialRange(q?: string) {
  if (q && RANGE_KEYS.includes(q)) return q;
  const saved = readStore(RANGE_STORE, '7d');
  return RANGE_KEYS.includes(saved) ? saved : '7d';
}

const vsPrevious = (range: string) =>
  range === '1h' ? t('vs previous hour') : range === '24h' ? t('vs previous 24 hours') : t('vs previous {n} days', { n: range.replace('d', '') });

const stamp = () => new Date().toISOString().slice(0, 10);

export default function AnalyticsPage({ query }: PageProps) {
  const range = initialRange(query.range);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const setRange = (r: string) => {
    writeStore(RANGE_STORE, r);
    setQuery({ range: r });
  };

  const an = useApiQuery<any>(`/api/analytics?range=${range}&tz=${tz()}`, { refetchInterval: 60_000, placeholderData: keepPreviousData });
  const hm = useApiQuery<any>(`/api/analytics/heatmap?days=28&tz=${tz()}`, { refetchInterval: 60_000 });
  const data = an.data;
  const stale = an.isPlaceholderData;

  const header = (
    <PageHeader
      title={t('Analytics')}
      description={t('Traffic over time, by group and by client.')}
      actions={<RangePicker value={range} onChange={setRange} />}
    />
  );

  const csvSeries = () => {
    if (!data) return;
    downloadCsv(`traffic-${range}-${stamp()}.csv`, [
      [t('Time (ISO)'), t('Download (bytes)'), t('Upload (bytes)'), t('Total (bytes)')],
      ...data.series.map((p: any) => [new Date(p.t).toISOString(), p.down, p.up, p.down + p.up]),
    ]);
  };
  const csvClients = () => {
    if (!data) return;
    downloadCsv(`usage-by-client-${range}-${stamp()}.csv`, [
      [t('Client'), t('Group'), t('Download (bytes)'), t('Upload (bytes)'), t('Total (bytes)')],
      ...data.top.map((r: any) => [trafficName(r), r.groupName || '', r.down, r.up, r.down + r.up]),
    ]);
  };

  if (an.error && !data) {
    return <Page>{header}<ErrorState error={an.error} onRetry={() => an.refetch()} /></Page>;
  }
  if (!data) {
    return (
      <Page>
        {header}
        <TilesSkeleton />
        <PanelSkeleton height={300} />
        <div className="grid gap-4 xl:grid-cols-5"><PanelSkeleton className="xl:col-span-2" height={200} /><PanelSkeleton className="xl:col-span-3" height={200} /></div>
      </Page>
    );
  }

  const label = rangeLabel(range);
  const csvButton = (onClick: () => void) => (
    <Button variant="outline" size="sm" onClick={onClick} title={t('Download as CSV')} aria-label={t('Download as CSV')}>
      <Download />CSV
    </Button>
  );

  return (
    <Page>
      {header}
      <div className={cn('flex flex-col gap-6 transition-opacity', stale && 'opacity-60')} aria-busy={stale || undefined}>
        <Tiles data={data} range={range} />
        <Panel
          title={t('Traffic over time')}
          sub={label}
          actions={(
            <>
              <ChartLegend className="max-sm:hidden" />
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={view}
                onValueChange={(v) => v && setView(v as 'chart' | 'table')}
                aria-label={t('View')}
              >
                <ToggleGroupItem value="chart" className="gap-1.5 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
                  <ChartArea className="size-3.5" />{t('Chart')}
                </ToggleGroupItem>
                <ToggleGroupItem value="table" className="gap-1.5 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
                  <Sheet className="size-3.5" />{t('Table')}
                </ToggleGroupItem>
              </ToggleGroup>
              {csvButton(csvSeries)}
            </>
          )}
        >
          {view === 'chart' ? (
            <>
              <TimeSeriesChart data={data.series} range={range} height={300} axisFormat={axisBytes} ariaLabel={t('Traffic over time')} />
              <ChartLegend className="mt-3 justify-center sm:hidden" />
            </>
          ) : (
            <SeriesTable series={data.series} range={range} />
          )}
        </Panel>
        <div className="grid gap-4 xl:grid-cols-5">
          <Panel className="xl:col-span-2" title={t('Usage by group')} sub={label} actions={<HeaderLink href="#/groups">{t('Groups')}</HeaderLink>}>
            <GroupUsage groups={data.groups || []} rangeText={label} />
          </Panel>
          <Panel className="xl:col-span-3" title={t('When traffic happens')} sub={t('last 28 days')}>
            {hm.data ? (
              <Heatmap cells={hm.data.cells} days={hm.data.days} />
            ) : hm.error ? (
              <p className="py-10 text-center text-sm text-muted-foreground">{hm.error.message}</p>
            ) : (
              <div className="h-[190px] animate-pulse rounded-lg bg-muted" />
            )}
          </Panel>
        </div>
        <Panel title={t('Usage by client')} sub={label} actions={csvButton(csvClients)} flush>
          <ClientUsage rows={data.top || []} rangeText={label} />
        </Panel>
      </div>
    </Page>
  );
}

// ------------------------------------------------------------------ KPI tiles

function Tiles({ data: d, range }: { data: any; range: string }) {
  const total = d.totals.down + d.totals.up;
  const prev = d.previous.down + d.previous.up;
  const [tv, tu] = bytesParts(total);
  const peakTotal = d.peak ? d.peak.down + d.peak.up : 0;
  const [pv, pu] = bytesParts(peakTotal);
  const spark = useMemo(() => (d.series || []).map((p: any) => p.down + p.up), [d]);
  const downPct = total ? Math.round((d.totals.down / total) * 100) : 0;

  return (
    <div className={TILE_GRID}>
      <StatCard
        label={t('Total transfer')}
        icon={Activity}
        value={tv}
        unit={tu}
        sub={(
          <span className="flex flex-wrap items-center gap-1.5">
            <Delta cur={total} prev={prev} />
            <span>{vsPrevious(range)}</span>
          </span>
        )}
      >
        <Sparkline values={sparkValues(spark)} height={32} />
      </StatCard>
      <StatCard
        label={t('Download / upload')}
        icon={ArrowDownUp}
        value={total ? `${downPct}%` : t('None')}
        unit={total ? t('download') : undefined}
        sub={<DownUp down={d.totals.down} up={d.totals.up} />}
      >
        <SplitBar down={d.totals.down} up={d.totals.up} className="mb-2" />
      </StatCard>
      <StatCard
        label={t('Active clients')}
        icon={Users}
        value={d.activeClients}
        href="#/monitor?tab=connections"
        sub={(
          <span className="flex flex-wrap gap-x-3">
            <span>{d.sessions === 1 ? t('{n} connection', { n: d.sessions }) : t('{n} connections', { n: d.sessions })}</span>
            <span>{t('{time} online', { time: fmtDuration(d.onlineMs) })}</span>
          </span>
        )}
      />
      <StatCard
        label={t('Busiest period')}
        icon={Clock}
        value={peakTotal ? pv : t('None')}
        unit={peakTotal ? pu : undefined}
        sub={peakTotal ? rangeFormat(range).titleLabel(d.peak.t) : t('No traffic yet')}
      >
        {peakTotal > 0 && <DownUp down={d.peak.down} up={d.peak.up} className="text-xs text-muted-foreground" />}
      </StatCard>
    </div>
  );
}

// ------------------------------------------------------------------ series as a table

function SeriesTable({ series, range }: { series: any[]; range: string }) {
  const fmt = rangeFormat(range).titleLabel;
  const rows = useMemo(() => [...series].reverse(), [series]);
  return (
    <div className="max-h-[360px] overflow-auto rounded-lg border scroll-thin">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
          <TableRow className="hover:bg-transparent">
            <TableHead>{t('Time')}</TableHead>
            <TableHead className="text-right">{t('Download')}</TableHead>
            <TableHead className="text-right">{t('Upload')}</TableHead>
            <TableHead className="text-right">{t('Total')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.t}>
              <TableCell className="whitespace-nowrap">{fmt(p.t)}</TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">{fmtBytes(p.down)}</TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">{fmtBytes(p.up)}</TableCell>
              <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">{fmtBytes(p.down + p.up)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
