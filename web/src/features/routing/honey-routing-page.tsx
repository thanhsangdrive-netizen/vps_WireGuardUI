import { useState, type FormEvent } from 'react';
import { ArrowRightLeft, CheckCircle2, Container, Network, Play, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { t } from '@/i18n';
import { useApiQuery, refreshAll } from '@/lib/query';
import { post } from '@/lib/api';
import { notify } from '@/lib/notify';
import { Page, PageHeader, ErrorState } from '@/components/common';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Iface = { id: number; iface: string; address?: string; up?: boolean };
type Profile = {
  id: string; name: string; interfaceName: string; subnet: string; gateway?: string;
  bridgeName: string; networkName: string; table: number | string; priority: number;
  configured: boolean; setupAt?: number | null; lastError?: string | null; imported?: boolean;
};
type HostProfile = {
  id: string; name: string; interfaceName: string; subnet: string; bridgeName: string;
  networkName: string; table: number | string; priority: number; configured: boolean; imported: true;
};
type Container = { ID?: string; Names?: string; Image?: string; Status?: string };

export default function HoneyRoutingPage() {
  const data = useApiQuery<{ profiles: Profile[]; hostProfiles: HostProfile[]; host: { linux: boolean; mock: boolean; dockerSocket: boolean } }>('/api/honey-routing');
  const ifaces = useApiQuery<Iface[]>('/api/interfaces');
  const [profile, setProfile] = useState({
    name: 'Honey-R3', interfaceName: '', subnet: '172.30.173.0/24', gateway: '172.30.173.1',
    bridgeName: 'br-honey-r3', networkName: 'honey-r3', table: '173',
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [container, setContainer] = useState({ name: 'honey-r3', image: 'honeygain/honeygain', email: '', password: '', env: '', command: '[]' });
  const profiles = data.data?.profiles || [];
  const active = profiles.find((p) => p.id === selected && p.configured) || profiles.find((p) => p.configured);
  const containers = useApiQuery<Container[]>(active ? '/api/honey-routing/profiles/' + active.id + '/containers' : null, { enabled: !!active?.configured, refetchInterval: 10000 });

  const deleteHostProfile = async (p: HostProfile) => {
    const ok = window.confirm(t('Remove firewall and policy-routing profile for {network}? This does not remove the WireGuard server interface. Docker network must be empty.', { network: p.networkName }));
    if (!ok) return;
    setBusy(p.id);
    try {
      await post('/api/honey-routing/host-profiles/' + encodeURIComponent(p.id) + '/delete');
      await refreshAll();
      notify.success(t('Live routing profile removed'));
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
        name: container.name, image: container.image, email: container.email, password: container.password, env, command,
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
      {data.data && (!data.data.host.linux || data.data.host.mock || !data.data.host.dockerSocket) && (
        <Card className="border-warning/40 bg-warning/5 p-4 text-sm">
          <div className="font-semibold">{t('Host integration requirements')}</div>
          <p className="mt-1 text-muted-foreground">{!data.data.host.linux ? t('This feature requires Linux.') : data.data.host.mock ? t('Routing is disabled in demo/mock mode.') : t('Docker socket is not visible. Run the app on the VPS with Docker access and host network capabilities.')}</p>
        </Card>
      )}

      <Card className="gap-4 p-5 shadow-card">
        <div className="flex items-center justify-between gap-3">
          <div><h2 className="font-semibold">{t('Existing live routing profiles')}</h2><p className="text-sm text-muted-foreground">{t('Scanned from Linux policy rules, routing tables and Docker networks. These profiles may have been created outside this UI.')}</p></div>
          <Button variant="outline" onClick={() => data.refetch()}><RefreshCw className="size-4" />{t('Scan')}</Button>
        </div>
        {!data.data?.hostProfiles?.length ? <p className="text-sm text-muted-foreground">{t('No matching live Honeygain routing profiles found.')}</p> : (
          <div className="grid gap-3">
            {data.data.hostProfiles.map((p) => (
              <div key={p.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">{p.networkName}<span className="text-xs text-success">{t('Live')}</span></div>
                  <div className="mt-1 text-xs text-muted-foreground">{p.interfaceName} · {p.subnet} · bridge {p.bridgeName} · table {p.table} · rule {p.priority}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{t('Removes this profile’s policy rule, routes, matching firewall rules and empty Docker network. WireGuard interface remains.')}</p>
                </div>
                <Button variant="outline" loading={busy === p.id} onClick={() => deleteHostProfile(p)}><Trash2 className="size-4" />{t('Delete routing profile')}</Button>
              </div>
            ))}
          </div>
        )}
      </Card>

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
              {(ifaces.data || []).map((i) => <option key={i.id} value={i.iface}>{i.iface} {i.address ? '(' + i.address + ')' : ''}</option>)}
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
                <Button variant={p.configured ? 'outline' : 'default'} loading={busy === p.id} onClick={() => setup(p)}><Play className="size-4" />{p.configured ? t('Re-apply setup') : t('Setup Firewall/Routing')}</Button>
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
              <label className="grid gap-1.5 text-sm sm:col-span-2"><span className="font-medium">{t('Extra environment variables (one KEY=VALUE per line)')}</span><textarea className="min-h-20 rounded-md border bg-background p-3 font-mono text-xs" value={container.env} onChange={(e) => setContainer({ ...container, env: e.target.value })} placeholder={'OPTION=value'} /></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2"><span className="font-medium">{t('Command arguments (JSON array)')}</span><textarea className="min-h-20 rounded-md border bg-background p-3 font-mono text-xs" value={container.command} onChange={(e) => setContainer({ ...container, command: e.target.value })} /></label>
              <p className="text-xs text-muted-foreground sm:col-span-2">{t('For Honeygain, email and password are passed to its container command. Docker administrators can inspect container configuration; use this only on a trusted VPS.')}</p>
              <div className="sm:col-span-2"><Button type="submit" loading={busy === 'docker'}><Container />{t('Create Docker')}</Button></div>
            </form>
            <div className="border-t pt-3">
              <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">{t('Containers on this routing profile')}</h3><Button size="sm" variant="ghost" onClick={() => containers.refetch()}><RefreshCw className="size-3.5" />{t('Refresh')}</Button></div>
              {containers.data?.length ? <div className="grid gap-2">{containers.data.map((c) => <div key={c.ID || c.Names} className="flex flex-wrap justify-between gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs"><span className="font-medium">{c.Names}</span><span className="text-muted-foreground">{c.Image} · {c.Status}</span></div>)}</div> : <p className="text-xs text-muted-foreground">{t('No containers created from this profile yet.')}</p>}
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}
