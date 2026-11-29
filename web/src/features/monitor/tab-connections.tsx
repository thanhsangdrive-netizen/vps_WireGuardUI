// Connections tab: every VPN session, with each public IP it came from (network changes included).

import { Fragment } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, Plug, X } from 'lucide-react';
import { t } from '@/i18n';
import { fmtBytes, fmtDateTime, fmtDuration, fmtTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { EmptyState, OnlineStatus } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ipOnly, ListError, ListHeader, ListSkeleton, LoadMore, usePagedList, WhoCell } from './shared';
import type { TabProps } from './monitor-page';

function Ips({ s }: { s: any }) {
  const ips: { ts: number; endpoint: string }[] = s.endpoints?.length ? s.endpoints : s.endpoint ? [{ ts: s.startedAt, endpoint: s.endpoint }] : [];
  if (!ips.length) return <span className="text-muted-foreground">{t('Unknown')}</span>;
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {ips.map((e, i) => (
        <Fragment key={`${e.ts}-${i}`}>
          {i > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground" title={fmtDateTime(e.ts)}>
              <ChevronRight className="size-3" />{fmtTime(e.ts)}
            </span>
          )}
          <code className="rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[12px]">{ipOnly(e.endpoint)}</code>
        </Fragment>
      ))}
    </div>
  );
}

export function ConnectionsTab({ f, clients, filtered, clearFilters }: TabProps) {
  const list = usePagedList('/api/monitor/sessions', f, {});
  const { rows, total } = list;
  const clientName = (id: number) => clients.find((c) => c.id === id)?.name;

  let body;
  if (list.isPending) body = <ListSkeleton />;
  else if (list.isError && !rows.length) body = <ListError error={list.error} onRetry={() => list.refetch()} />;
  else if (!rows.length) {
    body = filtered
      ? <EmptyState icon={Plug} title={t('Nothing matches these filters')} description={t('Try another client, group or search.')} actions={<Button variant="outline" onClick={clearFilters}><X />{t('Clear filters')}</Button>} />
      : <EmptyState icon={Plug} title={t('No connections in this period')} description={t('Connections appear once a device completes a handshake.')} />;
  } else {
    body = (
      <>
        <Table className={cn(list.isPlaceholderData && 'opacity-60 transition-opacity')}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4 sm:pl-5">{t('Client')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('Connected')}</TableHead>
              <TableHead className="text-right md:text-left">{t('Duration')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('Public IP')}</TableHead>
              <TableHead className="hidden text-right lg:table-cell">{t('Download')}</TableHead>
              <TableHead className="hidden pr-4 text-right sm:pr-5 lg:table-cell">{t('Upload')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((s: any) => {
              const live = !s.endedAt;
              const duration = live ? <OnlineStatus online label={t('Connected')} /> : fmtDuration((s.endedAt || s.lastSeen) - s.startedAt);
              return (
                <TableRow key={s.id}>
                  <TableCell className="pl-4 align-top sm:pl-5">
                    <WhoCell id={s.clientId} name={s.clientName} deleted={s.clientDeleted} fallback={clientName(s.clientId)} />
                    {/* Phones: the hidden columns, stacked under the name */}
                    <div className="mt-1 grid gap-1.5 text-xs text-muted-foreground lg:hidden">
                      <span className="md:hidden">{fmtDateTime(s.startedAt)}</span>
                      <span className="md:hidden"><Ips s={s} /></span>
                      <span className="inline-flex gap-2 tabular-nums">
                        <span className="inline-flex items-center gap-0.5"><ArrowDown className="size-3" />{fmtBytes(s.down)}</span>
                        <span className="inline-flex items-center gap-0.5"><ArrowUp className="size-3" />{fmtBytes(s.up)}</span>
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap md:table-cell">{fmtDateTime(s.startedAt)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right align-top md:text-left md:align-middle">{duration}</TableCell>
                  <TableCell className="hidden md:table-cell"><Ips s={s} /></TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{fmtBytes(s.down)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap pr-4 text-right tabular-nums sm:pr-5 lg:table-cell">{fmtBytes(s.up)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <LoadMore shown={rows.length} total={total} onMore={() => list.fetchNextPage()} loading={list.isFetchingNextPage} />
      </>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <ListHeader title={t('Connections')} count={list.isPending ? undefined : total}>
        <span className="hidden text-xs text-muted-foreground md:inline">{t('Every IP a session came from, including network changes')}</span>
      </ListHeader>
      {body}
    </Card>
  );
}
