// Audit log tab: sign-ins, changes and automatic actions, filterable by event type.

import { Activity, X } from 'lucide-react';
import { t, tServer } from '@/i18n';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { EventIcon } from '@/components/activity';
import { EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EVENT_TYPES, ListError, ListHeader, ListSkeleton, LoadMore, usePagedList } from './shared';
import type { TabProps } from './monitor-page';

export function LogTab({ f, filtered, type, setType, clearFilters }: TabProps & { type: string; setType: (v: string) => void }) {
  const list = usePagedList('/api/monitor/log', f, { type });
  const { rows, total } = list;

  let body;
  if (list.isPending) body = <ListSkeleton />;
  else if (list.isError && !rows.length) body = <ListError error={list.error} onRetry={() => list.refetch()} />;
  else if (!rows.length) {
    body = (
      <EmptyState
        icon={Activity}
        title={filtered || type ? t('Nothing matches these filters') : t('Nothing in this period')}
        description={t('Sign-ins, changes and automatic actions (expiry, data limits) appear here.')}
        actions={filtered || type ? <Button variant="outline" onClick={() => { setType(''); clearFilters(); }}><X />{t('Clear filters')}</Button> : undefined}
      />
    );
  } else {
    body = (
      <>
        <ul className={cn('divide-y', list.isPlaceholderData && 'opacity-60 transition-opacity')}>
          {rows.map((e: any) => {
            const text = tServer(e.message);
            const link = e.clientId && e.clientName && !String(e.type).endsWith('delete');
            return (
              <li key={e.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                <EventIcon type={e.type} tone={e.type === 'client.disable' && e.actor === 'system' ? 'danger' : undefined} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm break-words">
                    {link ? <a href={`#/clients/${e.clientId}`} className="hover:underline underline-offset-4">{text}</a> : text}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    <time dateTime={new Date(e.ts).toISOString()} title={timeAgo(e.ts)}>{fmtDateTime(e.ts)}</time>
                    {e.actor ? ` · ${e.actor === 'system' ? t('automatic') : e.actor}` : ''}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <LoadMore shown={rows.length} total={total} onMore={() => list.fetchNextPage()} loading={list.isFetchingNextPage} />
      </>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <ListHeader title={t('Audit log')} count={list.isPending ? undefined : total}>
        <Select value={type || 'all'} onValueChange={(v) => setType(v === 'all' ? '' : v)}>
          <SelectTrigger size="sm" className="w-56 max-w-full" aria-label={t('Filter by event type')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            {EVENT_TYPES.map((x) => <SelectItem key={x.key || 'all'} value={x.key || 'all'}>{x.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </ListHeader>
      {body}
    </Card>
  );
}
