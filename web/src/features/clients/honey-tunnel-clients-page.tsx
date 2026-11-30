import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, Plus, QrCode, RefreshCw, Settings2, Users } from 'lucide-react';
import { t } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import { fmtBytes } from '@/lib/format';
import { Page, PageHeader, SearchInput, EmptyState, ErrorState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { openHoneyPeerManager } from '@/features/networks/honey-peer-manager';

type HoneyPeer = {
  publicKey: string;
  allowedIps: string;
  latestHandshake: number;
  rx: number;
  tx: number;
  name: string;
  clientAddress?: string | null;
  managed: boolean;
};
type HoneyTunnel = {
  interfaceName: string;
  address: string;
  port: number;
  endpoint: string | null;
  peers: HoneyPeer[];
};

function peerOnline(p: HoneyPeer, now = Date.now()) {
  return p.latestHandshake > 0 && now / 1000 - p.latestHandshake < 180;
}
function shortKey(key: string) {
  return key.length > 18 ? key.slice(0, 9) + '…' + key.slice(-6) : key;
}

export default function HoneyTunnelClientsPage({ iface }: { iface: string }) {
  const path = '/api/honey-peers/' + encodeURIComponent(iface);
  const query = useApiQuery<HoneyTunnel>(path, { refetchInterval: () => (document.hidden ? false : 5000) });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const data = query.data;
  const peers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.peers || []).filter((p) => {
      const online = peerOnline(p, clock);
      if (filter === 'online' && !online) return false;
      if (filter === 'offline' && online) return false;
      return !q || [p.name, p.publicKey, p.allowedIps, p.clientAddress].some((v) => String(v || '').toLowerCase().includes(q));
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [data, search, filter, clock]);

  const create = () => openHoneyPeerManager(iface);
  const manage = (p: HoneyPeer) => openHoneyPeerManager(iface, p.publicKey);
  const configUrl = (p: HoneyPeer) => path + '/config?publicKey=' + encodeURIComponent(p.publicKey);

  const header = (
    <PageHeader
      title={t('Clients')}
      description={`Manage Router peers on ${iface}. This tunnel is separate from wg0.`}
      actions={(
        <>
          <Button variant="outline" asChild><a href="#/networks"><ArrowLeft />{t('Networks')}</a></Button>
          <Button variant="outline" onClick={() => query.refetch()}><RefreshCw />{t('Refresh')}</Button>
          <Button onClick={create}><Plus />{t('New client')}</Button>
        </>
      )}
    />
  );

  if (query.error) return <Page>{header}<ErrorState error={query.error} onRetry={() => query.refetch()} /></Page>;

  return (
    <Page>
      {header}
      <Card className="gap-4 p-4 shadow-card">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, key, AllowedIPs…" className="w-full sm:w-80" />
          <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v)} aria-label="Peer status">
            <ToggleGroupItem value="all">{t('All')} <span className="ml-1 tabular-nums">{data?.peers.length ?? '…'}</span></ToggleGroupItem>
            <ToggleGroupItem value="online">{t('Online')}</ToggleGroupItem>
            <ToggleGroupItem value="offline">{t('Offline')}</ToggleGroupItem>
          </ToggleGroup>
          <span className="flex-1" />
          <div className="text-xs text-muted-foreground">{t('Server')}: <span className="font-mono">{data?.endpoint || iface}</span></div>
        </div>
      </Card>

      {!data ? (
        <Card className="p-6 text-sm text-muted-foreground" aria-busy="true">Loading clients…</Card>
      ) : !peers.length ? (
        <Card className="shadow-card">
          <EmptyState
            icon={Users}
            title="No clients found"
            description="Create a Router peer and scan its WireGuard QR code."
            actions={<Button onClick={create}><Plus />{t('New client')}</Button>}
          />
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0 shadow-card">
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/30 text-left">
                <tr>
                  <th className="px-4 py-3 font-medium">{t('Client')}</th>
                  <th className="px-4 py-3 font-medium">Address / AllowedIPs</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium">{t('Usage')}</th>
                  <th className="px-4 py-3 font-medium">QR / Config</th>
                  <th className="px-4 py-3 font-medium">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {peers.map((p) => {
                  const online = peerOnline(p, clock);
                  return (
                    <tr key={p.publicKey} data-peer={p.publicKey} className="hover:bg-muted/30">
                      <td className="max-w-64 px-4 py-3">
                        <div className="font-medium">{p.name}</div>
                        <div className="truncate font-mono text-xs text-muted-foreground" title={p.publicKey}>{shortKey(p.publicKey)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs">{p.clientAddress || p.allowedIps}</div>
                        {p.clientAddress && <div className="text-xs text-muted-foreground">{p.allowedIps}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={online ? 'text-success' : 'text-muted-foreground'}>{online ? t('Online') : t('Offline')}</span>
                        <div className="text-xs text-muted-foreground">{p.latestHandshake ? t('{seconds}s ago', { seconds: Math.max(0, Math.floor(Date.now() / 1000 - p.latestHandshake)) }) : t('No handshake')}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                        <div>{fmtBytes(p.rx + p.tx)}</div>
                        <div className="text-xs text-muted-foreground">↓ {fmtBytes(p.rx)} · ↑ {fmtBytes(p.tx)}</div>
                      </td>
                      <td className="px-4 py-3">
                        {p.managed ? (
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => manage(p)}><QrCode />{t('Show QR')}</Button>
                            <Button size="sm" variant="outline" asChild><a href={configUrl(p)} download={p.name + '.conf'}><ArrowDownToLine />{t('Config')}</a></Button>
                          </div>
                        ) : <span className="text-xs text-muted-foreground">Imported peer · QR not saved</span>}
                      </td>
                      <td className="px-4 py-3"><Button size="sm" variant="outline" onClick={() => manage(p)}><Settings2 />{t('Manage')}</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="divide-y lg:hidden">
            {peers.map((p) => {
              const online = peerOnline(p, clock);
              return (
                <div key={p.publicKey} className="grid gap-3 p-4" data-peer={p.publicKey}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1"><div className="font-medium">{p.name}</div><div className="break-all font-mono text-xs text-muted-foreground">{p.clientAddress || p.allowedIps}</div></div>
                    <span className={online ? 'text-xs text-success' : 'text-xs text-muted-foreground'}>{online ? t('Online') : t('Offline')}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">{shortKey(p.publicKey)} · {fmtBytes(p.rx + p.tx)}</div>
                  <div className="flex flex-wrap gap-2">
                    {p.managed && <><Button size="sm" variant="outline" onClick={() => manage(p)}><QrCode />{t('Show QR')}</Button><Button size="sm" variant="outline" asChild><a href={configUrl(p)} download={p.name + '.conf'}><ArrowDownToLine />{t('Config')}</a></Button></>}
                    <Button size="sm" variant="outline" onClick={() => manage(p)}><Settings2 />{t('Manage')}</Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </Page>
  );
}
