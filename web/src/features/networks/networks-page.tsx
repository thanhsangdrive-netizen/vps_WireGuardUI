// Networks: one card per WireGuard interface (status, clients, live speed, endpoint), add a network,
// import an existing WireGuard config. Deep links: ?add=1 opens Add network, ?import=1 opens Import.

import { useEffect, useRef } from 'react';
import { Info, Plus, Server, Settings, Upload, Users, AlertTriangle, CheckCircle2, Network } from 'lucide-react';
import { t, th, tServer } from '@/i18n';
import type { PageProps } from '@/app/routes';
import { useApp } from '@/app/context';
import { navigate, setQuery } from '@/app/router';
import { useApiQuery, refreshAll } from '@/lib/query';
import { fmtBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Client } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, Page, PageHeader } from '@/components/common';
import { openClientForm } from '@/features/clients/client-form';
import { NetworkTabs, Rates, RunningBadge, Tag, ifaceStatus, networkStats, splitList, tunnelMode, useInterfaces } from './lib';
import { openAddNetwork, pickAndImport } from './dialogs';
import { openHoneyPeerManager } from './honey-peer-manager';

export default function NetworksPage({ query }: PageProps) {
  const app = useApp();
  const ifaces = useInterfaces();
  const clients = useApiQuery<Client[]>('/api/clients', { refetchInterval: () => (document.hidden ? false : 10_000) });
  // Watchdog reports system-wide WireGuard interfaces, including standalone Honeygain tunnels.
  // Keep its failure isolated so the managed networks page remains usable without the watchdog.
  const watchdog = useApiQuery<{ interfaces: { name: string; peerCount: number; healthyCount: number; peers: { key: string; allowedIps: string; healthy: boolean; age: number | null }[] }[] }>('/api/watchdog/status', {
    refetchInterval: () => (document.hidden ? false : 15_000),
  });
  const list = ifaces.data || [];
  const managedNames = new Set(list.map((s) => s.iface));
  const extraIfaces = (watchdog.data?.interfaces || []).filter((iface) => !managedNames.has(iface.name));

  const onCreated = (s: any) => navigate(`#/networks/${s.id}`);
  const addNetwork = () => openAddNetwork(list, { onCreated });
  const importConfig = () => pickAndImport(list, { onDone: () => refreshAll() });

  // Deep links from the command palette: open the dialog once the list is in, then clean the URL
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || !ifaces.data) return;
    if (query.add === '1' || query.import === '1') {
      handled.current = true;
      const which = query.add === '1' ? 'add' : 'import';
      setQuery({ add: null, import: null });
      if (which === 'add') openAddNetwork(ifaces.data, { onCreated });
      else pickAndImport(ifaces.data, { onDone: () => refreshAll() });
    }
  }, [ifaces.data, query.add, query.import]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (query.add !== '1' && query.import !== '1') handled.current = false; }, [query.add, query.import]);

  return (
    <Page>
      <PageHeader
        title={t('Networks')}
        description={t('Each network is a separate WireGuard interface with its own port, subnet, keys and clients.')}
        actions={(
          <>
            <Button variant="outline" onClick={importConfig} disabled={!list.length}><Upload />{t('Import config')}</Button>
            <Button onClick={addNetwork} disabled={!ifaces.data}><Plus />{t('Add network')}</Button>
          </>
        )}
      />
      <NetworkTabs active="list" count={ifaces.data ? list.length : undefined} />

      {ifaces.error ? (
        <ErrorState error={ifaces.error} onRetry={() => ifaces.refetch()} />
      ) : !ifaces.data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label={t('Loading…')}>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[19rem] rounded-xl" />)}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((s) => (
            <NetworkCard key={s.id} s={s} clients={clients.data} loadingClients={!clients.data} multi={list.length > 1} status={ifaceStatus(app.status, s.id)} />
          ))}
          {extraIfaces.map((iface) => <SystemInterfaceCard key={iface.name} iface={iface} />)}
          <button
            type="button"
            onClick={addNetwork}
            className="group flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-transparent p-6 text-center transition-colors hover:border-foreground/25 hover:bg-card focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="grid size-10 place-items-center rounded-lg border bg-card text-muted-foreground shadow-card transition-colors group-hover:text-brand-text">
              <Plus className="size-5" />
            </span>
            <span className="font-semibold">{t('Add network')}</span>
            <span className="text-sm text-muted-foreground">{t('Its own subnet, port and keys')}</span>
          </button>
        </div>
      )}

      {ifaces.data && list.length < 2 && (
        <Card className="flex-row items-start gap-4 p-5 shadow-card">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/60 text-muted-foreground"><Info className="size-4" /></span>
          <div className="grid gap-1.5 text-sm text-muted-foreground">
            <div className="font-semibold text-foreground">{t('When to add another network')}</div>
            <p>{t('Keep groups of devices apart (staff and guests, or servers and laptops), each with its own subnet and firewall rules.')}</p>
            <p>{t('Link offices or a home LAN (site-to-site) on a separate port. Networks cannot reach each other unless you allow it.')}</p>
          </div>
        </Card>
      )}
    </Page>
  );
}

function SystemInterfaceCard({ iface }: {
  iface: {
    name: string;
    peerCount: number;
    healthyCount: number;
    peers: { key: string; allowedIps: string; healthy: boolean; age: number | null }[];
  };
}) {
  // These interfaces are discovered from Watchdog, not created by WireGuard UI.
  // Their Router peers are managed through the Honey peer API, never through wg0.
  const healthy = iface.healthyCount === iface.peerCount;
  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <div className="flex items-start gap-3 p-5 pb-4">
        <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg border', healthy ? 'border-brand-soft-strong bg-brand-soft text-brand-text' : 'border-danger-border bg-danger-soft text-danger')}>
          <Server className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-base font-semibold tracking-tight">{iface.name}</div>
          <div className="text-xs text-muted-foreground">{t('Honey router tunnel · Watchdog detected')}</div>
        </div>
        <span className={cn('shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums', healthy ? 'text-success' : 'text-warning')}>
          {iface.healthyCount}/{iface.peerCount} {t('healthy')}
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t px-5 py-4">
        <Fact label={t('Router clients')}>{iface.peerCount}</Fact>
        <Fact label={t('Healthy peers')}>{iface.healthyCount} / {iface.peerCount}</Fact>
      </dl>

      <div className="grid gap-2 px-5 pb-4">
        {iface.peers.map((peer) => (
          <div key={peer.key} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="truncate font-mono text-xs" title={peer.key}>{peer.key}</div>
              <div className="break-all text-xs text-muted-foreground">{peer.allowedIps || t('No AllowedIPs')}</div>
            </div>
            <div className={cn('flex shrink-0 items-center gap-1.5 text-xs', peer.healthy ? 'text-success' : 'text-warning')}>
              {peer.healthy ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
              {peer.age == null ? t('No handshake') : t('{seconds}s ago', { seconds: peer.age })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t bg-muted/30 px-4 py-3">
        <Button variant="outline" size="sm" onClick={() => navigate(`#/clients?honey=${encodeURIComponent(iface.name)}`)}><Users />{t('Clients / QR')}</Button>
        <Button variant="outline" size="sm" onClick={() => openHoneyPeerManager(iface.name)}><Plus />{t('New Router peer')}</Button>
        <Button variant="outline" size="sm" asChild><a href={`#/routing?iface=${encodeURIComponent(iface.name)}`}><Network />{t('Docker routing')}</a></Button>
      </div>
    </Card>
  );
}

function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-sm">{children}</dd>
    </div>
  );
}

function NetworkCard({ s, clients, loadingClients, multi, status }: {
  s: any;
  clients?: Client[];
  loadingClients: boolean;
  multi: boolean;
  status: ReturnType<typeof ifaceStatus>;
}) {
  const n = networkStats(s.id, clients);
  const running = status.up;
  const dns = splitList(s.dns)[0];
  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <div className="flex items-start gap-3 p-5 pb-4">
        <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg border', running ? 'border-brand-soft-strong bg-brand-soft text-brand-text' : 'border-danger-border bg-danger-soft text-danger')}>
          <Server className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <a href={`#/networks/${s.id}`} className="block truncate text-base font-semibold tracking-tight hover:underline underline-offset-4">{s.iface}</a>
          <div className="truncate font-mono text-xs text-muted-foreground" title={[s.network, s.network6].filter(Boolean).join(' · ')}>
            {s.network}{s.network6 ? ` · ${s.network6}` : ''}
          </div>
        </div>
        <RunningBadge up={running} />
      </div>

      {status.lastError && (
        <div className="mx-5 mb-3 flex items-start gap-2 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          <span className="line-clamp-2">{tServer(status.lastError)}</span>
        </div>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t px-5 py-4">
        <Fact label={t('Clients')}>
          {loadingClients ? <Skeleton className="h-4 w-24" /> : th('{online} online {ofTotal}', {
            online: <strong className="font-semibold tabular-nums">{n.online}</strong>,
            ofTotal: <span className="text-muted-foreground">{t('of {total}', { total: n.total })}</span>,
          })}
        </Fact>
        <Fact label={t('All-time traffic')}>
          {loadingClients ? <Skeleton className="h-4 w-16" /> : <span className="tabular-nums">{fmtBytes(n.down + n.up)}</span>}
        </Fact>
        <Fact label={t('Right now')} className="col-span-2">
          {loadingClients ? <Skeleton className="h-4 w-28" /> : <Rates down={n.downRate} up={n.upRate} className="text-[13px]" />}
        </Fact>
        <Fact label={t('Endpoint')} className="col-span-2">
          {s.host
            ? <span className="font-mono text-[13px]" title={`${s.host}:${s.port}`}>{s.host}<span className="text-muted-foreground">:{s.port}</span></span>
            : <span className="text-[13px]"><span className="font-medium text-warning">{t('Not set')}</span> <span className="font-mono text-muted-foreground">· :{s.port}</span></span>}
        </Fact>
      </dl>

      <div className="flex flex-wrap gap-1.5 px-5 pb-4">
        <Tag>{tunnelMode(s.allowedIps)}</Tag>
        {dns && <Tag><span className="text-muted-foreground">DNS</span> <span className="font-mono">{dns}</span></Tag>}
        {multi && <Tag>{s.crossInterface ? t('Can reach other networks') : t('Isolated from other networks')}</Tag>}
        {s.clientIsolation && <Tag>{t('Clients isolated')}</Tag>}
      </div>

      <div className="mt-auto flex items-center gap-2 border-t bg-muted/30 px-4 py-3">
        <Button variant="outline" size="sm" asChild><a href={`#/clients?iface=${s.id}`}><Users />{t('Clients')}</a></Button>
        <Button variant="outline" size="sm" onClick={() => openClientForm(null, { interfaceId: s.id, onSaved: () => refreshAll() })}><Plus />{t('New client')}</Button>
        <Button variant="outline" size="sm" asChild><a href={`#/routing?iface=${encodeURIComponent(s.iface)}`}><Network />{t('Docker routing')}</a></Button>
        <span className="flex-1" />
        <Button variant="ghost" size="icon-sm" asChild>
          <a href={`#/networks/${s.id}?tab=settings`} aria-label={t('Settings of {name}', { name: s.iface })} title={t('Settings of {name}', { name: s.iface })}><Settings /></a>
        </Button>
      </div>
    </Card>
  );
}
