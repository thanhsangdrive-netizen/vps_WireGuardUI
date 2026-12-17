import { useEffect, useMemo, useState } from 'react';
import type { PageProps } from '@/app/routes';
import {
  Activity, AlertTriangle, Container, Cpu, Plus, Boxes, Database, FileText, HardDrive, Image as ImageIcon,
  Network, Play, RefreshCw, RotateCw, Route, Search, Server, Square, Trash2,
} from 'lucide-react';
import { t } from '@/i18n';
import { setQuery } from '@/app/router';
import { useApiQuery, refreshAll } from '@/lib/query';
import { post } from '@/lib/api';
import { notify } from '@/lib/notify';
import { fmtBytes, fmtNum } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Page, PageHeader, ErrorState, PageLoading, StatCard } from '@/components/common';
import { ContainerLogsViewer } from '@/components/docker/container-logs-viewer';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { DockerRoutingTab, type RoutingProfile } from './routing-tab';

type ContainerRow = {
  id: string; name: string; image: string; command: string; created: string; status: string; state: string;
  ports: string; cpu: string; memory: string; memoryPercent: string; netIO: string; blockIO: string;
};
type Overview = {
  version: string;
  host: { name: string; os: string; architecture: string; kernel: string; storageDriver: string; memoryBytes: number; cpus: number; dockerRoot: string; containers: number; images: number };
  summary: { containers: number; running: number; stopped: number; images: number; networks: number; volumes: number };
};
type ImageRow = { id: string; repository: string; tag: string; size: string; sizeBytes: number; created: string; containers: string };
type NetworkRow = { id: string; name: string; driver: string; scope: string; created: string; labels: string };
type VolumeRow = { name: string; driver: string; mountpoint: string; scope: string; labels: string };
type Detail = {
  id: string; name: string; image: string; imageId: string; created: string;
  state: { status: string; running: boolean; paused: boolean; restarting: boolean; exitCode: number; startedAt: string; finishedAt: string; error: string };
  restartPolicy: string; networkMode: string; ports: Record<string, any>;
  networks: { name: string; ip: string; gateway: string; mac: string; aliases: string[] }[];
  mounts: { type: string; name: string; source: string; destination: string; mode: string; rw: boolean }[];
  labels: Record<string, string>; command: string[]; entrypoint: string[]; workingDir: string; user: string;
};
type TabKey = 'containers' | 'routing' | 'images' | 'networks' | 'volumes' | 'projects';
type ComposeProject = { name: string; status: string; configFiles: string };

const VALID_TABS = new Set<TabKey>(['containers', 'routing', 'images', 'networks', 'volumes', 'projects']);
const short = (v: string, n = 12) => v ? v.slice(0, n) : '-';
const stateTone = (state: string) => state === 'running' ? 'default' : state === 'exited' ? 'secondary' : 'outline';
const suggestDeviceName = (base: string) => {
  const clean = String(base || 'honey').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48) || 'honey';
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${clean}-${suffix}`;
};

function initialTab(query: Record<string, string>): TabKey {
  if (query.tab && VALID_TABS.has(query.tab as TabKey)) return query.tab as TabKey;
  if (query.iface) return 'routing';
  return 'containers';
}

export default function DockerPage({ query }: PageProps) {
  const [tab, setTab] = useState<TabKey>(() => initialTab(query));
  const [search, setSearch] = useState('');
  const [imageRef, setImageRef] = useState('');
  const [pulling, setPulling] = useState(false);

  // Unified create container dialog: regular container or routed (Honeygain / VPN profile) container
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<'standard' | 'routed'>('standard');
  const [newName, setNewName] = useState('');
  const [newImage, setNewImage] = useState('');
  const [hostPort, setHostPort] = useState('');
  const [containerPort, setContainerPort] = useState('');
  const [restartPolicy, setRestartPolicy] = useState('unless-stopped');
  const [routedProfileId, setRoutedProfileId] = useState('');
  const [routedEmail, setRoutedEmail] = useState('');
  const [routedPassword, setRoutedPassword] = useState('');
  const [routedDeviceName, setRoutedDeviceName] = useState('');
  const [routedEnv, setRoutedEnv] = useState('');
  const [routedCommand, setRoutedCommand] = useState('[]');
  const [creating, setCreating] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [logTarget, setLogTarget] = useState<ContainerRow | null>(null);
  const [detailTarget, setDetailTarget] = useState<ContainerRow | null>(null);

  const overview = useApiQuery<Overview>('/api/docker/overview', { refetchInterval: 20000 });
  const containersQ = useApiQuery<{ version: string; containers: ContainerRow[]; truncated?: boolean }>('/api/docker/containers', { refetchInterval: 10000 });
  const routingQ = useApiQuery<{ profiles: RoutingProfile[] }>('/api/honey-routing');
  const imagesQ = useApiQuery<{ images: ImageRow[] }>('/api/docker/images', { enabled: tab === 'images', refetchInterval: 30000 });
  const networksQ = useApiQuery<{ networks: NetworkRow[] }>('/api/docker/networks', { enabled: tab === 'networks', refetchInterval: 30000 });
  const volumesQ = useApiQuery<{ volumes: VolumeRow[] }>('/api/docker/volumes', { enabled: tab === 'volumes', refetchInterval: 30000 });
  const composeQ = useApiQuery<{ available: boolean; projects: ComposeProject[]; error?: string }>('/api/docker/compose', { enabled: tab === 'projects', refetchInterval: 30000 });
  const logsQ = useApiQuery<{ logs: string; tail: number }>(logTarget ? `/api/docker/containers/${encodeURIComponent(logTarget.id)}/logs?tail=500` : null, { enabled: !!logTarget });
  const detailQ = useApiQuery<Detail>(detailTarget ? `/api/docker/containers/${encodeURIComponent(detailTarget.id)}/inspect` : null, { enabled: !!detailTarget });

  useEffect(() => {
    const next = initialTab(query);
    if (query.tab || query.iface) setTab(next);
  }, [query.tab, query.iface]);

  const switchTab = (next: TabKey) => {
    setTab(next);
    setSearch('');
    setQuery({ tab: next === 'containers' ? null : next, iface: next === 'routing' ? (query.iface || null) : null });
  };

  const configuredProfiles = useMemo(
    () => (routingQ.data?.profiles || []).filter((p) => p.configured),
    [routingQ.data],
  );

  const openStandardCreate = () => {
    setCreateMode('standard');
    setNewName('');
    setNewImage('');
    setHostPort('');
    setContainerPort('');
    setRestartPolicy('unless-stopped');
    setCreateOpen(true);
  };

  const openRoutedCreate = (profile?: RoutingProfile) => {
    const target = profile || configuredProfiles[0];
    setCreateMode('routed');
    setRoutedProfileId(target?.id || '');
    const defaultName = target ? target.networkName : 'honey-r1';
    setNewName(defaultName);
    setNewImage('honeygain/honeygain');
    setRoutedDeviceName(suggestDeviceName(defaultName));
    setRestartPolicy('no');
    setRoutedPassword('');
    setRoutedEnv('');
    setRoutedCommand('[]');
    setCreateOpen(true);
  };

  const rows = containersQ.data?.containers || [];
  const filteredContainers = useMemo(() => rows.filter((c) => [c.name, c.image, c.id, c.status].some((v) => String(v || '').toLowerCase().includes(search.toLowerCase()))), [rows, search]);
  const filteredImages = useMemo(() => (imagesQ.data?.images || []).filter((i) => [i.repository, i.tag, i.id].some((v) => String(v || '').toLowerCase().includes(search.toLowerCase()))), [imagesQ.data, search]);
  const filteredNetworks = useMemo(() => (networksQ.data?.networks || []).filter((n) => [n.name, n.driver, n.id].some((v) => String(v || '').toLowerCase().includes(search.toLowerCase()))), [networksQ.data, search]);
  const filteredVolumes = useMemo(() => (volumesQ.data?.volumes || []).filter((v) => [v.name, v.driver, v.mountpoint].some((s) => String(s || '').toLowerCase().includes(search.toLowerCase()))), [volumesQ.data, search]);
  const filteredProjects = useMemo(() => (composeQ.data?.projects || []).filter((p) => [p.name, p.status, p.configFiles].some((s) => String(s || '').toLowerCase().includes(search.toLowerCase()))), [composeQ.data, search]);

  const refresh = async () => {
    await Promise.all([
      overview.refetch(),
      containersQ.refetch(),
      routingQ.refetch(),
      imagesQ.refetch(),
      networksQ.refetch(),
      volumesQ.refetch(),
      composeQ.refetch(),
    ]);
  };
  const mutate = async (kind: 'containers' | 'images' | 'networks' | 'volumes', id: string, action: string, label: string, warning?: string) => {
    if (warning && !window.confirm(warning)) return;
    const key = kind + ':' + id + ':' + action;
    setBusy(key);
    try {
      await post(`/api/docker/${kind}/${encodeURIComponent(id)}/action`, { action });
      notify.success(t('Docker action completed: {action}', { action: label }));
      await refresh();
      await refreshAll();
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const containerAction = (c: ContainerRow, action: 'start' | 'stop' | 'restart' | 'remove') => {
    const warning = action === 'remove'
      ? t('Permanently remove container "{name}"? Container writable-layer data will be lost. Named volumes and bind mounts are retained. This does not remove the image.', { name: c.name })
      : action === 'stop' ? t('Stop container "{name}"? Services inside it will become unavailable.', { name: c.name })
      : action === 'restart' ? t('Restart container "{name}"? Active connections may be interrupted.', { name: c.name }) : undefined;
    return mutate('containers', c.id, action, c.name + ' · ' + action, warning);
  };
  const createContainer = async () => {
    if (!newName.trim() || !newImage.trim()) {
      notify.error(t('Container name and image are required'));
      return;
    }
    setCreating(true);
    try {
      if (createMode === 'routed') {
        const target = configuredProfiles.find((p) => p.id === routedProfileId) || configuredProfiles[0];
        if (!target) {
          notify.error(t('Setup a routing profile first. Docker creation is locked until setup succeeds.'));
          return;
        }
        let command: unknown;
        try { command = JSON.parse(routedCommand || '[]'); } catch { throw new Error(t('Command must be a valid JSON array')); }
        if (!Array.isArray(command) || command.some((x) => typeof x !== 'string')) throw new Error(t('Command must be a JSON array of strings'));
        const env = routedEnv.split('\n').map((x) => x.trim()).filter(Boolean);
        await post('/api/honey-routing/profiles/' + encodeURIComponent(target.id) + '/containers', {
          name: newName.trim(),
          image: newImage.trim(),
          email: routedEmail,
          password: routedPassword,
          deviceName: routedDeviceName || newName.trim(),
          restartPolicy,
          env,
          command,
        });
        notify.success(t('Docker container created on {network}', { network: target.networkName }));
        setRoutedPassword('');
      } else {
        await post('/api/docker/containers/create', {
          name: newName.trim(), image: newImage.trim(), hostPort, containerPort, restart: restartPolicy,
        });
        notify.success(t('Container created: {name}', { name: newName.trim() }));
      }
      setCreateOpen(false);
      setNewName(''); setNewImage(''); setHostPort(''); setContainerPort('');
      await refresh();
      await refreshAll();
    } catch (err) { notify.error(err); }
    finally { setCreating(false); }
  };
  const composeAction = async (p: ComposeProject, action: 'up' | 'stop' | 'restart' | 'down') => {
    const warning = action === 'down'
      ? t('Bring down Compose project "{name}"? Its containers and project network will be removed, but named volumes are retained.', { name: p.name })
      : action === 'stop' ? t('Stop all services in Compose project "{name}"?', { name: p.name })
      : action === 'restart' ? t('Restart all services in Compose project "{name}"?', { name: p.name }) : undefined;
    if (warning && !window.confirm(warning)) return;
    const key = 'compose:' + p.name + ':' + action;
    setBusy(key);
    try {
      await post('/api/docker/compose/' + encodeURIComponent(p.name) + '/action', { action });
      notify.success(t('Compose project {name}: {action}', { name: p.name, action }));
      await refresh(); await refreshAll();
    } catch (err) { notify.error(err); }
    finally { setBusy(null); }
  };
  const pullImage = async () => {
    const ref = imageRef.trim();
    if (!ref) { notify.error(t('Enter an image name, for example nginx:alpine')); return; }
    setPulling(true);
    try {
      await post('/api/docker/images/pull', { image: ref });
      notify.success(t('Image pulled: {image}', { image: ref }));
      setImageRef('');
      await imagesQ.refetch();
      await overview.refetch();
    } catch (err) { notify.error(err); }
    finally { setPulling(false); }
  };
  const imageAction = (i: ImageRow) => mutate('images', i.id, 'remove', i.repository + ':' + i.tag,
    t('Remove image {image}? It may fail if a container still references it.', { image: i.repository + ':' + i.tag }));
  const networkAction = (n: NetworkRow) => mutate('networks', n.id, 'remove', n.name,
    t('Remove Docker network "{name}"? Connected containers will prevent removal. This may affect routing.', { name: n.name }));
  const volumeAction = (v: VolumeRow) => mutate('volumes', v.name, 'remove', v.name,
    t('DELETE VOLUME "{name}" PERMANENTLY? This removes stored application data and cannot be undone.', { name: v.name }));

  if (tab !== 'routing' && (overview.error || containersQ.error)) {
    return <Page><ErrorState error={overview.error || containersQ.error} onRetry={() => refresh()} /></Page>;
  }
  if (tab !== 'routing' && (overview.isPending || containersQ.isPending)) return <PageLoading />;

  const o = overview.data;
  const s = o?.summary || { containers: 0, running: 0, stopped: 0, images: 0, networks: 0, volumes: 0 };
  const isHoneygainImage = newImage.toLowerCase().includes('honeygain');

  return (
    <Page>
      <PageHeader
        title={t('Docker Manager')}
        description={t('Manage containers, WireGuard routing profiles, images, networks and volumes on this Docker host.')}
        actions={
          <Button variant="outline" onClick={refresh} loading={overview.isFetching || containersQ.isFetching}>
            <RefreshCw />{t('Refresh')}
          </Button>
        }
      />

      {o && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard icon={Container} label={t('Containers running')} value={fmtNum(s.running)} sub={t('{count} stopped', { count: fmtNum(s.stopped) })} />
            <StatCard icon={Route} label={t('Routing profiles')} value={fmtNum(configuredProfiles.length)} sub={t('{count} configured', { count: fmtNum(configuredProfiles.length) })} />
            <StatCard icon={Network} label={t('Networks')} value={fmtNum(s.networks)} sub={t('Docker networks')} />
            <StatCard icon={Database} label={t('Volumes')} value={fmtNum(s.volumes)} sub={t('Persistent storage')} />
          </div>

          <Card className="gap-3 p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="grid size-9 place-items-center rounded-lg border bg-muted/50"><Server className="size-4" /></span>
                <div>
                  <p className="font-semibold">{o.host.name || t('Docker host')}</p>
                  <p className="text-xs text-muted-foreground">{t('Engine')} {o.version} · {o.host.os || 'Linux'} · {o.host.architecture || '-'}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1"><Cpu className="size-3.5" />{o.host.cpus ? t('{count} CPU', { count: o.host.cpus }) : t('CPU info unavailable')}</span>
                <span className="inline-flex items-center gap-1"><HardDrive className="size-3.5" />{o.host.memoryBytes ? fmtBytes(o.host.memoryBytes) : t('Memory info unavailable')}</span>
                {o.host.storageDriver && <span>{t('Storage')}: {o.host.storageDriver}</span>}
              </div>
            </div>
            {o.host.dockerRoot && <p className="break-all border-t pt-2 text-xs text-muted-foreground">{t('Docker data root')}: <code>{o.host.dockerRoot}</code></p>}
          </Card>
        </>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={tab} onValueChange={(v) => switchTab(v as TabKey)} className="gap-0">
          <TabsList className="h-10 w-full flex-wrap sm:w-fit">
            <TabsTrigger value="containers" className="gap-1.5"><Container className="size-4" />{t('Containers')}</TabsTrigger>
            <TabsTrigger value="routing" className="gap-1.5"><Route className="size-4" />{t('Docker routing')}</TabsTrigger>
            <TabsTrigger value="images" className="gap-1.5"><ImageIcon className="size-4" />{t('Images')}</TabsTrigger>
            <TabsTrigger value="networks" className="gap-1.5"><Network className="size-4" />{t('Networks')}</TabsTrigger>
            <TabsTrigger value="volumes" className="gap-1.5"><Database className="size-4" />{t('Volumes')}</TabsTrigger>
            <TabsTrigger value="projects" className="gap-1.5"><Boxes className="size-4" />{t('Compose')}</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab !== 'routing' && (
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search Docker resources…')} className="pl-9" />
          </div>
        )}
      </div>

      {tab === 'containers' && (
        <Card className="gap-0 overflow-hidden shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div><h2 className="font-semibold">{t('Containers')}</h2><p className="text-xs text-muted-foreground">{t('{shown} shown of {total}', { shown: filteredContainers.length, total: rows.length })}</p></div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{t('{count} running', { count: s.running })}</Badge>
              {configuredProfiles.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => openRoutedCreate()}><Route className="size-4" />{t('Create routed container')}</Button>
              )}
              <Button size="sm" onClick={openStandardCreate}><Plus />{t('Create container')}</Button>
            </div>
          </div>
          <Table>
            <TableHeader><TableRow><TableHead>{t('Name / image')}</TableHead><TableHead>{t('Status')}</TableHead><TableHead>{t('CPU')}</TableHead><TableHead>{t('Memory')}</TableHead><TableHead>{t('Network I/O')}</TableHead><TableHead>{t('Ports')}</TableHead><TableHead className="text-right">{t('Actions')}</TableHead></TableRow></TableHeader>
            <TableBody>
              {filteredContainers.map((c) => <TableRow key={c.id}>
                <TableCell className="min-w-48">
                  <button type="button" className="max-w-64 text-left font-medium hover:underline" onClick={() => setDetailTarget(c)}>{c.name || short(c.id)}</button>
                  <p className="max-w-64 truncate text-xs text-muted-foreground" title={c.image}>{c.image}</p>
                  <p className="font-mono text-[10px] text-muted-foreground">{short(c.id)}</p>
                </TableCell>
                <TableCell><div className="grid gap-1"><Badge variant={stateTone(c.state)} className="w-fit">{c.state || t('unknown')}</Badge><span className="max-w-40 text-xs text-muted-foreground">{c.status}</span></div></TableCell>
                <TableCell className="font-mono text-xs">{c.cpu || '-'}</TableCell>
                <TableCell className="font-mono text-xs"><div>{c.memory || '-'}</div><div className="text-muted-foreground">{c.memoryPercent}</div></TableCell>
                <TableCell className="font-mono text-xs">{c.netIO || '-'}</TableCell>
                <TableCell className="max-w-48 truncate text-xs" title={c.ports}>{c.ports || '-'}</TableCell>
                <TableCell><div className="flex justify-end gap-1">
                  {c.state === 'running' ? <>
                    <Button size="icon-sm" variant="ghost" title={t('Stop')} disabled={!!busy} loading={busy === 'containers:'+c.id+':stop'} onClick={() => containerAction(c,'stop')}><Square /></Button>
                    <Button size="icon-sm" variant="ghost" title={t('Restart')} disabled={!!busy} loading={busy === 'containers:'+c.id+':restart'} onClick={() => containerAction(c,'restart')}><RotateCw /></Button>
                  </> : <Button size="icon-sm" variant="ghost" title={t('Start')} disabled={!!busy} loading={busy === 'containers:'+c.id+':start'} onClick={() => containerAction(c,'start')}><Play /></Button>}
                  <Button size="icon-sm" variant="ghost" title={t('Logs')} onClick={() => setLogTarget(c)}><FileText /></Button>
                  <Button size="icon-sm" variant="ghost" title={t('Details')} onClick={() => setDetailTarget(c)}><Activity /></Button>
                  <Button size="icon-sm" variant="ghost" className="text-destructive" title={t('Remove')} disabled={!!busy} loading={busy === 'containers:'+c.id+':remove'} onClick={() => containerAction(c,'remove')}><Trash2 /></Button>
                </div></TableCell>
              </TableRow>)}
              {!filteredContainers.length && <TableRow><TableCell colSpan={7} className="py-12 text-center text-muted-foreground">{t('No matching containers')}</TableCell></TableRow>}
            </TableBody>
          </Table>
          {containersQ.data?.truncated && <p className="border-t p-3 text-xs text-muted-foreground">{t('The container list is limited to 500 entries.')}</p>}
        </Card>
      )}

      {tab === 'routing' && (
        <DockerRoutingTab
          initialIface={String(query.iface || '')}
          onCreateContainerForProfile={(p) => openRoutedCreate(p)}
          onChanged={() => { void refresh(); }}
        />
      )}

      {tab === 'images' && (
        <Card className="gap-0 overflow-hidden shadow-card">
          <div className="grid gap-3 border-b px-4 py-3">
            <div><h2 className="font-semibold">{t('Images')}</h2><p className="text-xs text-muted-foreground">{t('Images are templates used to create containers. Removing an image does not remove existing containers.')}</p></div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={imageRef} onChange={(e) => setImageRef(e.target.value)} placeholder={t('Image name, e.g. nginx:alpine')} className="flex-1" onKeyDown={(e) => { if (e.key === 'Enter') void pullImage(); }} />
              <Button onClick={pullImage} loading={pulling} disabled={!imageRef.trim()}><ImageIcon />{t('Pull image')}</Button>
            </div>
          </div>
          {imagesQ.error ? <ErrorState error={imagesQ.error} onRetry={() => imagesQ.refetch()} /> : <Table><TableHeader><TableRow><TableHead>{t('Repository / tag')}</TableHead><TableHead>{t('Image ID')}</TableHead><TableHead>{t('Size')}</TableHead><TableHead>{t('Created')}</TableHead><TableHead className="text-right">{t('Actions')}</TableHead></TableRow></TableHeader><TableBody>
            {filteredImages.map(i => <TableRow key={i.id+i.repository+i.tag}><TableCell className="min-w-44 font-medium">{i.repository}<p className="text-xs text-muted-foreground">{i.tag}</p></TableCell><TableCell className="font-mono text-xs">{short(i.id)}</TableCell><TableCell>{i.size}</TableCell><TableCell className="text-xs text-muted-foreground">{i.created}</TableCell><TableCell><div className="flex justify-end"><Button size="icon-sm" variant="ghost" title={t('Remove image')} className="text-destructive" disabled={!!busy} loading={busy === 'images:'+i.id+':remove'} onClick={() => imageAction(i)}><Trash2 /></Button></div></TableCell></TableRow>)}
            {!filteredImages.length && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">{t('No matching images')}</TableCell></TableRow>}
          </TableBody></Table>}
        </Card>
      )}

      {tab === 'networks' && (
        <Card className="gap-0 overflow-hidden shadow-card">
          <div className="border-b px-4 py-3"><h2 className="font-semibold">{t('Networks')}</h2><p className="text-xs text-muted-foreground">{t('Docker networks connect containers. Removing a network may interrupt container connectivity and policy routing.')}</p></div>
          {networksQ.error ? <ErrorState error={networksQ.error} onRetry={() => networksQ.refetch()} /> : <Table><TableHeader><TableRow><TableHead>{t('Name')}</TableHead><TableHead>{t('Driver')}</TableHead><TableHead>{t('Scope')}</TableHead><TableHead>{t('Network ID')}</TableHead><TableHead className="text-right">{t('Actions')}</TableHead></TableRow></TableHeader><TableBody>
            {filteredNetworks.map(n => <TableRow key={n.id}><TableCell className="font-medium">{n.name}{n.labels && <p className="max-w-64 truncate text-xs text-muted-foreground">{n.labels}</p>}</TableCell><TableCell>{n.driver}</TableCell><TableCell>{n.scope}</TableCell><TableCell className="font-mono text-xs">{short(n.id)}</TableCell><TableCell><div className="flex justify-end"><Button size="icon-sm" variant="ghost" className="text-destructive" title={t('Remove network')} disabled={!!busy || ['bridge','host','none'].includes(n.name)} loading={busy === 'networks:'+n.id+':remove'} onClick={() => networkAction(n)}><Trash2 /></Button></div></TableCell></TableRow>)}
            {!filteredNetworks.length && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">{t('No matching networks')}</TableCell></TableRow>}
          </TableBody></Table>}
        </Card>
      )}

      {tab === 'volumes' && (
        <Card className="gap-0 overflow-hidden shadow-card">
          <div className="border-b px-4 py-3"><h2 className="font-semibold">{t('Volumes')}</h2><p className="text-xs text-destructive">{t('Volumes may contain databases, application settings and user data. Deleting a volume permanently destroys its stored data.')}</p></div>
          {volumesQ.error ? <ErrorState error={volumesQ.error} onRetry={() => volumesQ.refetch()} /> : <Table><TableHeader><TableRow><TableHead>{t('Volume name')}</TableHead><TableHead>{t('Driver')}</TableHead><TableHead>{t('Scope')}</TableHead><TableHead>{t('Mountpoint')}</TableHead><TableHead className="text-right">{t('Actions')}</TableHead></TableRow></TableHeader><TableBody>
            {filteredVolumes.map(v => <TableRow key={v.name}><TableCell className="min-w-44 font-medium">{v.name}{v.labels && <p className="max-w-64 truncate text-xs text-muted-foreground">{v.labels}</p>}</TableCell><TableCell>{v.driver}</TableCell><TableCell>{v.scope}</TableCell><TableCell className="max-w-64 truncate font-mono text-xs" title={v.mountpoint}>{v.mountpoint}</TableCell><TableCell><div className="flex justify-end"><Button size="icon-sm" variant="ghost" className="text-destructive" title={t('Delete volume permanently')} disabled={!!busy} loading={busy === 'volumes:'+v.name+':remove'} onClick={() => volumeAction(v)}><Trash2 /></Button></div></TableCell></TableRow>)}
            {!filteredVolumes.length && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">{t('No matching volumes')}</TableCell></TableRow>}
          </TableBody></Table>}
        </Card>
      )}

      {tab === 'projects' && (
        <Card className="gap-0 overflow-hidden shadow-card">
          <div className="border-b px-4 py-3"><h2 className="font-semibold">{t('Docker Compose projects')}</h2><p className="text-xs text-muted-foreground">{t('Operate existing Compose projects discovered from Docker. Down removes project containers and networks, but does not delete volumes.')}</p></div>
          {composeQ.error ? <ErrorState error={composeQ.error} onRetry={() => composeQ.refetch()} /> : composeQ.data && !composeQ.data.available ? <div className="p-4 text-sm text-muted-foreground">{composeQ.data.error || t('Docker Compose plugin is not available on this host.')}</div> : <div className="grid gap-3 p-3">
            {filteredProjects.map((p) => {
              const running = /running/i.test(p.status);
              return <div key={p.name} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{p.name}</h3><Badge variant={running ? 'default' : 'secondary'}>{p.status || t('unknown')}</Badge></div><p className="mt-1 break-all text-xs text-muted-foreground">{p.configFiles || t('Compose file path unavailable')}</p></div>
                <div className="flex flex-wrap gap-2">
                  {!running && <Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'compose:'+p.name+':up'} onClick={() => composeAction(p,'up')}><Play />{t('Up')}</Button>}
                  {running && <><Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'compose:'+p.name+':stop'} onClick={() => composeAction(p,'stop')}><Square />{t('Stop')}</Button><Button size="sm" variant="outline" disabled={!!busy} loading={busy === 'compose:'+p.name+':restart'} onClick={() => composeAction(p,'restart')}><RotateCw />{t('Restart')}</Button></>}
                  <Button size="sm" variant="destructive" disabled={!!busy || !p.configFiles} loading={busy === 'compose:'+p.name+':down'} onClick={() => composeAction(p,'down')}><Trash2 />{t('Down')}</Button>
                </div>
              </div>;
            })}
            {!filteredProjects.length && <p className="py-8 text-center text-sm text-muted-foreground">{t('No Compose projects found')}</p>}
          </div>}
        </Card>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <div><p className="font-medium">{t('Docker safety')}</p><p className="mt-1 text-muted-foreground">{t('This manager does not delete volumes automatically when removing containers. Volume deletion is a separate, irreversible action. Docker networks used by active containers cannot be removed.')}</p></div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('Create container')}</DialogTitle>
            <DialogDescription>
              {createMode === 'routed'
                ? t('Container is attached to the selected profile network and routed through its WireGuard interface.')
                : t('Create a container from an image. Docker pulls the image automatically if it is not local. Only basic settings are exposed here; secrets and bind mounts are not added implicitly.')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreateMode('standard');
                  setRestartPolicy('unless-stopped');
                  if (newImage === 'honeygain/honeygain') setNewImage('');
                }}
                className={cn(
                  'rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  createMode === 'standard' ? 'border-foreground/40 bg-muted/60' : 'bg-background hover:bg-muted/30',
                )}
              >
                <span className="block text-sm font-semibold">{t('Standard container')}</span>
                <span className="block text-xs text-muted-foreground">{t('Default Docker network')}</span>
              </button>
              <button
                type="button"
                onClick={() => openRoutedCreate(configuredProfiles.find((p) => p.id === routedProfileId))}
                className={cn(
                  'rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  createMode === 'routed' ? 'border-foreground/40 bg-muted/60' : 'bg-background hover:bg-muted/30',
                )}
              >
                <span className="block text-sm font-semibold">{t('Routed container (VPN)')}</span>
                <span className="block text-xs text-muted-foreground">{t('Honeygain / WireGuard profile')}</span>
              </button>
            </div>

            {createMode === 'routed' && (
              !configuredProfiles.length ? (
                <p className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs text-muted-foreground">
                  {t('Setup a routing profile first. Docker creation is locked until setup succeeds.')}
                </p>
              ) : (
                <label className="grid gap-1.5 text-sm">
                  <span>{t('Routing profile')} *</span>
                  <select
                    value={routedProfileId || configuredProfiles[0]?.id || ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setRoutedProfileId(nextId);
                      const chosen = configuredProfiles.find((p) => p.id === nextId);
                      if (chosen) {
                        setNewName(chosen.networkName);
                        setRoutedDeviceName(suggestDeviceName(chosen.networkName));
                      }
                    }}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {configuredProfiles.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} · {p.networkName} ({p.interfaceName})</option>
                    ))}
                  </select>
                </label>
              )
            )}

            <label className="grid gap-1.5 text-sm">
              <span>{t('Container name')} *</span>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={createMode === 'routed' ? 'honey-r1' : 'my-service'} />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span>{t('Image reference')} *</span>
              <Input value={newImage} onChange={(e) => setNewImage(e.target.value)} placeholder={createMode === 'routed' ? 'honeygain/honeygain' : 'nginx:alpine'} />
            </label>

            {createMode === 'standard' && isHoneygainImage && (
              <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
                <p className="text-muted-foreground">
                  {t('Standard containers do not pass -tou-accept, email, password, or route through WireGuard, so Honeygain will exit and restart continuously. Switch to Routed container (VPN).')}
                </p>
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = configuredProfiles.find((p) => p.id === routedProfileId) || configuredProfiles[0];
                      setCreateMode('routed');
                      setRoutedProfileId(target?.id || '');
                      setRestartPolicy('no');
                      if (!routedDeviceName) setRoutedDeviceName(suggestDeviceName(newName || target?.networkName || 'honey-r1'));
                    }}
                  >
                    <Route className="size-3.5" />{t('Switch to Routed container (VPN)')}
                  </Button>
                </div>
              </div>
            )}

            {createMode === 'standard' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm"><span>{t('Host port (optional)')}</span><Input value={hostPort} onChange={(e) => setHostPort(e.target.value)} placeholder="8080" inputMode="numeric" /></label>
                <label className="grid gap-1.5 text-sm"><span>{t('Container port (optional)')}</span><Input value={containerPort} onChange={(e) => setContainerPort(e.target.value)} placeholder="80 or 53/udp" /></label>
              </div>
            ) : (
              <>
                {isHoneygainImage && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1.5 text-sm">
                      <span>{t('Honeygain email')} *</span>
                      <Input type="email" autoComplete="username" value={routedEmail} onChange={(e) => setRoutedEmail(e.target.value)} placeholder={t('Account email')} />
                    </label>
                    <label className="grid gap-1.5 text-sm">
                      <span>{t('Honeygain password')} *</span>
                      <Input type="password" autoComplete="current-password" value={routedPassword} onChange={(e) => setRoutedPassword(e.target.value)} placeholder={t('Account password')} />
                    </label>
                    <label className="grid gap-1.5 text-sm sm:col-span-2">
                      <span>{t('Honeygain device name')} *</span>
                      <Input value={routedDeviceName} onChange={(e) => setRoutedDeviceName(e.target.value)} placeholder="honey-r1-node1" maxLength={64} />
                      <span className="text-xs text-muted-foreground">{t('Use a unique device name with letters, numbers, dot, underscore or hyphen. Avoid generic names like honey-r1 which can trigger Honeygain not_valid_uid exits.')}</span>
                    </label>
                  </div>
                )}
                <label className="grid gap-1.5 text-sm">
                  <span>{t('Extra environment variables (one KEY=VALUE per line)')}</span>
                  <textarea className="min-h-16 rounded-md border bg-background p-2.5 font-mono text-xs" value={routedEnv} onChange={(e) => setRoutedEnv(e.target.value)} placeholder="OPTION=value" />
                </label>
                <label className="grid gap-1.5 text-sm">
                  <span>{t('Command arguments (JSON array)')}</span>
                  <textarea className="min-h-16 rounded-md border bg-background p-2.5 font-mono text-xs" value={routedCommand} onChange={(e) => setRoutedCommand(e.target.value)} />
                </label>
                {isHoneygainImage && (
                  <p className="text-xs text-muted-foreground">
                    {t('Honeygain arguments are generated automatically, including -tou-accept, -email, -pass and -device. Docker administrators can inspect command arguments and credentials; use only on a trusted VPS.')}
                  </p>
                )}
              </>
            )}

            <label className="grid gap-1.5 text-sm">
              <span>{t('Restart policy')}</span>
              <select value={restartPolicy} onChange={(e) => setRestartPolicy(e.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
                <option value="unless-stopped">{t('Unless stopped')}</option>
                <option value="always">{t('Always')}</option>
                <option value="on-failure">{t('On failure')}</option>
                <option value="no">{t('No restart')}</option>
              </select>
              {createMode === 'routed' && isHoneygainImage && (
                <span className="text-xs text-muted-foreground">{t('Recommended: No restart during first authorisation test. Change to Unless stopped after logs show connected.')}</span>
              )}
            </label>
            {createMode === 'standard' && (
              <p className="text-xs text-muted-foreground">{t('For production services, configure required volumes, environment variables and networks deliberately after creation. This form does not mount host folders or expose environment variables.')}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>{t('Cancel')}</Button>
            <Button
              onClick={createContainer}
              loading={creating}
              disabled={!newName.trim() || !newImage.trim() || (createMode === 'routed' && !configuredProfiles.length)}
            >
              <Plus />{t('Create container')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!logTarget} onOpenChange={(open) => { if (!open) setLogTarget(null); }}>
        <DialogContent className="max-w-4xl">
          <ContainerLogsViewer
            title={t('Container logs') + ' · ' + (logTarget?.name || '')}
            description={t('Latest 500 lines. Logs may contain sensitive application output.')}
            content={logsQ.data?.logs || ''}
            loading={logsQ.isFetching}
            error={logsQ.error?.message || null}
            onRefresh={() => logsQ.refetch()}
          />
          <DialogFooter><Button onClick={() => setLogTarget(null)}>{t('Close')}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detailTarget} onOpenChange={(open) => { if (!open) setDetailTarget(null); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>{t('Container details')} · {detailTarget?.name}</DialogTitle><DialogDescription>{t('Runtime state, network attachments and mounts. Environment variables are intentionally hidden because they may contain credentials.')}</DialogDescription></DialogHeader>
          {detailQ.isPending ? <p className="py-6 text-sm text-muted-foreground">{t('Loading details…')}</p> : detailQ.error ? <p className="text-sm text-destructive">{detailQ.error.message}</p> : detailQ.data && <div className="max-h-[60vh] space-y-4 overflow-auto text-sm">
            <div className="grid gap-2 sm:grid-cols-2"><div><p className="text-muted-foreground">{t('Image')}</p><p className="break-all font-mono text-xs">{detailQ.data.image}</p></div><div><p className="text-muted-foreground">{t('Container ID')}</p><p className="break-all font-mono text-xs">{detailQ.data.id}</p></div><div><p className="text-muted-foreground">{t('Restart policy')}</p><p>{detailQ.data.restartPolicy}</p></div><div><p className="text-muted-foreground">{t('Network mode')}</p><p>{detailQ.data.networkMode}</p></div><div><p className="text-muted-foreground">{t('Started at')}</p><p>{detailQ.data.state.startedAt || '-'}</p></div><div><p className="text-muted-foreground">{t('Exit code')}</p><p>{detailQ.data.state.exitCode}</p></div></div>
            <div><h3 className="mb-2 font-semibold">{t('Networks')}</h3>{detailQ.data.networks.map(n => <div key={n.name} className="rounded border p-2"><p className="font-medium">{n.name}</p><p className="font-mono text-xs text-muted-foreground">{n.ip} · GW {n.gateway} · {n.mac}</p></div>)}</div>
            <div><h3 className="mb-2 font-semibold">{t('Mounts')}</h3>{detailQ.data.mounts.map((m,i) => <div key={i} className="rounded border p-2"><p className="font-medium">{m.type} {m.name}</p><p className="break-all font-mono text-xs">{m.source} → {m.destination}</p><p className="text-xs text-muted-foreground">{m.rw ? t('Read / write') : t('Read only')} · {m.mode}</p></div>)}</div>
            {detailQ.data.state.error && <p className="text-destructive">{detailQ.data.state.error}</p>}
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setDetailTarget(null)}>{t('Close')}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
