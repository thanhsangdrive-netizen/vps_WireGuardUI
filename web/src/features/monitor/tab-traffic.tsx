// Traffic tab: where the data went, by address, by domain or by port, with a Block button per row.

import { Activity, ArrowDown, ArrowUp, X } from 'lucide-react';
import { t } from '@/i18n';
import { fmtBytes, fmtDateTime, fmtNum } from '@/lib/format';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ListError, ListHeader, ListSkeleton, LoadMore, Segmented, service, SplitBar, usePagedList } from './shared';
import { BlockButton } from './tab-sites';
import type { TabProps } from './monitor-page';

type By = 'destination' | 'domain' | 'port';

/** What the Block button of a row blocks: the name when we know it, else the address or port. */
function blockValue(r: any, by: By) {
  if (by === 'port') return r.port ? `any:${r.port}/${r.proto}` : `any/${r.proto}`;
  if (by === 'domain') return r.name;
  return r.domain || r.address;
}

function ProtoBadge({ proto }: { proto: string }) {
  return <span className="rounded border bg-muted/60 px-1 py-px font-mono text-[10.5px] font-medium uppercase text-muted-foreground">{proto}</span>;
}

function What({ r, by }: { r: any; by: By }) {
  if (by === 'port') {
    const svc = service(r.proto, r.port);
    return (
      <>
        <div className="flex items-center gap-2">
          <span className="font-medium tabular-nums">{r.port || String(r.proto || '').toUpperCase()}</span>
          <ProtoBadge proto={r.proto || ''} />
          {svc && <span className="text-muted-foreground">{svc}</span>}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">{t('{n} addresses', { n: fmtNum(r.destinations) })}</div>
      </>
    );
  }
  if (by === 'domain') {
    return (
      <>
        <div className="truncate font-medium">{r.name}</div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {t('{n} addresses', { n: fmtNum(r.destinations) })} · {t('ports {list}', { list: (r.ports || []).slice(0, 6).join(', ') })}
        </div>
      </>
    );
  }
  const svc = service(r.proto, r.port);
  const addr = String(r.address || '');
  return (
    <>
      {r.domain ? <div className="truncate font-medium">{r.domain}</div> : <div className="font-medium text-muted-foreground">{t('Unknown name')}</div>}
      <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs">
        <code className="truncate font-mono text-[12px]">{addr.includes(':') ? `[${addr}]` : addr}{r.port ? `:${r.port}` : ''}</code>
        <span className="shrink-0 text-muted-foreground">{String(r.proto || '').toUpperCase()}{svc ? ` · ${svc}` : ''}</span>
      </div>
    </>
  );
}

export function TrafficTab({ f, mon, filtered, trafficBy, setTrafficBy, openBlock, turnOn, clearFilters }: TabProps & {
  trafficBy: By;
  setTrafficBy: (v: By) => void;
}) {
  const list = usePagedList('/api/monitor/flows', f, { by: trafficBy }, trafficBy);
  const { rows, total, first } = list;
  const by = list.shape as By;
  const max = Math.max(1, ...rows.map((r: any) => r.up + r.down));

  let body;
  if (list.isPending) body = <ListSkeleton />;
  else if (list.isError && !rows.length) body = <ListError error={list.error} onRetry={() => list.refetch()} />;
  else if (!rows.length) {
    body = !mon.settings.enabled
      ? <EmptyState icon={Activity} title={t('No traffic logged')} description={t('Turn on monitoring to see where data goes.')} actions={<Button onClick={turnOn}>{t('Turn on')}</Button>} />
      : filtered
        ? <EmptyState icon={Activity} title={t('Nothing matches these filters')} description={t('Try another client, group or search.')} actions={<Button variant="outline" onClick={clearFilters}><X />{t('Clear filters')}</Button>} />
        : <EmptyState icon={Activity} title={t('No traffic in this period')} description={t('Connections are listed when they close.')} />;
  } else {
    body = (
      <>
        <Table className={cn('table-fixed', list.isPlaceholderData && 'opacity-60 transition-opacity')}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4 sm:pl-5">{by === 'port' ? t('Port') : by === 'domain' ? t('Domain') : t('Destination')}</TableHead>
              <TableHead className="w-24 text-right sm:w-44">{t('Data')}</TableHead>
              <TableHead className="hidden w-28 text-right md:table-cell">{t('Connections')}</TableHead>
              <TableHead className="hidden w-20 text-right md:table-cell">{t('Clients')}</TableHead>
              <TableHead className="hidden w-36 lg:table-cell">{t('Last connection')}</TableHead>
              <TableHead className="w-12 pr-3"><span className="sr-only">{t('Actions')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r: any, i: number) => (
              <TableRow key={`${r.proto}|${r.address}|${r.port}|${r.name}|${i}`}>
                <TableCell className="pl-4 sm:pl-5"><What r={r} by={by} /></TableCell>
                <TableCell className="text-right">
                  <div className="inline-flex items-center justify-end gap-2.5 font-medium tabular-nums">
                    <SplitBar down={r.down} up={r.up} max={max} />
                    {fmtBytes(r.up + r.down)}
                  </div>
                  <div className="mt-0.5 hidden justify-end gap-2 text-xs text-muted-foreground tabular-nums sm:flex" title={`${t('Download')} / ${t('Upload')}`}>
                    <span className="inline-flex items-center gap-0.5"><ArrowDown className="size-3" />{fmtBytes(r.down)}</span>
                    <span className="inline-flex items-center gap-0.5"><ArrowUp className="size-3" />{fmtBytes(r.up)}</span>
                  </div>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtNum(r.connections)}</TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtNum(r.clients)}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{fmtDateTime(r.lastSeen)}</TableCell>
                <TableCell className="pr-3 text-right"><BlockButton value={blockValue(r, by)} onBlock={(v) => openBlock(v)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <LoadMore shown={rows.length} total={total} onMore={() => list.fetchNextPage()} loading={list.isFetchingNextPage} />
      </>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <ListHeader title={t('Traffic')} count={list.isPending ? undefined : total}>
        {first && (
          <span className="hidden items-center gap-3 text-xs text-muted-foreground tabular-nums lg:inline-flex">
            {t('{n} connections', { n: fmtNum(first.connections || 0) })}
            <span className="inline-flex items-center gap-0.5"><ArrowDown className="size-3" />{fmtBytes(first.down || 0)}</span>
            <span className="inline-flex items-center gap-0.5"><ArrowUp className="size-3" />{fmtBytes(first.up || 0)}</span>
          </span>
        )}
        <Segmented value={trafficBy} onChange={setTrafficBy} label={t('Traffic')} options={[['destination', t('Address')], ['domain', t('Domain')], ['port', t('Port')]]} />
      </ListHeader>
      {body}
    </Card>
  );
}
