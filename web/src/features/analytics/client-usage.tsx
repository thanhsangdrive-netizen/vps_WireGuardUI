// Usage by client: sortable table with each client's share of the traffic.

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, BarChart3 } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { fmtBytes } from '@/lib/format';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, GroupChip } from '@/components/common';
import { trafficName } from '@/features/dashboard/parts';
import { NoGroupChip } from './group-usage';

type SortKey = 'name' | 'down' | 'up' | 'total';

interface Row { id: number; name: string; deleted?: boolean; down: number; up: number; groupName?: string | null; groupColor?: string | null }

function ShareBar({ down, up, max, pct }: { down: number; up: number; max: number; pct: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-2 min-w-0 flex-1 rounded-full bg-muted/70">
        <div className="flex h-full gap-0.5 overflow-hidden rounded-full" style={{ width: `${Math.max(1.5, ((down + up) / max) * 100).toFixed(1)}%` }}>
          {down > 0 && <div className="rounded-full bg-chart-down" style={{ flex: down }} />}
          {up > 0 && <div className="rounded-full bg-chart-up" style={{ flex: up }} />}
        </div>
      </div>
      <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{pct}</span>
    </div>
  );
}

export function ClientUsage({ rows, rangeText }: { rows: Row[]; rangeText: string }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'total', desc: true });
  const sorted = useMemo(() => {
    const val = (r: Row) => (sort.key === 'down' ? r.down : sort.key === 'up' ? r.up : r.down + r.up);
    const list = [...rows];
    if (sort.key === 'name') list.sort((a, b) => trafficName(a).localeCompare(trafficName(b)));
    else list.sort((a, b) => val(a) - val(b));
    if (sort.desc) list.reverse();
    return list;
  }, [rows, sort]);

  if (!rows.length) {
    return <EmptyState compact icon={BarChart3} description={t('No traffic in the {range}.', { range: rangeText })} />;
  }
  const total = rows.reduce((a, r) => a + r.down + r.up, 0) || 1;
  const max = Math.max(1, ...rows.map((r) => r.down + r.up));
  const pctOf = (r: Row) => `${(((r.down + r.up) / total) * 100).toFixed(1)}%`;

  const head = (key: SortKey, label: ReactNode, className?: string) => {
    const active = sort.key === key;
    const Icon = sort.desc ? ArrowDown : ArrowUp;
    return (
      <TableHead className={className} aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}>
        <button
          type="button"
          className={cn(
            'inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
            active && 'text-foreground',
            className?.includes('text-right') && 'flex-row-reverse',
          )}
          onClick={() => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' }))}
        >
          {label}
          <Icon className={cn('size-3.5', !active && 'invisible')} aria-hidden />
        </button>
      </TableHead>
    );
  };

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {head('name', t('Client'), 'pl-5')}
          <TableHead className="hidden lg:table-cell">{t('Group')}</TableHead>
          <TableHead className="hidden w-[26%] md:table-cell">{t('Share')}</TableHead>
          {head('down', t('Download'), 'hidden text-right sm:table-cell')}
          {head('up', t('Upload'), 'hidden text-right sm:table-cell')}
          {head('total', t('Total'), 'pr-5 text-right')}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((r) => {
          const sum = r.down + r.up;
          const chip = r.groupName ? <GroupChip name={r.groupName} color={r.groupColor} small /> : <NoGroupChip small />;
          return (
            <TableRow key={r.id}>
              <TableCell className="max-w-[240px] py-3 pl-5">
                {r.deleted
                  ? <span className="block truncate text-muted-foreground">{trafficName(r)}</span>
                  : <a href={`#/clients/${r.id}`} className="block truncate font-medium hover:underline underline-offset-4">{r.name}</a>}
                <div className="mt-1.5 lg:hidden">{chip}</div>
                <div className="mt-2 md:hidden">
                  <ShareBar down={r.down} up={r.up} max={max} pct={pctOf(r)} />
                </div>
              </TableCell>
              <TableCell className="hidden lg:table-cell">{chip}</TableCell>
              <TableCell className="hidden md:table-cell"><ShareBar down={r.down} up={r.up} max={max} pct={pctOf(r)} /></TableCell>
              <TableCell className="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">{fmtBytes(r.down)}</TableCell>
              <TableCell className="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">{fmtBytes(r.up)}</TableCell>
              <TableCell className="pr-5 text-right align-top font-semibold whitespace-nowrap tabular-nums md:align-middle">{fmtBytes(sum)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
