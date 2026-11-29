// Charts shared by the dashboard, analytics, client and monitoring pages.
//
//   <TimeSeriesChart data={[{ t, down, up }]} range="24h" height={260} />
//   <ChartLegend />                      // Download / Upload keys (put it in the card header)
//   <Sparkline values={[…]} />
//   <BarList rows={[{ id, name, down, up, href }]} />
//   <Heatmap cells={[{ dow, hour, bytes }]} days={28} />
//   <Meter used={…} limit={…} />
//   <RangePicker value={range} onChange={setRange} />
//
// Colours: download = --chart-down (WireGuard red), upload = --chart-up (amber). Both pass the
// colour-blind checks in light and dark mode. Identity never relies on colour alone: there is
// always a legend and a tooltip with names.

import { useId, useMemo, useState, type ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis, Tooltip as RTooltip } from 'recharts';
import { BarChart3, AlertTriangle } from 'lucide-react';
import { t, locale } from '@/i18n';
import { cn } from '@/lib/utils';
import { fmtBytes, fmtAxisBytes, rangeFormat, RANGES, fmtPct } from '@/lib/format';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { EmptyState } from '@/components/common';

/** Recharts wraps tick labels at spaces ("1.5 MB/s" on two lines): keep them on one. */
const nbsp = (s: string) => s.replace(/ /g, '\u00a0');

export interface Series {
  key: string;
  label: string;
  color: string;
}

export const TRAFFIC_SERIES: Series[] = [
  { key: 'down', label: t('Download'), color: 'var(--chart-down)' },
  { key: 'up', label: t('Upload'), color: 'var(--chart-up)' },
];

/** Clean axis ticks. Byte values step in binary units (… 512 MB, 1 GB, 1.5 GB …). */
export function niceTicks(max: number, count = 4, base = 1024) {
  if (!(max > 0)) return { ticks: [0], top: 1 };
  let unit = 1;
  while (max / unit >= base) unit *= base;
  const scaled = max / unit;
  const raw0 = scaled / count;
  const mag = 10 ** Math.floor(Math.log10(raw0));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw0)! * unit;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  return { ticks, top };
}

/** Line swatches with names, for a card header. */
export function ChartLegend({ series = TRAFFIC_SERIES, className }: { series?: Series[]; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground', className)}>
      {series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 rounded-full" style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/** The tooltip card used by every chart (title, rows with swatches, optional total). */
export function TooltipBox({ title, rows, total }: { title: ReactNode; rows: { label: string; color?: string; value: string }[]; total?: string }) {
  return (
    <div className="min-w-44 rounded-lg border bg-popover px-3 py-2.5 text-xs text-popover-foreground shadow-lg">
      <div className="mb-1.5 font-medium">{title}</div>
      <div className="grid gap-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2">
            {r.color && <span className="size-2 rounded-[3px]" style={{ background: r.color }} />}
            <span className="text-muted-foreground">{r.label}</span>
            <span className="ml-auto pl-3 font-medium tabular-nums">{r.value}</span>
          </div>
        ))}
        {total !== undefined && (
          <div className="mt-1 flex items-center gap-2 border-t pt-1.5">
            <span className="text-muted-foreground">{t('Total')}</span>
            <span className="ml-auto pl-3 font-semibold tabular-nums">{total}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export interface TimeSeriesChartProps {
  data: Array<{ t: number; [k: string]: number }>;
  series?: Series[];
  height?: number;
  /** Range key ('1h', '24h', '7d', '30d', '90d'): picks axis and tooltip formats. */
  range?: string;
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
  tickLabel?: (ts: number) => string;
  titleLabel?: (ts: number) => string;
  isTick?: ((ts: number, i: number, n: number) => boolean) | null;
  emptyText?: string;
  ariaLabel?: string;
  /** Stack the series (total traffic) instead of overlapping them. */
  stacked?: boolean;
  className?: string;
}

/** Area time series with a crosshair tooltip. */
export function TimeSeriesChart({
  data, series = TRAFFIC_SERIES, height = 240, range, format = (v) => fmtBytes(v), axisFormat = fmtAxisBytes,
  tickLabel, titleLabel, isTick, emptyText = t('No traffic in this period'), ariaLabel = t('Traffic chart'), stacked, className,
}: TimeSeriesChartProps) {
  const gid = useId().replace(/:/g, '');
  const rf = range ? rangeFormat(range) : null;
  const tick = tickLabel || rf?.tickLabel || ((ts: number) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
  const title = titleLabel || rf?.titleLabel || ((ts: number) => new Date(ts).toLocaleString(locale));
  const tickTest = isTick !== undefined ? isTick : rf?.isTick ?? null;

  const { ticks, top, xTicks, empty } = useMemo(() => {
    const keys = series.map((s) => s.key);
    const max = data.length
      ? Math.max(0, ...data.map((p) => (stacked ? keys.reduce((a, k) => a + (p[k] || 0), 0) : Math.max(...keys.map((k) => p[k] || 0)))))
      : 0;
    const nt = niceTicks(max, 4);
    const n = data.length;
    let xt: number[] = [];
    if (n > 1) {
      if (tickTest) xt = data.filter((p, i) => tickTest(p.t, i, n)).map((p) => p.t);
      if (!tickTest || xt.length < 2) {
        const step = Math.max(1, Math.ceil(n / 6));
        xt = data.filter((_, i) => (n - 1 - i) % step === 0).map((p) => p.t);
      }
    }
    // A short series can give several ticks with the same label (three "19:50"): keep the first
    xt = xt.filter((v, i) => i === 0 || tick(v) !== tick(xt[i - 1]));
    return { ...nt, xTicks: xt, empty: n > 0 && max === 0 };
  }, [data, series, stacked, tickTest, tick]);

  const config = useMemo<ChartConfig>(() => Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }])), [series]);
  const yWidth = Math.max(...ticks.map((v) => axisFormat(v).length)) * 6.6 + 10;

  return (
    <div className={cn('relative', className)} role="img" aria-label={ariaLabel}>
      <ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`${gid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            ticks={xTicks}
            tickFormatter={(v: number) => nbsp(tick(v))}
            tickLine={false}
            axisLine={{ stroke: 'var(--chart-grid)' }}
            tickMargin={8}
            minTickGap={24}
            tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
          />
          <YAxis
            domain={[0, top]}
            ticks={ticks}
            tickFormatter={(v: number) => nbsp(axisFormat(v))}
            tickLine={false}
            axisLine={false}
            width={yWidth}
            tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
          />
          <RTooltip
            isAnimationActive={false}
            cursor={{ stroke: 'var(--chart-axis)', strokeWidth: 1, strokeDasharray: '3 3' }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0].payload as Record<string, number>;
              const total = series.reduce((a, s) => a + (p[s.key] || 0), 0);
              return (
                <TooltipBox
                  title={title(Number(label))}
                  rows={series.map((s) => ({ label: s.label, color: s.color, value: format(p[s.key] || 0) }))}
                  total={series.length > 1 ? format(total) : undefined}
                />
              );
            }}
          />
          {series.map((s) => (
            <Area
              key={s.key}
              dataKey={s.key}
              type="monotoneX"
              stackId={stacked ? 'a' : undefined}
              stroke={s.color}
              strokeWidth={2}
              fill={`url(#${gid}-${s.key})`}
              isAnimationActive={false}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)', fill: s.color }}
            />
          ))}
        </AreaChart>
      </ChartContainer>
      {(empty || !data.length) && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center pb-6 text-sm text-muted-foreground">{emptyText}</div>
      )}
    </div>
  );
}

/** Tiny trend line for stat tiles. */
export function Sparkline({ values, color = 'var(--chart-down)', height = 32, className }: { values: number[]; color?: string; height?: number; className?: string }) {
  const gid = useId().replace(/:/g, '');
  const n = values.length;
  if (n < 2) {
    return (
      <svg className={cn('w-full', className)} height={height} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
        <line x1="0" x2="100" y1={height - 1} y2={height - 1} stroke="var(--chart-grid)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i / (n - 1)) * 100).toFixed(2)},${(height - 1.5 - (v / max) * (height - 4)).toFixed(2)}`);
  return (
    <svg className={cn('w-full', className)} height={height} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.2} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`M${pts.join('L')}L100,${height}L0,${height}Z`} fill={`url(#${gid})`} />
      <path d={`M${pts.join('L')}`} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Floating tooltip that follows the pointer: const tip = useFloatingTip(); onPointerMove={(e) => tip.show(e, <TooltipBox …/>)}, render {tip.node}. */
export function useFloatingTip() {
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  const node = tip && (
    <div className="pointer-events-none fixed z-50" style={{ left: Math.min(tip.x + 14, window.innerWidth - 220), top: tip.y + 14 }}>
      {tip.content}
    </div>
  );
  return { show: (e: React.PointerEvent, content: ReactNode) => setTip({ x: e.clientX, y: e.clientY, content }), hide: () => setTip(null), node };
}

export interface BarRow { id?: string | number; name: ReactNode; down: number; up: number; href?: string; sub?: ReactNode }

/** Ranked horizontal bars (download | upload stacked), sorted by the caller. */
export function BarList({ rows, limit = 8, emptyText = t('No traffic yet'), className }: { rows: BarRow[]; limit?: number; emptyText?: string; className?: string }) {
  const tip = useFloatingTip();
  const list = rows.slice(0, limit);
  const max = Math.max(1, ...list.map((r) => r.down + r.up));
  const total = rows.reduce((a, r) => a + r.down + r.up, 0) || 1;
  if (!list.length) return <EmptyState compact icon={BarChart3} description={emptyText} />;
  return (
    <div className={cn('flex flex-col gap-3.5', className)} onPointerLeave={tip.hide}>
      {list.map((r, i) => {
        const sum = r.down + r.up;
        const Row = r.href ? 'a' : 'div';
        return (
          <Row
            key={r.id ?? i}
            {...(r.href ? { href: r.href } : {})}
            className={cn('group flex flex-col gap-1.5 rounded-md outline-none', r.href && 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}
            onPointerMove={(e: React.PointerEvent) => tip.show(e, (
              <TooltipBox
                title={r.name}
                rows={[
                  { label: t('Download'), color: 'var(--chart-down)', value: fmtBytes(r.down) },
                  { label: t('Upload'), color: 'var(--chart-up)', value: fmtBytes(r.up) },
                  { label: t('Share of traffic'), value: fmtPct(sum, total) },
                ]}
              />
            ))}
          >
            <div className="flex items-baseline gap-3 text-sm">
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className={cn('truncate', r.href && 'group-hover:underline underline-offset-4')}>{r.name}</span>
                {r.sub && <span className="truncate text-xs text-muted-foreground">{r.sub}</span>}
              </span>
              <span className="font-medium tabular-nums">{fmtBytes(sum)}</span>
              <span className="w-11 text-right text-xs text-muted-foreground tabular-nums">{fmtPct(sum, total)}</span>
            </div>
            <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" style={{ width: `${Math.max(2, (sum / max) * 100)}%` }}>
              {r.down > 0 && <div className="rounded-full bg-chart-down" style={{ flex: r.down }} />}
              {r.up > 0 && <div className="rounded-full bg-chart-up" style={{ flex: r.up }} />}
            </div>
          </Row>
        );
      })}
      {tip.node}
    </div>
  );
}

const DAY_KEYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekday x hour heatmap. cells: [{dow, hour, bytes}] (dow 0 = Sunday). Weeks start on Monday. */
export function Heatmap({ cells, days = 28, className }: { cells: { dow: number; hour: number; bytes: number }[]; days?: number; className?: string }) {
  const tip = useFloatingTip();
  const grid = useMemo(() => {
    const g = Array.from({ length: 7 }, () => new Array(24).fill(0) as number[]);
    for (const c of cells) g[c.dow][c.hour] = c.bytes;
    return g;
  }, [cells]);
  const max = Math.max(1, ...grid.flat());
  const weeks = days / 7;
  const order = [1, 2, 3, 4, 5, 6, 0];
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div className={cn('flex flex-col gap-3', className)} onPointerLeave={tip.hide}>
      <div className="overflow-x-auto scroll-thin">
        <div className="grid min-w-[330px] gap-[2px] sm:gap-[3px]" style={{ gridTemplateColumns: 'auto repeat(24, minmax(0, 1fr))' }} role="img" aria-label={t('Traffic by weekday and hour')}>
          {order.map((d) => (
            <div key={d} className="contents">
              <div className="pr-1.5 text-[10.5px] leading-[16px] text-muted-foreground sm:pr-2 sm:text-[11px] sm:leading-[18px]">{t(DAY_KEYS[d])}</div>
              {grid[d].map((v, h) => {
                const pct = v ? Math.max(8, Math.round(Math.sqrt(v / max) * 100)) : 0;
                return (
                  <div
                    key={h}
                    className="h-4 rounded-[2px] sm:h-[18px] sm:rounded-[3px]"
                    style={{ background: v ? `color-mix(in oklab, var(--seq-hi) ${pct}%, var(--seq-lo))` : 'var(--muted)' }}
                    onPointerMove={(e) => tip.show(e, (
                      <TooltipBox
                        title={`${t(DAY_KEYS[d])} ${pad(h)}:00-${pad((h + 1) % 24)}:00`}
                        rows={[
                          { label: t('Avg per week'), value: fmtBytes(v / weeks) },
                          { label: t('Total ({days} days)', { days }), value: fmtBytes(v) },
                        ]}
                      />
                    ))}
                  />
                );
              })}
            </div>
          ))}
          <div />
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="text-[10.5px] text-muted-foreground">{h % 6 === 0 ? `${pad(h)}h` : ''}</div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
        {t('Less')}
        <span className="h-2 w-24 rounded-full" style={{ background: 'linear-gradient(90deg, var(--seq-lo), var(--seq-hi))' }} />
        {t('More')}
      </div>
      {tip.node}
    </div>
  );
}

/** Data-limit meter: brand colour, amber from 75 %, red from 90 % (with an icon). */
export function Meter({ used, limit, label = true, className }: { used: number; limit: number; label?: boolean; className?: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const level = pct >= 90 ? 'critical' : pct >= 75 ? 'warning' : '';
  return (
    <div className={cn('grid gap-1.5', className)} title={t('{used} of {limit} used', { used: fmtBytes(used), limit: fmtBytes(limit) })}>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full transition-[width]', level === 'critical' ? 'bg-danger' : level === 'warning' ? 'bg-warning' : 'bg-brand')}
          style={{ width: `${pct.toFixed(1)}%` }}
        />
      </div>
      {label && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1">
            {level && <AlertTriangle className={cn('size-3', level === 'critical' ? 'text-danger' : 'text-warning')} />}
            {fmtBytes(used)} / {fmtBytes(limit)}
          </span>
          <span>{pct.toFixed(0)}%</span>
        </div>
      )}
    </div>
  );
}

/** 1H / 24H / 7D / 30D / 90D segmented control. */
export function RangePicker({ value, onChange, options, className }: { value: string; onChange: (v: string) => void; options?: string[]; className?: string }) {
  const list = RANGES.filter((r) => !options || options.includes(r.key));
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      value={value}
      onValueChange={(v) => v && onChange(v)}
      className={className}
      aria-label={t('Time range')}
    >
      {list.map((r) => (
        <ToggleGroupItem key={r.key} value={r.key} className="px-2.5 text-xs font-medium data-[state=on]:bg-foreground data-[state=on]:text-background">
          {r.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
