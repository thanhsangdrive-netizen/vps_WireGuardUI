// Websites tab: the sites clients looked up, by website (base domain) or full name, with who
// looked each one up (details dialog) and a Block button per row.

import { useQuery } from '@tanstack/react-query';
import { Ban, Clock, Globe, X } from 'lucide-react';
import { t } from '@/i18n';
import { get } from '@/lib/api';
import { fmtDateTime, fmtNum } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Client, Group } from '@/lib/types';
import { openDialog, useClosable } from '@/components/dialogs';
import { EmptyState } from '@/components/common';
import { Pill } from '@/components/client-bits';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Toggle } from '@/components/ui/toggle';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { apiParams, InlineBar, ListError, ListHeader, ListSkeleton, LoadMore, Segmented, usePagedList, WhoCell, windowOf, type Filters } from './shared';
import type { TabProps } from './monitor-page';

/** Small ghost button with a tooltip that opens the Block dialog. */
export function BlockButton({ value, onBlock }: { value: string; onBlock: (v: string) => void }) {
  const label = t('Block {what}…', { what: value });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground hover:text-danger" onClick={() => onBlock(value)}>
          <Ban />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function SitesTab({ f, mon, clients, groups, filtered, sitesBy, setSitesBy, blocked, setBlocked, openBlock, turnOn, clearFilters }: TabProps & {
  sitesBy: 'base' | 'domain';
  setSitesBy: (v: 'base' | 'domain') => void;
  blocked: boolean;
  setBlocked: (v: boolean) => void;
}) {
  const list = usePagedList('/api/monitor/domains', f, { by: sitesBy, blocked: blocked ? '1' : '' }, sitesBy);
  const { rows, total } = list;
  const by = list.shape as 'base' | 'domain';
  const max = rows[0]?.queries || 1;
  const open = (name: string) => openSiteDetails({ name, by, f, clients, groups, openBlock });

  let body;
  if (list.isPending) body = <ListSkeleton />;
  else if (list.isError && !rows.length) body = <ListError error={list.error} onRetry={() => list.refetch()} />;
  else if (!rows.length && blocked) {
    body = <EmptyState icon={Ban} title={t('Nothing was blocked in this period')} description={t('Blocked lookups appear here: sites blocked by a rule and attempts to switch to encrypted DNS.')} />;
  } else if (!rows.length && !mon.settings.enabled) {
    body = <EmptyState icon={Globe} title={t('No sites logged')} description={t('Turn on monitoring to see which sites people look up.')} actions={<Button onClick={turnOn}>{t('Turn on')}</Button>} />;
  } else if (!rows.length) {
    body = filtered
      ? <EmptyState icon={Globe} title={t('Nothing matches these filters')} description={t('Try another client, group or search.')} actions={<Button variant="outline" onClick={clearFilters}><X />{t('Clear filters')}</Button>} />
      : <EmptyState icon={Globe} title={t('No lookups in this period')} description={t('Sites appear here as soon as someone browses through the VPN.')} />;
  } else {
    body = (
      <>
        <Table className={cn(list.isPlaceholderData && 'opacity-60 transition-opacity')}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4 sm:pl-5">{by === 'base' ? t('Website') : t('Domain')}</TableHead>
              <TableHead className="text-right">{t('Lookups')}</TableHead>
              <TableHead className="hidden text-right md:table-cell">{t('Clients')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('Last lookup')}</TableHead>
              <TableHead className="w-12 pr-3"><span className="sr-only">{t('Actions')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r: any) => (
              <TableRow
                key={r.name}
                tabIndex={0}
                className="cursor-pointer"
                onClick={(e) => { if (!(e.target as HTMLElement).closest('a, button')) open(r.name); }}
                onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(r.name); }}
              >
                <TableCell className="max-w-0 pl-4 sm:pl-5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-medium">{r.name}</span>
                    {r.blocked > 0 && (
                      <Pill tone="warning" icon={Ban} title={t('Lookups blocked by a rule, or attempts to switch to encrypted DNS')}>
                        {t('{n} blocked', { n: fmtNum(r.blocked) })}
                      </Pill>
                    )}
                  </div>
                  {by === 'base' && r.names > 1 && <div className="mt-0.5 text-xs text-muted-foreground">{t('{n} names', { n: r.names })}</div>}
                  {by === 'domain' && r.base !== r.name && <div className="mt-0.5 truncate text-xs text-muted-foreground">{r.base}</div>}
                </TableCell>
                <TableCell className="text-right">
                  <div className="inline-flex items-center justify-end gap-2.5 tabular-nums">
                    <InlineBar value={r.queries} max={max} />
                    {fmtNum(r.queries)}
                  </div>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtNum(r.clients)}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{fmtDateTime(r.lastSeen)}</TableCell>
                <TableCell className="pr-3 text-right"><BlockButton value={r.name} onBlock={(v) => openBlock(v)} /></TableCell>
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
      <ListHeader title={t('Websites')} count={list.isPending ? undefined : total}>
        <Toggle
          variant="outline"
          size="sm"
          pressed={blocked}
          onPressedChange={setBlocked}
          title={t('Only sites with blocked lookups')}
          className="gap-1.5 px-2.5 text-xs font-medium data-[state=on]:border-warning-border data-[state=on]:bg-warning-soft data-[state=on]:text-warning"
        >
          <Ban className="size-3.5" />{t('Blocked')}
        </Toggle>
        <Segmented value={sitesBy} onChange={setSitesBy} label={t('Websites')} options={[['base', t('By website')], ['domain', t('Full names')]]} />
      </ListHeader>
      {body}
    </Card>
  );
}

// ---------------------------------------------------------------- site details

interface SiteDetailsOptions {
  name: string;
  by: 'base' | 'domain';
  f: Filters;
  clients: Client[];
  groups: Group[];
  openBlock: (values: string, who?: string) => void;
}

function openSiteDetails(opts: SiteDetailsOptions) {
  // Freeze the window now, so the dialog shows the same period as the list
  const w = windowOf(opts.f);
  const f: Filters = { ...opts.f, range: 'custom', from: w.from, to: w.to };
  openDialog((close) => <SiteDetails close={close} {...opts} f={f} />);
}

function SiteDetails({ close, name, by, f, openBlock }: SiteDetailsOptions & { close: () => void }) {
  const d = useClosable(close);
  const who = useQuery({
    queryKey: ['/api/monitor/domains/clients', name, by, f.from, f.to, f.who],
    queryFn: () => {
      const p = new URLSearchParams({ from: String(f.from), to: String(f.to), name, by });
      if (f.who.startsWith('g:')) p.set('group', f.who.slice(2));
      return get<any[]>(`/api/monitor/domains/clients?${p}`);
    },
  });
  const names = useQuery({
    queryKey: ['/api/monitor/domains', 'under', name, f.from, f.to, f.who],
    queryFn: () => get(`/api/monitor/domains?${apiParams(f, { by: 'domain', q: name, limit: 50 })}`),
    enabled: by === 'base',
  });
  const under = (names.data?.rows || []).filter((r: any) => r.base === name);
  const block = (who?: string) => { d.dismiss(); openBlock(name, who); };

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 break-all">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-muted/60 text-muted-foreground"><Globe className="size-4" /></span>
            {name}
          </DialogTitle>
          <DialogDescription>{t('Lookups between {from} and {to}', { from: fmtDateTime(f.from), to: fmtDateTime(f.to) })}</DialogDescription>
        </DialogHeader>

        <section className="grid gap-2.5">
          <h3 className="text-sm font-semibold">{t('Who looked it up')}</h3>
          {who.isPending ? (
            <div className="grid gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>
          ) : who.isError ? (
            <p className="text-sm text-danger">{who.error.message}</p>
          ) : !who.data.length ? (
            <p className="text-sm text-muted-foreground">{t('Nobody in this period.')}</p>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-3">{t('Client')}</TableHead>
                    <TableHead className="text-right">{t('Lookups')}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t('First lookup')}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t('Last lookup')}</TableHead>
                    <TableHead className="w-20"><span className="sr-only">{t('Actions')}</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {who.data.map((r) => (
                    <TableRow key={r.clientId}>
                      <TableCell className="whitespace-normal break-words pl-3" onClick={(e) => { if ((e.target as HTMLElement).closest('a')) d.dismiss(); }}>
                        <WhoCell id={r.clientId} name={r.clientName} deleted={r.clientDeleted} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmtNum(r.queries)}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{fmtDateTime(r.firstSeen)}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{fmtDateTime(r.lastSeen)}</TableCell>
                      <TableCell className="pr-2 text-right">
                        {!r.clientDeleted && (
                          <div className="flex justify-end gap-0.5">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button variant="ghost" size="icon-sm" asChild className="text-muted-foreground">
                                  <a href={`#/monitor?tab=timeline&client=${r.clientId}`} aria-label={t('Timeline')} onClick={() => d.dismiss()}><Clock /></a>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('Timeline')}</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-danger" aria-label={t('Block for {name}', { name: r.clientName })} onClick={() => block(`c:${r.clientId}`)}>
                                  <Ban />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('Block for {name}', { name: r.clientName })}</TooltipContent>
                            </Tooltip>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        {under.length > 0 && (
          <section className="grid gap-2.5">
            <h3 className="text-sm font-semibold">{t('Names under {site}', { site: name })}</h3>
            <div className="flex flex-wrap gap-1.5">
              {under.map((r: any) => (
                <span key={r.name} className="inline-flex max-w-full items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-xs">
                  <code className="truncate font-mono">{r.name}</code>
                  <span className="text-muted-foreground tabular-nums">{fmtNum(r.queries)}</span>
                </span>
              ))}
            </div>
          </section>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={d.dismiss}>{t('Close')}</Button>
          <Button variant="destructive" onClick={() => block()}><Ban />{t('Block this site…')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
