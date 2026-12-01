import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, CheckCircle2, Container, Network, Play, RefreshCw,
  RotateCw, ScrollText, Server, ShieldCheck, Square, Save, Trash2,
} from 'lucide-react';
import type { PageProps } from '@/app/routes';
import { get, post } from '@/lib/api';
import { useApiQuery, refreshAll } from '@/lib/query';
import { notify } from '@/lib/notify';
import { Page, PageHeader, PageLoading, ErrorState, SectionTitle } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const UNITS = [
  { unit: 'wg-peer-telegram.timer', label: 'WireGuard / Honeygain monitor timer', control: true },
  { unit: 'wg-telegram-command-bot.service', label: 'Telegram command bot', control: true },
  { unit: 'wg-peer-telegram.service', label: 'Monitor one-shot service', control: false },
] as const;

type UnitStatus = { unit: string; LoadState?: string; ActiveState?: string; SubState?: string; UnitFileState?: string; error?: string };
type WatchdogStatus = {
  updatedAt?: string | null;
  interfaces: { name: string; peerCount: number; healthyCount: number; peers: { key: string; allowedIps: string; healthy: boolean; age: number | null }[] }[];
  containers: { name: string; running: boolean; status: string; networks: string[]; image: string }[];
  networks: { name: string; ip: string | null; ok: boolean; failures: number; checkedAt: number | null }[];
  pendingAlerts: number;
  units: UnitStatus[];
  installation?: { installerPresent: boolean; uninstallerPresent?: boolean; installed?: boolean; configured: boolean };
};

function unitLabel(unit: UnitStatus) {
  if (unit.LoadState === 'not-found') return 'Not installed';
  if (unit.ActiveState === 'active') return unit.SubState === 'waiting' ? 'Waiting' : 'Active';
  if (unit.ActiveState === 'failed') return 'Failed';
  if (unit.ActiveState === 'inactive') return 'Inactive';
  return unit.ActiveState || unit.LoadState || 'Unknown';
}

function UnitCard({ item, status, onAction, busy }: {
  item: typeof UNITS[number]; status?: UnitStatus;
  onAction: (unit: string, action: 'start' | 'stop' | 'restart') => void;
  busy: boolean;
}) {
  const active = status?.ActiveState === 'active';
  const installed = status?.LoadState !== 'not-found';
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base">{item.label}</CardTitle>
            <CardDescription className="mt-1 break-all font-mono text-xs">{item.unit}</CardDescription>
          </div>
          <Badge variant="outline" className={active ? 'border-success-border bg-success-soft text-success' : status?.ActiveState === 'failed' ? 'border-danger-border bg-danger-soft text-danger' : ''}>
            {unitLabel(status || { unit: item.unit })}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {item.control && installed && <>
          <Button size="sm" variant="outline" disabled={busy || active} onClick={() => onAction(item.unit, 'start')}><Play />Start</Button>
          <Button size="sm" variant="outline" disabled={busy || !active} onClick={() => onAction(item.unit, 'stop')}><Square />Stop</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction(item.unit, 'restart')}><RotateCw />Restart</Button>
        </>}
      </CardContent>
    </Card>
  );
}

export default function WatchdogPage(_props: PageProps) {
  const statusQ = useApiQuery<WatchdogStatus>('/api/watchdog/status', {
    refetchInterval: () => document.hidden ? false : 15_000,
  });
  const [logUnit, setLogUnit] = useState('wg-peer-telegram.service');
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const logsQ = useApiQuery<{ unit: string; output: string }>(`/api/watchdog/logs?unit=${encodeURIComponent(logUnit)}&lines=60`, {
    refetchInterval: () => document.hidden ? false : 30_000,
  });
  const configureWatchdog = useMutation({
    mutationFn: () => post('/api/watchdog/configure', {
      token: telegramToken.trim(),
      chatId: telegramChatId.trim(),
    }),
    onSuccess: async () => {
      setTelegramToken('');
      setTelegramChatId('');
      notify.success('Telegram configuration saved securely');
      await statusQ.refetch();
    },
    onError: notify.error,
  });

  const uninstallWatchdog = useMutation({
    mutationFn: () => post('/api/watchdog/uninstall', {}),
    onSuccess: async () => {
      notify.success('Watchdog uninstalled; monitor state was preserved');
      await refreshAll();
      await statusQ.refetch();
      await logsQ.refetch();
    },
    onError: notify.error,
  });

  const action = useMutation({
    mutationFn: (payload: { unit: string; action: 'start' | 'stop' | 'restart' }) => post('/api/watchdog/action', payload),
    onSuccess: async (_data, variables) => {
      notify.success(`${variables.action} requested for ${variables.unit}`);
      await refreshAll();
    },
    onError: notify.error,
  });

  const installWatchdog = useMutation({
    mutationFn: () => post('/api/watchdog/install', {
      token: telegramToken.trim(),
      chatId: telegramChatId.trim(),
    }),
    onSuccess: async () => {
      setTelegramToken('');
      setTelegramChatId('');
      notify.success('Watchdog installed and services started');
      await refreshAll();
      await statusQ.refetch();
      await logsQ.refetch();
    },
    onError: notify.error,
  });

  if (statusQ.isPending) return <PageLoading />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;
  const data = statusQ.data;
  const unitByName = new Map((data.units || []).map((u) => [u.unit, u]));
  const runningContainers = data.containers.filter((c) => c.running).length;
  const healthyPeers = data.interfaces.reduce((sum, i) => sum + i.healthyCount, 0);
  const totalPeers = data.interfaces.reduce((sum, i) => sum + i.peerCount, 0);

  return (
    <Page>
      <PageHeader
        title="VPS Watchdog"
        description="WireGuard peers, Honeygain containers, network checks and Telegram service controls. The watchdog keeps running independently under systemd."
        icon={<ShieldCheck className="mt-1 size-6 text-brand-text" />}
        actions={<Button variant="outline" onClick={() => { statusQ.refetch(); logsQ.refetch(); }}><RefreshCw />Refresh</Button>}
      />

      <section className="grid gap-3">
        <SectionTitle title="Watchdog management" description="Install, configure Telegram credentials, repair services, or completely remove the watchdog from this VPS." />
        <Card><CardContent className="space-y-4 pt-5">
          {!data.installation?.installerPresent ? <p className="text-sm text-muted-foreground">Watchdog installer is not packaged with this app version. Update WireGuard UI first.</p> : <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline" className={data.installation?.installed ? 'border-success-border bg-success-soft text-success' : ''}>{data.installation?.installed ? 'Installed' : 'Not installed'}</Badge>
              <Badge variant="outline">{data.installation?.configured ? 'Telegram configured' : 'Telegram not configured'}</Badge>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm"><span>Telegram bot token</span><input type="password" autoComplete="new-password" value={telegramToken} onChange={(e) => setTelegramToken(e.target.value)} placeholder={data.installation?.configured ? 'Leave blank to keep current token' : '123456:bot-token'} className="h-9 rounded-md border bg-background px-3 font-mono text-xs" /></label>
              <label className="grid gap-1.5 text-sm"><span>Telegram chat ID</span><input type="text" inputMode="numeric" autoComplete="off" value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} placeholder={data.installation?.configured ? 'Leave blank to keep current chat ID' : 'Your chat ID'} className="h-9 rounded-md border bg-background px-3 font-mono text-xs" /></label>
            </div>
            <p className="text-xs text-muted-foreground">Configuration is stored in /etc/wg-honey-telegram.env with permission 600. The token is never returned to the browser. Configure can update either field while preserving the other.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={installWatchdog.isPending || (!data.installation?.configured && !(telegramToken.trim() && telegramChatId.trim())) || (!!(telegramToken.trim() || telegramChatId.trim()) && !(telegramToken.trim() && telegramChatId.trim()))} onClick={() => installWatchdog.mutate()}>{installWatchdog.isPending ? 'Installing…' : data.installation?.installed ? 'Install / repair & start' : 'Install & start watchdog'}</Button>
              <Button variant="outline" disabled={configureWatchdog.isPending || !(telegramToken.trim() || telegramChatId.trim()) || (!data.installation?.configured && !(telegramToken.trim() && telegramChatId.trim()))} onClick={() => configureWatchdog.mutate()}><Save />{configureWatchdog.isPending ? 'Saving…' : 'Save configuration'}</Button>
              <Button variant="destructive" disabled={uninstallWatchdog.isPending || !data.installation?.installed || !data.installation?.uninstallerPresent} onClick={() => { if (window.confirm('Uninstall the watchdog services and remove the Telegram token? The monitor state/history will be preserved.')) uninstallWatchdog.mutate(); }}><Trash2 />{uninstallWatchdog.isPending ? 'Uninstalling…' : 'Uninstall watchdog'}</Button>
            </div>
          </>}
        </CardContent></Card>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><Network className="size-4" />WireGuard peers</CardDescription><CardTitle className="text-2xl tabular-nums">{healthyPeers}<span className="text-base font-normal text-muted-foreground"> / {totalPeers}</span></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Within handshake threshold</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><Container className="size-4" />Honeygain containers</CardDescription><CardTitle className="text-2xl tabular-nums">{runningContainers}<span className="text-base font-normal text-muted-foreground"> / {data.containers.length}</span></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Currently running</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><Activity className="size-4" />Networks checked</CardDescription><CardTitle className="text-2xl tabular-nums">{data.networks.filter((n) => n.ok).length}<span className="text-base font-normal text-muted-foreground"> / {data.networks.length}</span></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Docker egress probes</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><AlertTriangle className="size-4" />Pending Telegram alerts</CardDescription><CardTitle className="text-2xl tabular-nums">{data.pendingAlerts}</CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Queued for retry</CardContent></Card>
      </div>

      <section className="grid gap-3">
        <SectionTitle title="Systemd services" description="Controls are allowlisted to the watchdog timer and Telegram command bot; arbitrary commands are not accepted." />
        <div className="grid gap-3 lg:grid-cols-2">
          {UNITS.map((item) => <UnitCard key={item.unit} item={item} status={unitByName.get(item.unit)} busy={action.isPending} onAction={(unit, cmd) => action.mutate({ unit, action: cmd })} />)}
        </div>
      </section>

      <section className="grid gap-3">
        <SectionTitle title="WireGuard interfaces" description={data.updatedAt ? `Last monitor run: ${new Date(data.updatedAt).toLocaleString()}` : 'No watchdog state has been recorded yet.'} />
        {data.interfaces.length ? <div className="grid gap-3 md:grid-cols-2">
          {data.interfaces.map((iface) => <Card key={iface.name}>
            <CardHeader className="pb-3"><div className="flex items-center justify-between gap-3"><CardTitle className="font-mono text-base">{iface.name}</CardTitle><Badge variant="outline">{iface.healthyCount}/{iface.peerCount} healthy</Badge></div></CardHeader>
            <CardContent className="space-y-2">
              {iface.peers.map((peer) => <div key={peer.key} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2 text-sm">
                <div className="min-w-0"><div className="font-mono text-xs">{peer.key}</div><div className="text-xs text-muted-foreground">{peer.allowedIps}</div></div>
                <div className="flex shrink-0 items-center gap-1.5 text-xs">{peer.healthy ? <CheckCircle2 className="size-4 text-success" /> : <AlertTriangle className="size-4 text-warning" />}{peer.age == null ? 'No handshake' : `${peer.age}s ago`}</div>
              </div>)}
            </CardContent>
          </Card>)}
        </div> : <Card><CardContent className="py-6 text-sm text-muted-foreground">Watchdog state is not available yet. Confirm `wg-peer-telegram.timer` is installed and has run at least once.</CardContent></Card>}
      </section>

      <section className="grid gap-3">
        <SectionTitle title="Honeygain containers" description="Container state and associated Docker networks." />
        {data.containers.length ? <div className="grid gap-3 md:grid-cols-2">
          {data.containers.map((c) => <Card key={c.name}><CardHeader className="pb-3"><div className="flex items-center justify-between gap-3"><CardTitle className="text-base">{c.name}</CardTitle><Badge variant="outline" className={c.running ? 'border-success-border bg-success-soft text-success' : 'border-danger-border bg-danger-soft text-danger'}>{c.running ? 'Running' : 'Stopped'}</Badge></div><CardDescription className="break-all">{c.status}</CardDescription></CardHeader><CardContent className="text-xs text-muted-foreground">Networks: {c.networks.join(', ') || 'none'}</CardContent></Card>)}
        </div> : <Card><CardContent className="py-6 text-sm text-muted-foreground">No Honeygain containers detected.</CardContent></Card>}
      </section>

      <section className="grid gap-3">
        <SectionTitle title="Docker network egress" description="Public IP and last recorded connectivity result for Honeygain networks." />
        {data.networks.length ? <Card><CardContent className="divide-y py-2">
          {data.networks.map((n) => <div key={n.name} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><div className="font-mono">{n.name}</div><div className="text-xs text-muted-foreground">{n.checkedAt ? new Date(n.checkedAt * 1000).toLocaleString() : 'Not checked yet'}</div></div><div className="flex items-center gap-2"><Badge variant="outline">{n.ip || 'No IP'}</Badge><Badge variant="outline" className={n.ok ? 'border-success-border bg-success-soft text-success' : 'border-warning-border bg-warning-soft text-warning'}>{n.ok ? 'OK' : `Failed ${n.failures}×`}</Badge></div></div>)}
        </CardContent></Card> : <Card><CardContent className="py-6 text-sm text-muted-foreground">No Honeygain Docker networks have been recorded yet.</CardContent></Card>}
      </section>

      <section className="grid gap-3">
        <SectionTitle title="Watchdog logs" description="Recent system journal entries; secrets and full peer keys are not included in the status API." actions={<div className="flex items-center gap-2"><select value={logUnit} onChange={(e) => setLogUnit(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">{UNITS.map((u) => <option key={u.unit} value={u.unit}>{u.unit}</option>)}</select><Button variant="outline" size="sm" onClick={() => logsQ.refetch()}><ScrollText />Load logs</Button></div>} />
        <Card><CardContent className="pt-5">
          {logsQ.isError ? <div className="text-sm text-muted-foreground">{logsQ.error.message}</div> : logsQ.isPending ? <div className="text-sm text-muted-foreground">Loading logs…</div> : <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-mono text-xs leading-relaxed">{logsQ.data?.output || '(no log output)'}</pre>}
        </CardContent></Card>
      </section>
    </Page>
  );
}
