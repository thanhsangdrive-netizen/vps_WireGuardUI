// Usage by group: ranked bars split into download and upload, with a tooltip per group.

import { Boxes } from 'lucide-react';
import { t } from '@/i18n';
import { fmtBytes, fmtPct } from '@/lib/format';
import { EmptyState, GroupChip } from '@/components/common';
import { TipBox, useFloatingTip } from '@/features/dashboard/parts';

export interface GroupRow { id: number | null; name: string; color?: string | null; down: number; up: number; clients: number }

/** Chip for traffic of clients without a group (and of deleted clients). */
export function NoGroupChip({ small }: { small?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed bg-background px-2 py-0.5 font-medium text-muted-foreground ${small ? 'text-[11.5px]' : 'text-xs'}`}>
      <span className="size-2 shrink-0 rounded-full border-[1.5px] border-neutral-dot" aria-hidden />
      {t('No group')}
    </span>
  );
}

export function GroupUsage({ groups, rangeText }: { groups: GroupRow[]; rangeText: string }) {
  const tip = useFloatingTip();
  if (!groups.length) {
    return <EmptyState compact icon={Boxes} description={t('No traffic in the {range}.', { range: rangeText })} />;
  }
  const total = groups.reduce((a, g) => a + g.down + g.up, 0) || 1;
  const max = Math.max(1, ...groups.map((g) => g.down + g.up));
  return (
    <div className="flex flex-col gap-1" onPointerLeave={tip.hide}>
      {groups.map((g) => {
        const sum = g.down + g.up;
        const name = g.id ? g.name : t('No group');
        return (
          <a
            key={g.id ?? 'none'}
            href={`#/clients?group=${g.id ?? 'none'}`}
            className="-mx-2 flex flex-col gap-2 rounded-md px-2 py-2 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onPointerMove={(e) => tip.show(e, (
              <TipBox
                title={name}
                rows={[
                  { label: t('Download'), value: fmtBytes(g.down), swatch: 'down' },
                  { label: t('Upload'), value: fmtBytes(g.up), swatch: 'up' },
                  { label: t('Active clients'), value: String(g.clients), total: true },
                ]}
              />
            ))}
          >
            <div className="flex min-w-0 items-center gap-3 text-sm">
              <span className="min-w-0 shrink">{g.id ? <GroupChip name={g.name} color={g.color} /> : <NoGroupChip />}</span>
              <span className="truncate text-xs text-muted-foreground">
                {g.clients === 1 ? t('{n} client', { n: g.clients }) : t('{n} clients', { n: g.clients })}
              </span>
              <span className="ml-auto shrink-0 font-medium tabular-nums">{fmtBytes(sum)}</span>
              <span className="w-11 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{fmtPct(sum, total)}</span>
            </div>
            <div className="h-2 rounded-full bg-muted/70">
              <div className="flex h-full gap-0.5 overflow-hidden rounded-full" style={{ width: `${Math.max(1.5, (sum / max) * 100)}%` }}>
                {g.down > 0 && <div className="rounded-full bg-chart-down" style={{ flex: g.down }} />}
                {g.up > 0 && <div className="rounded-full bg-chart-up" style={{ flex: g.up }} />}
              </div>
            </div>
          </a>
        );
      })}
      {tip.node}
    </div>
  );
}
