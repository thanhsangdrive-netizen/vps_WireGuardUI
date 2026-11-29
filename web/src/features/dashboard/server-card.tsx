// Server card on the dashboard: WireGuard interfaces with their state, then host facts.

import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { fmtBytes, fmtDuration } from '@/lib/format';
import type { Status } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { Copyable, StatusDot } from '@/components/common';
import { HeaderLink, MiniBar, Panel } from './parts';

function Row({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-4 py-2', className)}>
      <dt className="whitespace-nowrap text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-sm">{children}</dd>
    </div>
  );
}

export function ServerCard({ status, className }: { status: Status | undefined; className?: string }) {
  const sys = status?.system;
  const ifaces = status?.interfaces || [];
  const memUsed = sys ? sys.memTotal - sys.memFree : 0;
  const memPct = sys && sys.memTotal ? memUsed / sys.memTotal : 0;

  return (
    <Panel title={t('Server')} actions={<HeaderLink href="#/networks">{t('All networks')}</HeaderLink>} className={className} flush>
      {!status ? (
        <div className="grid gap-3 p-5">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : (
        <div className="flex flex-col">
          <ul className="divide-y">
            {ifaces.map((i) => (
              <li key={i.id}>
                <a href={`#/networks/${i.id}`} className="group flex items-center gap-3 px-5 py-3 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/60">
                  <StatusDot online={i.up} tone={i.up ? undefined : 'danger'} />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <span className="font-mono text-sm font-semibold">{i.name}</span>
                      <span className={cn('text-xs', i.up ? 'text-muted-foreground' : 'font-medium text-danger')}>{i.up ? t('Running') : t('Down')}</span>
                    </div>
                    <div className="truncate text-xs text-muted-foreground tabular-nums">
                      {i.address}{i.address6 ? ` · ${i.address6}` : ''}
                    </div>
                    <div className={cn('truncate text-xs tabular-nums', i.host ? 'text-muted-foreground' : 'text-warning')}>
                      {i.host ? `${i.host}:${i.port}` : t('port {port} · endpoint not set', { port: i.port })}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-sm tabular-nums">
                    <span className="font-medium">{i.online ?? 0}</span>
                    <span className="text-muted-foreground">/{i.clients ?? 0}</span>
                    <div className="text-xs text-muted-foreground">{t('online')}</div>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
          {sys && (
            <dl className="divide-y border-t px-5 py-1">
              {ifaces.length === 1 && ifaces[0].publicKey && (
                <Row label={t('Public key')}>
                  <Copyable value={ifaces[0].publicKey} className="justify-end" />
                </Row>
              )}
              <Row label={t('Host')}>
                <span className="block truncate" title={sys.platform}>{sys.hostname}</span>
              </Row>
              <Row label={t('Load')}>
                <span className="tabular-nums">{sys.load.map((l) => l.toFixed(2)).join(' · ')}</span>
                <span className="text-muted-foreground"> ({sys.cpus} CPU)</span>
              </Row>
              <Row label={t('Memory')}>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="tabular-nums">
                    {fmtBytes(memUsed)} <span className="text-muted-foreground">{t('of {total}', { total: fmtBytes(sys.memTotal) })}</span>
                  </span>
                  <MiniBar
                    value={Math.round(memPct * 100)}
                    max={100}
                    tone={memPct >= 0.95 ? 'warning' : 'neutral'}
                    label={t('Memory')}
                    className="h-1 w-full max-w-40"
                  />
                </div>
              </Row>
              <Row label={t('Uptime')}>
                <span className="tabular-nums">{fmtDuration(sys.uptime * 1000)}</span>
              </Row>
            </dl>
          )}
        </div>
      )}
    </Panel>
  );
}
