import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRightLeft, CheckCircle2, Container, Network, Play, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { t } from '@/i18n';
import { useApiQuery, refreshAll } from '@/lib/query';
import { post } from '@/lib/api';
import { notify } from '@/lib/notify';
import { ErrorState } from '@/components/common';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Iface = { id?: number; iface: string; address?: string; up?: boolean };
export type RoutingProfile = {
  id: string;
  name: string;
  interfaceName: string;
  subnet: string;
  gateway: string;
  bridgeName: string;
  networkName: string;
  table: number;
  priority: number;
  configured: boolean;
  setupAt?: number | null;
  lastError?: string | null;
};
type HostProfile = {
  id: string;
  name: string;
  interfaceName: string;
  subnet: string;
  bridgeName: string;
  networkName: string;
  table: number | string;
  priority: number;
  configured: boolean;
  imported: true;
};

export function profileDefaultsForInterface(interfaceName: string) {
  const match = /r(\d+)$/i.exec(interfaceName);
  const routerNo = match ? Math.max(1, Math.min(250, Number(match[1]))) : 1;
  const octet = routerNo <= 85 ? 170 + routerNo : routerNo;
  return {
    name: 'Honey-R' + routerNo,
    interfaceName,
    subnet: '172.30.' + octet + '.0/24',
    gateway: '172.30.' + octet + '.1',
    bridgeName: 'br-honey-r' + routerNo,
    networkName: 'honey-r' + routerNo,
    table: String(20000 + octet),
  };
}

export function DockerRoutingTab({
  initialIface = '',
  onCreateContainerForProfile,
  onChanged,
}: {
  initialIface?: string;
  onCreateContainerForProfile: (profile: RoutingProfile) => void;
  onChanged?: () => void;
}) {
  const data = useApiQuery<{
    profiles: RoutingProfile[];
    hostProfiles: HostProfile[];
    host: { linux: boolean; mock: boolean; dockerSocket: boolean };
  }>('/api/honey-routing');
  const ifaces = useApiQuery<Iface[]>('/api/interfaces');
  const inventory = useApiQuery<{ interfaces: { name: string }[] }>('/api/honey-routing/inventory');
  const watchdog = useApiQuery<{ interfaces: { name: string }[] }>('/api/watchdog/status');

  const availableIfaces: Iface[] = Array.from(new Map([
    ...(ifaces.data || []),
    ...(inventory.data?.interfaces || []).map((x) => ({ iface: x.name })),
    ...(watchdog.data?.interfaces || []).map((x) => ({ iface: x.name })),
  ].map((x) => [x.iface, x])).values());

  const [profile, setProfile] = useState(() => profileDefaultsForInterface(initialIface));
  const [busy, setBusy] = useState<string | null>(null);
  const [actionOutput, setActionOutput] = useState<{ profileId: string; output: string } | null>(null);

  useEffect(() => {
    if (initialIface) setProfile(profileDefaultsForInterface(initialIface));
  }, [initialIface]);

  const profiles = data.data?.profiles || [];
  const hostProfiles = data.data?.hostProfiles || [];

  const syncAll = async () => {
    await refreshAll();
    onChanged?.();
  };

  const createProfile = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('create-profile');
    try {
      const table = Number(profile.table);
      await post<RoutingProfile>('/api/honey-routing/profiles', {
        ...profile,
        table,
        priority: 10000 + ((table % 8000) * 2),
      });
      await syncAll();
      notify.success(t('Routing profile created'));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const setup = async (p: RoutingProfile) => {
    setBusy('setup:' + p.id);
    setActionOutput(null);
    try {
      await post('/api/honey-routing/profiles/' + encodeURIComponent(p.id) + '/setup');
      await syncAll();
      notify.success(t('Firewall and routing setup completed'));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const checkIp = async (p: RoutingProfile) => {
    setBusy('check-ip:' + p.id);
    setActionOutput(null);
    try {
      const result = await post<{ output: string }>('/api/honey-routing/profiles/' + encodeURIComponent(p.id) + '/check-ip');
      setActionOutput({ profileId: p.id, output: result.output || t('Completed with no output.') });
      notify.success(t('Public IP check completed'));
    } catch (err) {
      setActionOutput({ profileId: p.id, output: err instanceof Error ? err.message : String(err) });
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const deleteProfile = async (p: RoutingProfile) => {
    const message = t('Delete routing profile "{name}"? This removes its policy-routing rules, firewall rules, Docker network and any attached containers.', { name: p.name });
    if (!window.confirm(message)) return;
    setBusy('delete:' + p.id);
    try {
      await post('/api/honey-routing/profiles/' + encodeURIComponent(p.id) + '/delete', { removeContainers: true });
      await syncAll();
      notify.success(t('Routing profile and associated routing rules removed'));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const deleteHostProfile = async (p: HostProfile) => {
    const message = t('Remove live routing profile {network}? This removes its policy rules, routes, firewall rules and empty Docker network. WireGuard server interface remains.', { network: p.networkName });
    if (!window.confirm(message)) return;
    setBusy('host:' + p.id);
    try {
      await post('/api/honey-routing/host-profiles/' + encodeURIComponent(p.id) + '/delete');
      await syncAll();
      notify.success(t('Live routing profile removed'));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const field = (label: string, value: string, change: (v: string) => void) => (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <Input value={value} onChange={(e) => change(e.target.value)} required />
    </label>
  );

  if (data.error) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;

  return (
    <div className="grid gap-4">
      {data.data && (!data.data.host.linux || data.data.host.mock || !data.data.host.dockerSocket) && (
        <Card className="border-warning/40 bg-warning/5 p-4 text-sm">
          <div className="font-semibold">{t('Host integration requirements')}</div>
          <p className="mt-1 text-muted-foreground">
            {!data.data.host.linux
              ? t('This feature requires Linux.')
              : data.data.host.mock
                ? t('Routing is disabled in demo/mock mode.')
                : t('Docker socket is not visible. Run the app on the VPS with Docker access and host network capabilities.')}
          </p>
        </Card>
      )}

      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><Network className="size-4" /></span>
          <div>
            <h2 className="font-semibold">{t('Create routing profile')}</h2>
            <p className="text-sm text-muted-foreground">{t('Select a WireGuard interface (e.g. wg-honey-r1) to auto-fill its dedicated Docker network and policy routing table. Create new servers in Networks.')}</p>
          </div>
        </div>
        <form onSubmit={createProfile} className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">{t('WireGuard interface')}</span>
            <select
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={profile.interfaceName}
              onChange={(e) => {
                const iface = e.target.value;
                setProfile(/^wg-honey-r\d+$/i.test(iface) ? profileDefaultsForInterface(iface) : { ...profile, interfaceName: iface });
              }}
              required
            >
              <option value="">{t('Select interface')}</option>
              {availableIfaces.map((i) => (
                <option key={i.iface} value={i.iface}>{i.iface}{i.address ? ' (' + i.address + ')' : ''}</option>
              ))}
            </select>
          </label>
          {field(t('Profile name'), profile.name, (v) => setProfile({ ...profile, name: v }))}
          {field(t('Docker subnet (IPv4 CIDR)'), profile.subnet, (v) => setProfile({ ...profile, subnet: v }))}
          {field(t('Docker gateway'), profile.gateway, (v) => setProfile({ ...profile, gateway: v }))}
          {field(t('Linux bridge'), profile.bridgeName, (v) => setProfile({ ...profile, bridgeName: v }))}
          {field(t('Docker network name'), profile.networkName, (v) => setProfile({ ...profile, networkName: v }))}
          {field(t('Routing table ID'), profile.table, (v) => setProfile({ ...profile, table: v }))}
          <div className="flex items-end">
            <Button type="submit" loading={busy === 'create-profile'} disabled={!availableIfaces.length}>
              <ArrowRightLeft />{t('Create profile')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><ShieldCheck className="size-4" /></span>
            <div>
              <h2 className="font-semibold">{t('Routing profiles')}</h2>
              <p className="text-sm text-muted-foreground">{t('Apply policy routing and fail-closed firewall rules, verify the router public IP, then create containers on the profile network.')}</p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => data.refetch()}><RefreshCw className="size-3.5" />{t('Refresh')}</Button>
        </div>

        {!profiles.length ? (
          <p className="text-sm text-muted-foreground">{t('Create a profile first.')}</p>
        ) : (
          <div className="grid gap-3">
            {profiles.map((p) => (
              <div key={p.id} className="grid gap-3 rounded-lg border p-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      <span>{p.name}</span>
                      {p.configured ? (
                        <span className="inline-flex items-center gap-1 text-xs text-success"><CheckCircle2 className="size-3.5" />{t('Configured')}</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('Not configured')}</span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-xs text-muted-foreground">
                      {p.interfaceName} · {p.subnet} · {p.bridgeName} · table {p.table} · {p.networkName}
                    </div>
                    {p.lastError && <p className="mt-1 text-xs text-destructive">{p.lastError}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant={p.configured ? 'outline' : 'default'} disabled={!!busy} loading={busy === 'setup:' + p.id} onClick={() => setup(p)}>
                      <Play className="size-3.5" />{p.configured ? t('Re-apply setup') : t('Setup Firewall/Routing')}
                    </Button>
                    <Button size="sm" variant="outline" disabled={!p.configured || !!busy} loading={busy === 'check-ip:' + p.id} onClick={() => checkIp(p)}>
                      <Network className="size-3.5" />{t('Check public IP')}
                    </Button>
                    <Button size="sm" variant="outline" disabled={!p.configured || !!busy} onClick={() => onCreateContainerForProfile(p)}>
                      <Container className="size-3.5" />{t('Create container')}
                    </Button>
                    <Button size="sm" variant="destructive" disabled={!!busy} loading={busy === 'delete:' + p.id} onClick={() => deleteProfile(p)}>
                      <Trash2 className="size-3.5" />{t('Delete profile')}
                    </Button>
                  </div>
                </div>
                {actionOutput?.profileId === p.id && (
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 text-xs">{actionOutput.output}</pre>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {hostProfiles.length > 0 && (
        <Card className="gap-4 p-5 shadow-card">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{t('Existing live routing profiles')}</h2>
              <p className="text-sm text-muted-foreground">{t('Scanned from Linux policy rules, routing tables and Docker networks, including profiles created outside this web UI.')}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => data.refetch()}><RefreshCw className="size-3.5" />{t('Scan')}</Button>
          </div>
          <div className="grid gap-2">
            {hostProfiles.map((p) => (
              <div key={p.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="font-mono">{p.networkName}</span>
                    <span className="text-xs text-success">{t('Live')}</span>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {p.interfaceName} · {p.subnet} · bridge {p.bridgeName} · table {p.table} · rule {p.priority}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{t('Deletes only this profile routing and its empty Docker network. WireGuard interface is kept.')}</p>
                </div>
                <Button size="sm" variant="destructive" disabled={!!busy} loading={busy === 'host:' + p.id} onClick={() => deleteHostProfile(p)}>
                  <Trash2 className="size-3.5" />{t('Delete routing profile')}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
