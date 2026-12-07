import { useState, type FormEvent } from 'react';
import type { PageProps } from '@/app/routes';
import { ArrowRightLeft, CheckCircle2, Container, Network, Play, RefreshCw, ShieldCheck, Server, Trash2 } from 'lucide-react';
import { t } from '@/i18n';
import { useApiQuery, refreshAll } from '@/lib/query';
import { post } from '@/lib/api';
import { notify } from '@/lib/notify';
import { Page, PageHeader, ErrorState } from '@/components/common';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ContainerLogsViewer } from '@/components/docker/container-logs-viewer';

type Iface = { id?: number; iface: string; address?: string; up?: boolean };
type Profile = {
  id: string; name: string; interfaceName: string; subnet: string; gateway: string;
  bridgeName: string; networkName: string; table: number; priority: number;
  configured: boolean; setupAt?: number | null; lastError?: string | null;
};
type HostProfile = {
  id: string; name: string; interfaceName: string; subnet: string; bridgeName: string;
  networkName: string; table: number | string; priority: number; configured: boolean; imported: true;
};
type Container = { ID?: string; Names?: string; Image?: string; Status?: string };
type HoneyInterface = { name: string; up: boolean; configured: boolean; managed: boolean; deletable: boolean; profileCount: number; profiles: { id: string; name: string; networkName: string }[]; peerCount: number | null };

export default function HoneyRoutingPage({ query }: PageProps) {
  const data = useApiQuery<{ profiles: Profile[]; hostProfiles: HostProfile[]; host: { linux: boolean; mock: boolean; dockerSocket: boolean } }>('/api/honey-routing');
  const ifaces = useApiQuery<Iface[]>('/api/interfaces');
  const inventory = useApiQuery<{ interfaces: HoneyInterface[] }>('/api/honey-routing/inventory');
  const watchdog = useApiQuery<{ interfaces: { name: string }[] }>('/api/watchdog/status');
  const availableIfaces: Iface[] = Array.from(new Map([
    ...(ifaces.data || []),
    ...(watchdog.data?.interfaces || []).map((x) => ({ iface: x.name })),
  ].map((x) => [x.iface, x])).values());
  const [profile, setProfile] = useState(() => {
    const interfaceName = String(query.iface || '');
    const match = /r(\\d+)$/i.exec(interfaceName);
    const routerNo = match ? Math.max(1, Math.min(250, Number(match[1]))) : 173;
    return {
      name: interfaceName ? 'Honey-R' + routerNo : 'Honey-R3',
      interfaceName,
      subnet: '172.30.' + routerNo + '.0/24',
      gateway: '172.30.' + routerNo + '.1',
      bridgeName: 'br-honey-r' + routerNo,
      networkName: 'honey-r' + routerNo,
      table: String(20000 + routerNo),
    };
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [dynamicBusy, setDynamicBusy] = useState<string | null>(null);
  const [dynamicOutput, setDynamicOutput] = useState('');
  const [routingActionBusy, setRoutingActionBusy] = useState<string | null>(null);
  const [routingActionOutput, setRoutingActionOutput] = useState<{ profileId: string; output: string } | null>(null);
  const [dynamicInterface, setDynamicInterface] = useState('wg-honey-r1');
  const [routerNumber, setRouterNumber] = useState('1');
  const [peerServer, setPeerServer] = useState('');
  const [peerLabel, setPeerLabel] = useState('Honey Router');
  const [createdPeer, setCreatedPeer] = useState<{ iface: string; publicKey: string; address: string; config: string } | null>(null);
  const [selected, setSelected] = useState('');
  const [containerOutput, setContainerOutput] = useState('');
  const [containerLogTarget, setContainerLogTarget] = useState<Container | null>(null);
  const [containerLogError, setContainerLogError] = useState<string | null>(null);
  const [containerLogLoading, setContainerLogLoading] = useState(false);
  const [container, setContainer] = useState({ name: 'honey-r1', image: 'honeygain/honeygain', email: '', password: '', deviceName: 'honeyr1test2', restartPolicy: 'no', env: '', command: '[]' });
  const profiles = data.data?.profiles || [];
  const active = profiles.find((p) => p.id === selected && p.configured) || profiles.find((p) => p.configured);
  const containers = useApiQuery<Container[]>(active ? '/api/honey-routing/profiles/' + active.id + '/containers' : null, { enabled: !!active?.configured, refetchInterval: 10000 });

  const runDynamicAction = async (action: 'preflight' | 'dry-run' | 'watchdog' | 'fix') => {
    setDynamicBusy(action);
    setDynamicOutput('');
    try {
      const result = await post<{ output: string }>('/api/honey-routing/dynamic/' + action, action === 'fix' ? { interfaceName: dynamicInterface } : {});
      setDynamicOutput(result.output || 'Completed with no output.');
      notify.success(t('Honey watchdog command completed'));
    } catch (err) {
      setDynamicOutput(err instanceof Error ? err.message : String(err));
      notify.error(err);
    } finally { setDynamicBusy(null); }
  };

  const createHoneyServer = async () => {
    const n = Number(routerNumber);
    if (!Number.isInteger(n) || n < 1 || n > 85) {
      notify.error(t('Router number must be between 1 and 85'));
      return;
    }
    setBusy('create-honey-server');
    try {
      const result = await post<{ name: string; address: string; listenPort: number; serverPublicKey: string; nextStep: string }>('/api/honey-peers/servers', { routerNumber: n });
      await refreshAll();
      notify.success(t('Created {iface} on UDP {port}', { iface: result.name, port: result.listenPort }));
      setDynamicOutput(result.name + '\\nAddress: ' + result.address + '\\nUDP: ' + result.listenPort + '\\nServer public key: ' + result.serverPublicKey + '\\n\\n' + result.nextStep);
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };

  const createHoneyPeer = async () => {
    const iface = peerServer || inventory.data?.interfaces.find((x) => x.deletable && x.up)?.name || '';
    if (!iface) {
      notify.error(t('Start or create a Honey server first'));
      return;
    }
    if (!peerLabel.trim()) {
      notify.error(t('Router client name is required'));
      return;
    }
    setBusy('create-honey-peer');
    try {
      const result = await post<{ publicKey: string; name: string; address: string; config: string }>('/api/honey-peers/' + encodeURIComponent(iface), {
        name: peerLabel.trim(), clientAllowedIps: '0.0.0.0/0',
      });
      setPeerServer(iface);
      setCreatedPeer({ iface, publicKey: result.publicKey, address: result.address, config: result.config });
      notify.success(t('Honey router peer created'));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };

  const fixServerAllowedIps = async (server: HoneyInterface) => {
    setDynamicBusy('allowed-ips');
    setDynamicOutput('');
    try {
      const result = await post<{ output: string }>('/api/honey-routing/dynamic/fix-allowed-ips', { interfaceName: server.name });
      setDynamicOutput(result.output || t('Completed with no output.'));
      await refreshAll();
      notify.success(t('Honey router peer AllowedIPs fixed'));
    } catch (err) {
      setDynamicOutput(err instanceof Error ? err.message : String(err));
      notify.error(err);
    } finally { setDynamicBusy(null); }
  };

  const fixProfileAllowedIps = async (p: Profile) => {
    setRoutingActionBusy(p.id + ':allowed-ips');
    setRoutingActionOutput(null);
    try {
      const result = await post<{ output: string }>('/api/honey-routing/dynamic/fix-allowed-ips', { interfaceName: p.interfaceName });
      setRoutingActionOutput({ profileId: p.id, output: result.output || t('Completed with no output.') });
      await refreshAll();
      notify.success(t('Honey router peer AllowedIPs fixed'));
    } catch (err) {
      setRoutingActionOutput({ profileId: p.id, output: err instanceof Error ? err.message : String(err) });
      notify.error(err);
    } finally { setRoutingActionBusy(null); }
  };

  const checkProfileIp = async (p: Profile) => {
    setRoutingActionBusy(p.id + ':check-ip');
    setRoutingActionOutput(null);
    try {
      const result = await post<{ output: string }>('/api/honey-routing/profiles/' + encodeURIComponent(p.id) + '/check-ip');
      setRoutingActionOutput({ profileId: p.id, output: result.output || t('Completed with no output.') });
      notify.success(t('Public IP check completed'));
    } catch (err) {
      setRoutingActionOutput({ profileId: p.id, output: err instanceof Error ? err.message : String(err) });
      notify.error(err);
    } finally { setRoutingActionBusy(null); }
  };

  const deleteHostProfile = async (p: HostProfile) => {
    const message = t('Remove live routing profile {network}? This removes its policy rules, routes, firewall rules and empty Docker network. WireGuard server interface remains.', { network: p.networkName });
    if (!window.confirm(message)) return;
    setBusy('host-profile-' + p.id);
    try {
      await post('/api/honey-routing/host-profiles/' + encodeURIComponent(p.id) + '/delete');
      await refreshAll();
      notify.success(t('Live routing profile removed'));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };

  const deleteProfile = async (p: Profile) => {
    const message = `Delete routing profile "${p.name}"? This removes its policy-routing rules, firewall rules and Docker network. Any Docker containers attached to this profile will also be force-removed.`;
    if (!window.confirm(message)) return;
    setBusy('delete-profile-' + p.id);
    try {
      await post('/api/honey-routing/profiles/' + p.id + '/delete', { removeContainers: true });
      if (selected === p.id) setSelected('');
      await refreshAll();
      notify.success(t('Routing profile and associated routing rules removed'));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const deleteHoneyServer = async (server: HoneyInterface) => {
    const profileNames = server.profiles.map((p) => p.name).join(', ') || 'none';
    const message = `Delete old WireGuard server ${server.name}?\n\nAttached routing profiles: ${profileNames}\n\nThis will stop and disable wg-quick, remove its config and attached profile firewall/routing/Docker resources. Docker containers on those profiles will be force-removed. A private config backup will be kept on the VPS.`;
    if (!window.confirm(message)) return;
    setBusy('delete-interface-' + server.name);
    try {
      await post('/api/honey-routing/interfaces/' + encodeURIComponent(server.name) + '/delete', { removeProfiles: true, removeContainers: true });
      await refreshAll();
      notify.success(t('WireGuard Honey server and attached routing profiles removed'));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };

  const createProfile = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('profile');
    try {
      const table = Number(profile.table);
      const result = await post<Profile>('/api/honey-routing/profiles', { ...profile, table, priority: 10000 + ((table % 8000) * 2) });
      setSelected(result.id);
      await refreshAll();
      notify.success(t('Routing profile created'));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const setup = async (p: Profile) => {
    setBusy(p.id);
    try {
      await post('/api/honey-routing/profiles/' + p.id + '/setup');
      setSelected(p.id);
      await refreshAll();
      notify.success(t('Firewall and routing setup completed'));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const refreshContainerLogs = async () => {
    if (!active || !containerLogTarget?.ID) return;
    setContainerLogLoading(true);
    setContainerLogError(null);
    try {
      const result = await post<{ output?: string }>('/api/honey-routing/profiles/' + active.id + '/containers/' + containerLogTarget.ID + '/action', { action: 'logs' });
      setContainerOutput(result.output || '');
    } catch (err) {
      setContainerLogError(err instanceof Error ? err.message : String(err));
    } finally { setContainerLogLoading(false); }
  };
  const containerAction = async (c: Container, action: 'start' | 'stop' | 'restart' | 'remove' | 'logs') => {
    if (!active || !c.ID) return;
    if (action === 'remove' && !window.confirm(t('Remove this Docker container?'))) return;
    if (action === 'logs') {
      setContainerLogTarget(c);
      setContainerOutput('');
      setContainerLogError(null);
      setContainerLogLoading(true);
      setBusy('container-' + c.ID + ':' + action);
      try {
        const result = await post<{ output?: string }>('/api/honey-routing/profiles/' + active.id + '/containers/' + c.ID + '/action', { action });
        setContainerOutput(result.output || '');
      } catch (err) { setContainerLogError(err instanceof Error ? err.message : String(err)); }
      finally { setContainerLogLoading(false); setBusy(null); }
      return;
    }
    setBusy('container-' + c.ID + ':' + action);
    try {
      await post('/api/honey-routing/profiles/' + active.id + '/containers/' + c.ID + '/action', { action });
      setContainerOutput('');
      setContainerLogTarget(null);
      notify.success(t('Container action completed: {action}', { action }));
      await containers.refetch();
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const createContainer = async (e: FormEvent) => {
    e.preventDefault();
    if (!active) return;
    setBusy('docker');
    try {
      let command: unknown;
      try { command = JSON.parse(container.command || '[]'); } catch { throw new Error(t('Command must be a valid JSON array')); }
      if (!Array.isArray(command) || command.some((x) => typeof x !== 'string')) throw new Error(t('Command must be a JSON array of strings'));
      const env = container.env.split('\n').map((x) => x.trim()).filter(Boolean);
      await post('/api/honey-routing/profiles/' + active.id + '/containers', {
        name: container.name, image: container.image, email: container.email, password: container.password, deviceName: container.deviceName, restartPolicy: container.restartPolicy, env, command,
      });
      await containers.refetch();
      setContainer({ ...container, password: '' });
      notify.success(t('Docker container created on {network}', { network: active.networkName }));
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const field = (label: string, value: string, change: (v: string) => void, placeholder?: string) => (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <Input value={value} onChange={(e) => change(e.target.value)} placeholder={placeholder} required />
    </label>
  );

  if (data.error) return <Page><ErrorState error={data.error} onRetry={() => data.refetch()} /></Page>;
  return (
    <Page>
      <PageHeader title={t('Docker Routing')} description={t('Create a routing profile for each WireGuard router, apply firewall rules, then attach Docker containers to its network.')} />
      <Card className="gap-4 p-5 shadow-card">
        <div>
          <h2 className="font-semibold">{t('Honey dynamic watchdog')}</h2>
          <p className="text-sm text-muted-foreground">{t('Run Preflight, repair and start one Honey interface, audit routing, or repair configured Honey tunnels. The repair action backs up and fixes only the selected wg-honey-rN; it never touches wg0.')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs">
            <span>{t('Honey interface to repair')}</span>
            <select className="h-9 min-w-44 rounded-md border bg-background px-3 text-sm" value={dynamicInterface} onChange={(e) => setDynamicInterface(e.target.value)}>
              {(inventory.data?.interfaces || []).filter((x) => x.deletable).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </label>
          <Button size="sm" variant="outline" disabled={!!dynamicBusy} loading={dynamicBusy === 'preflight'} onClick={() => runDynamicAction('preflight')}>{t('Preflight')}</Button>
          <Button size="sm" disabled={!!dynamicBusy || !dynamicInterface} loading={dynamicBusy === 'fix'} onClick={() => runDynamicAction('fix')}>{t('Fix config & start')}</Button>
          <Button size="sm" variant="outline" disabled={!!dynamicBusy} loading={dynamicBusy === 'dry-run'} onClick={() => runDynamicAction('dry-run')}>{t('Dry run')}</Button>
          <Button size="sm" variant="outline" disabled={!!dynamicBusy} loading={dynamicBusy === 'watchdog'} onClick={() => runDynamicAction('watchdog')}>{t('Run watchdog')}</Button>
        </div>
        {dynamicOutput && <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 text-xs">{dynamicOutput}</pre>}
      </Card>
      <Card className="gap-4 p-5 shadow-card">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-semibold">{t('Create Honey WireGuard server')}</h2>
            <p className="text-sm text-muted-foreground">{t('Creates wg-honey-rN with a server key, /30 tunnel address, UDP port, Table=off, and enables it at boot. Does not modify wg0.')}</p>
          </div>
          <div className="flex items-end gap-2">
            <label className="grid gap-1 text-xs"><span>{t('Router number')}</span><Input type="number" min="1" max="85" value={routerNumber} onChange={(e) => setRouterNumber(e.target.value)} className="w-24" /></label>
            <Button size="sm" loading={busy === 'create-honey-server'} disabled={!!busy} onClick={createHoneyServer}><Server className="size-4" />{t('Create Honey server')}</Button>
          </div>
        </div>
      </Card>
      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><Server className="size-4" /></span>
            <div><h2 className="font-semibold">{t('Existing WireGuard servers')}</h2><p className="text-sm text-muted-foreground">{t('Browse system WireGuard interfaces. Old wg-honey-rN servers can be removed here; managed interfaces such as wg0 are protected.')}</p></div>
          </div>
          <Button size="sm" variant="outline" onClick={() => inventory.refetch()}><RefreshCw className="size-3.5" />{t('Refresh')}</Button>
        </div>
        {inventory.error ? <ErrorState error={inventory.error} onRetry={() => inventory.refetch()} /> : !inventory.data?.interfaces.length ? (
          <p className="text-sm text-muted-foreground">{t('No system WireGuard interfaces found.')}</p>
        ) : (
          <div className="grid gap-2">
            {inventory.data.interfaces.map((server) => (
              <div key={server.name} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="font-mono">{server.name}</span>
                    <span className={server.up ? 'text-xs text-success' : 'text-xs text-muted-foreground'}>{server.up ? t('Up') : t('Down')}</span>
                    {server.managed && <span className="rounded border px-2 py-0.5 text-xs">{t('Managed by UI')}</span>}
                    {server.deletable && <span className="rounded border border-warning/40 bg-warning/5 px-2 py-0.5 text-xs">{t('Honey tunnel')}</span>}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {server.configured ? t('Config file found') : t('No config file')} · {server.peerCount === null ? t('Peer count unavailable') : t('{count} peers', { count: server.peerCount })} · {t('{count} routing profiles', { count: server.profileCount })}
                  </div>
                  {server.profiles.length > 0 && <div className="mt-1 text-xs text-muted-foreground">{server.profiles.map((p) => p.name + ' (' + p.networkName + ')').join(' · ')}</div>}
                </div>
                {server.deletable && server.up && <Button size="sm" variant="outline" disabled={!!dynamicBusy || !!busy} loading={dynamicBusy === 'allowed-ips'} onClick={() => fixServerAllowedIps(server)}>
                  <ShieldCheck className="size-3.5" />{t('Fix router peer AllowedIPs')}
                </Button>}
                <Button size="sm" variant="destructive" disabled={!server.deletable || server.managed || !server.configured} loading={busy === 'delete-interface-' + server.name} onClick={() => deleteHoneyServer(server)}>
                  <Trash2 className="size-3.5" />{t('Delete old server')}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card className="gap-4 p-5 shadow-card">
        <div>
          <h2 className="font-semibold">{t('Create Honey router peer')}</h2>
          <p className="text-sm text-muted-foreground">{t('Creates the router peer on the selected Honey server and returns the client configuration and QR. Keep the generated config private.')}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Honey server')}</span>
            <select className="h-9 rounded-md border bg-background px-3 text-sm" value={peerServer} onChange={(e) => { setPeerServer(e.target.value); setCreatedPeer(null); }}>
              <option value="">{t('Select Honey server')}</option>
              {(inventory.data?.interfaces || []).filter((x) => x.deletable && x.up).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Router client name')}</span><Input value={peerLabel} onChange={(e) => setPeerLabel(e.target.value)} required /></label>
          <div className="flex items-end"><Button size="sm" loading={busy === 'create-honey-peer'} disabled={!!busy} onClick={createHoneyPeer}><Network className="size-4" />{t('Create router peer')}</Button></div>
        </div>
        {createdPeer && <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-[180px_1fr]">
          <div className="grid content-start gap-2">
            <img className="w-full rounded bg-white p-2" src={'/api/honey-peers/' + encodeURIComponent(createdPeer.iface) + '/qr.svg?publicKey=' + encodeURIComponent(createdPeer.publicKey)} alt={t('Honey router WireGuard QR')} />
            <p className="text-xs text-muted-foreground">{createdPeer.iface} · {createdPeer.address}</p>
          </div>
          <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Router WireGuard configuration')}</span><textarea className="min-h-56 rounded-md border bg-background p-3 font-mono text-xs" readOnly value={createdPeer.config} /></label>
        </div>}
      </Card>
      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center justify-between gap-3">
          <div><h2 className="font-semibold">{t('Existing live routing profiles')}</h2><p className="text-sm text-muted-foreground">{t('Scanned from Linux policy rules, routing tables and Docker networks, including profiles created outside this web UI.')}</p></div>
          <Button size="sm" variant="outline" onClick={() => data.refetch()}><RefreshCw className="size-3.5" />{t('Scan')}</Button>
        </div>
        {!data.data?.hostProfiles?.length ? <p className="text-sm text-muted-foreground">{t('No matching live Honeygain routing profiles found.')}</p> : (
          <div className="grid gap-2">
            {data.data.hostProfiles.map((p) => (
              <div key={p.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium"><span className="font-mono">{p.networkName}</span><span className="text-xs text-success">{t('Live')}</span></div>
                  <div className="mt-1 text-xs text-muted-foreground">{p.interfaceName} · {p.subnet} · bridge {p.bridgeName} · table {p.table} · rule {p.priority}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{t('Deletes only this profile routing and its empty Docker network. WireGuard interface is kept.')}</p>
                </div>
                <Button size="sm" variant="destructive" loading={busy === 'host-profile-' + p.id} onClick={() => deleteHostProfile(p)}><Trash2 className="size-3.5" />{t('Delete routing profile')}</Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {data.data && (!data.data.host.linux || data.data.host.mock || !data.data.host.dockerSocket) && (
        <Card className="border-warning/40 bg-warning/5 p-4 text-sm">
          <div className="font-semibold">{t('Host integration requirements')}</div>
          <p className="mt-1 text-muted-foreground">{!data.data.host.linux ? t('This feature requires Linux.') : data.data.host.mock ? t('Routing is disabled in demo/mock mode.') : t('Docker socket is not visible. Run the app on the VPS with Docker access and host network capabilities.')}</p>
        </Card>
      )}

      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><Network className="size-4" /></span>
          <div><h2 className="font-semibold">{t('1. Create routing profile')}</h2><p className="text-sm text-muted-foreground">{t('Choose the existing WireGuard interface and assign a dedicated Docker subnet and routing table.')}</p></div>
        </div>
        <form onSubmit={createProfile} className="grid gap-3 sm:grid-cols-2">
          {field(t('Profile name'), profile.name, (v) => setProfile({ ...profile, name: v }))}
          <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('WireGuard interface')}</span>
            <select className="h-9 rounded-md border bg-background px-3 text-sm" value={profile.interfaceName} onChange={(e) => setProfile({ ...profile, interfaceName: e.target.value })} required>
              <option value="">{t('Select interface')}</option>
              {availableIfaces.map((i) => <option key={i.iface} value={i.iface}>{i.iface} {i.address ? '(' + i.address + ')' : ''}</option>)}
            </select>
          </label>
          {field(t('Docker subnet (IPv4 CIDR)'), profile.subnet, (v) => setProfile({ ...profile, subnet: v }))}
          {field(t('Docker gateway'), profile.gateway, (v) => setProfile({ ...profile, gateway: v }))}
          {field(t('Linux bridge'), profile.bridgeName, (v) => setProfile({ ...profile, bridgeName: v }))}
          {field(t('Docker network name'), profile.networkName, (v) => setProfile({ ...profile, networkName: v }))}
          {field(t('Routing table ID'), profile.table, (v) => setProfile({ ...profile, table: v }))}
          <div className="flex items-end"><Button type="submit" loading={busy === 'profile'} disabled={!ifaces.data?.length}><ArrowRightLeft />{t('Create profile')}</Button></div>
        </form>
      </Card>

      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><ShieldCheck className="size-4" /></span>
          <div><h2 className="font-semibold">{t('2. Setup firewall and routing')}</h2><p className="text-sm text-muted-foreground">{t('Creates the Docker bridge and policy routes, forwarding and NAT rules, with a guard against falling back to the VPS WAN. Safe to run again.')}</p></div>
        </div>
        <p className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-muted-foreground">{t('Before setup: set Table=off on the WireGuard interface and ensure its router peer AllowedIPs includes 0.0.0.0/0. This keeps wg-quick from changing the main routing table.')}</p>
        {!profiles.length ? <p className="text-sm text-muted-foreground">{t('Create a profile first.')}</p> : (
          <div className="grid gap-3">
            {profiles.map((p) => (
              <div key={p.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">{p.name}{p.configured ? <span className="inline-flex items-center gap-1 text-xs text-success"><CheckCircle2 className="size-3.5" />{t('Configured')}</span> : <span className="text-xs text-muted-foreground">{t('Not configured')}</span>}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{p.interfaceName} · {p.subnet} · table {p.table} · {p.networkName}</div>
                  {p.lastError && <p className="mt-1 text-xs text-destructive">{p.lastError}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant={p.configured ? 'outline' : 'default'} disabled={!!busy || !!routingActionBusy} loading={busy === p.id} onClick={() => setup(p)}><Play className="size-4" />{p.configured ? t('Re-apply setup') : t('Setup Firewall/Routing')}</Button>
                  {/^wg-honey-r[1-9][0-9]{0,2}$/.test(p.interfaceName) && <Button size="sm" variant="outline" disabled={!!busy || !!routingActionBusy} loading={routingActionBusy === p.id + ':allowed-ips'} onClick={() => fixProfileAllowedIps(p)}><ShieldCheck className="size-3.5" />{t('Fix router peer AllowedIPs')}</Button>}
                  <Button size="sm" variant="outline" disabled={!p.configured || !!busy || !!routingActionBusy} loading={routingActionBusy === p.id + ':check-ip'} onClick={() => checkProfileIp(p)}><Network className="size-3.5" />{t('Check public IP')}</Button>
                  <Button size="sm" variant="destructive" disabled={!!busy || !!routingActionBusy} loading={busy === 'delete-profile-' + p.id} onClick={() => deleteProfile(p)}><Trash2 className="size-3.5" />{t('Delete profile')}</Button>
                </div>
                {routingActionOutput?.profileId === p.id && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 text-xs">{routingActionOutput.output}</pre>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><Container className="size-4" /></span>
          <div><h2 className="font-semibold">{t('3. Create Docker container')}</h2><p className="text-sm text-muted-foreground">{t('Container is attached to the selected profile network and routed through its WireGuard interface.')}</p></div>
        </div>
        {!profiles.some((p) => p.configured) ? <p className="text-sm text-muted-foreground">{t('Setup a routing profile first. Docker creation is locked until setup succeeds.')}</p> : (
          <>
            <label className="grid max-w-xl gap-1.5 text-sm"><span className="font-medium">{t('Routing profile')}</span>
              <select className="h-9 rounded-md border bg-background px-3 text-sm" value={active?.id || ''} onChange={(e) => setSelected(e.target.value)}>
                {profiles.filter((p) => p.configured).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.networkName}</option>)}
              </select>
            </label>
            <form onSubmit={createContainer} className="grid gap-3 sm:grid-cols-2">
              {field(t('Container name'), container.name, (v) => setContainer({ ...container, name: v }))}
              {field(t('Docker image'), container.image, (v) => setContainer({ ...container, image: v }))}
              <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Honeygain email')}</span><Input type="email" autoComplete="username" value={container.email} onChange={(e) => setContainer({ ...container, email: e.target.value })} placeholder={t('Account email')} required={container.image.toLowerCase().includes('honeygain')} /></label>
              <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Honeygain password')}</span><Input type="password" autoComplete="current-password" value={container.password} onChange={(e) => setContainer({ ...container, password: e.target.value })} placeholder={t('Account password')} required={container.image.toLowerCase().includes('honeygain')} /></label>
              <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Honeygain device name')}</span><Input value={container.deviceName} onChange={(e) => setContainer({ ...container, deviceName: e.target.value })} placeholder="honeyr1test2" maxLength={64} required={container.image.toLowerCase().includes('honeygain')} /><span className="text-xs text-muted-foreground">{t('Use a unique device name with letters, numbers, dot, underscore or hyphen. Default is a tested alternative to the previous honey-r1 UID error.')}</span></label>
              <label className="grid gap-1.5 text-sm"><span className="font-medium">{t('Restart policy')}</span><select className="h-9 rounded-md border bg-background px-3 text-sm" value={container.restartPolicy} onChange={(e) => setContainer({ ...container, restartPolicy: e.target.value })}><option value="no">no</option><option value="unless-stopped">unless-stopped</option><option value="always">always</option><option value="on-failure">on-failure</option></select><span className="text-xs text-muted-foreground">{t('Recommended: no during first authorisation test. Change to unless-stopped after the service is connected.')}</span></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2"><span className="font-medium">{t('Extra environment variables (one KEY=VALUE per line)')}</span><textarea className="min-h-20 rounded-md border bg-background p-3 font-mono text-xs" value={container.env} onChange={(e) => setContainer({ ...container, env: e.target.value })} placeholder={'OPTION=value'} /></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2"><span className="font-medium">{t('Command arguments (JSON array)')}</span><textarea className="min-h-20 rounded-md border bg-background p-3 font-mono text-xs" value={container.command} onChange={(e) => setContainer({ ...container, command: e.target.value })} /></label>
              <p className="text-xs text-muted-foreground sm:col-span-2">{t('Honeygain arguments are generated automatically, including -tou-accept, -email, -pass and -device. Docker administrators can inspect command arguments and credentials; use only on a trusted VPS.')}</p>
              <div className="sm:col-span-2"><Button type="submit" loading={busy === 'docker'}><Container />{t('Create Docker')}</Button></div>
            </form>
            <div className="border-t pt-3">
              <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">{t('Containers on this routing profile')}</h3><Button size="sm" variant="ghost" onClick={() => containers.refetch()}><RefreshCw className="size-3.5" />{t('Refresh')}</Button></div>
              {containers.data?.length ? <div className="grid gap-2">{containers.data.map((c) => <div key={c.ID || c.Names} className="grid gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{c.Names}</span><span className="text-muted-foreground">{c.Image} · {c.Status}</span></div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'container-' + c.ID + ':start'} onClick={() => containerAction(c, 'start')}>{t('Start')}</Button>
                  <Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'container-' + c.ID + ':stop'} onClick={() => containerAction(c, 'stop')}>{t('Stop')}</Button>
                  <Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'container-' + c.ID + ':restart'} onClick={() => containerAction(c, 'restart')}>{t('Restart')}</Button>
                  <Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'container-' + c.ID + ':logs'} onClick={() => containerAction(c, 'logs')}>{t('Logs')}</Button>
                  <Button size="sm" variant="destructive" disabled={!!busy} loading={busy === 'container-' + c.ID + ':remove'} onClick={() => containerAction(c, 'remove')}><Trash2 className="size-3" />{t('Remove')}</Button>
                </div>
              </div>)}</div> : <p className="text-xs text-muted-foreground">{t('No containers created from this profile yet.')}</p>}
              {containerLogTarget && <div className="mt-3 rounded-md border p-3">
                <ContainerLogsViewer
                  title={t('Container logs') + ' · ' + (containerLogTarget.Names || containerLogTarget.ID || '')}
                  description={t('Latest 200 lines with container diagnostics.')}
                  content={containerOutput}
                  loading={containerLogLoading}
                  error={containerLogError}
                  onRefresh={refreshContainerLogs}
                />
              </div>}
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}
