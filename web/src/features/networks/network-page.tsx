// One WireGuard network (interface): overview (status, clients, connection details) and settings.
// #/networks/<id>?tab=settings opens the settings tab (the banners link there).

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  ChevronLeft, ChevronRight, FileText, KeyRound, LayoutDashboard, MoreHorizontal, Plus, RefreshCw, Server, Settings,
  Trash2, Upload, Users, Zap, ChartNoAxesColumn, AlertTriangle,
} from 'lucide-react';
import { t, th, tServer } from '@/i18n';
import type { PageProps } from '@/app/routes';
import { useApp } from '@/app/context';
import { navigate, setQuery, useUnsavedChanges } from '@/app/router';
import { put } from '@/lib/api';
import { useApiQuery, refreshAll } from '@/lib/query';
import { notifyResult } from '@/lib/notify';
import { fmtBytes, fmtRate, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Client } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Copyable, EmptyState, ErrorState, Field, GroupChip, InitialsAvatar, Notice, Page, PageHeader, PageLoading, StatCard,
} from '@/components/common';
import { ClientStatus } from '@/components/client-bits';
import { confirm } from '@/components/dialogs';
import { openClientForm } from '@/features/clients/client-form';
import { Rates, RunningBadge, bareIp, ifaceStatus, networkStats, tunnelMode, useInterfaces } from './lib';
import {
  PresetChip, deleteNetwork, openImport, openServerConfig, restartNetwork, rotateServerKey, useFormErrors,
} from './dialogs';

const CLIENT_LIMIT = 12;

export default function NetworkPage({ params, query }: PageProps) {
  const app = useApp();
  const id = Number(params.id);
  const tab = query.tab === 'settings' ? 'settings' : 'overview';
  const ifaces = useInterfaces();
  const clients = useApiQuery<Client[]>('/api/clients', { refetchInterval: () => (tab === 'overview' && !document.hidden ? 5_000 : false) });
  const [restarting, setRestarting] = useState(false);

  if (ifaces.error) return <Page><ErrorState error={ifaces.error} onRetry={() => ifaces.refetch()} /></Page>;
  if (!ifaces.data) return <PageLoading />;
  const list = ifaces.data;
  const s = list.find((x) => x.id === id);
  if (!s) {
    return (
      <Page>
        <PageHeader title={t('Network not found')} eyebrow={<BackLink />} />
        <Card className="shadow-card">
          <EmptyState
            icon={Server}
            title={t('This network no longer exists')}
            description={t('It may have been deleted.')}
            actions={<Button variant="outline" asChild><a href="#/networks">{t('Back to networks')}</a></Button>}
          />
        </Card>
      </Page>
    );
  }

  const st = ifaceStatus(app.status, s.id);
  const multi = list.length > 1;
  const newClient = () => openClientForm(null, { interfaceId: s.id, onSaved: () => refreshAll() });
  const goSettings = () => setQuery({ tab: 'settings' });

  return (
    <Page>
      <PageHeader
        eyebrow={<BackLink />}
        icon={(
          <span className={cn('mt-0.5 grid size-11 shrink-0 place-items-center rounded-xl border', st.up ? 'border-brand-soft-strong bg-brand-soft text-brand-text' : 'border-danger-border bg-danger-soft text-danger')}>
            <Server className="size-5" />
          </span>
        )}
        title={s.iface}
        description={(
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="font-mono text-[13px]">{s.network}{s.network6 ? ` · ${s.network6}` : ''}</span>
            <span aria-hidden className="text-muted-foreground/50">·</span>
            <span>{t('UDP port {port}', { port: s.port })}</span>
            <RunningBadge up={st.up} className="ml-1" />
          </span>
        )}
        actions={(
          <>
            <Button onClick={newClient}><Plus />{t('New client')}</Button>
            <Button variant="outline" loading={restarting} onClick={() => restartNetwork(s, setRestarting)}><RefreshCw />{t('Restart')}</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('More actions for {name}', { name: s.iface })} title={t('More actions for {name}', { name: s.iface })}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => openServerConfig(s)}><FileText />{t('View server config')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openImport(s, { onDone: () => refreshAll() })}><Upload />{t('Import config…')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={goSettings}><Settings />{t('Settings')}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => rotateServerKey(s)}><KeyRound />{t('Rotate server key…')}</DropdownMenuItem>
                {multi && (
                  <DropdownMenuItem variant="destructive" onSelect={async () => { if (await deleteNetwork(s)) navigate('#/networks'); }}>
                    <Trash2 />{t('Delete {name}…', { name: s.iface })}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      />

      <Tabs value={tab} onValueChange={(v) => setQuery({ tab: v === 'overview' ? null : v })} className="gap-6">
        <TabsList aria-label={t('{name} sections', { name: s.iface })}>
          <TabsTrigger value="overview" className="px-3"><LayoutDashboard />{t('Overview')}</TabsTrigger>
          <TabsTrigger value="settings" className="px-3"><Settings />{t('Settings')}</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <Overview s={s} st={st} multi={multi} clients={clients.data} onNewClient={newClient} />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsForm key={s.id} s={s} multi={multi} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

function BackLink() {
  return (
    <a href="#/networks" className="inline-flex items-center gap-1 font-medium hover:text-foreground">
      <ChevronLeft className="size-4" />{t('Networks')}
    </a>
  );
}

// ------------------------------------------------------------------ overview

function Overview({ s, st, multi, clients, onNewClient }: { s: any; st: ReturnType<typeof ifaceStatus>; multi: boolean; clients?: Client[]; onNewClient: () => void }) {
  const n = networkStats(s.id, clients);
  const mine = useMemo(() => (clients || [])
    .filter((c) => c.interfaceId === s.id)
    .sort((a, b) => (Number(b.online) - Number(a.online))
      || ((b.downRate + b.upRate) - (a.downRate + a.upRate))
      || ((b.lastHandshake || 0) - (a.lastHandshake || 0))), [clients, s.id]);
  const shown = mine.slice(0, CLIENT_LIMIT);
  const endpoint = s.host ? `${s.host}:${s.port}` : '';
  const settingsHref = `#/networks/${s.id}?tab=settings`;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label={t('Status')}
          icon={Server}
          value={st.up ? t('Running') : t('Down')}
          sub={st.lastError
            ? <span className="flex items-start gap-1.5 text-danger"><AlertTriangle className="mt-px size-3.5 shrink-0" /><span className="line-clamp-2">{tServer(st.lastError)}</span></span>
            : st.lastAppliedAt ? t('Applied {time}', { time: timeAgo(st.lastAppliedAt) }) : null}
        />
        <StatCard label={t('Clients online')} icon={Users} value={clients ? n.online : '–'} unit={t('of {total}', { total: n.total })} sub={t('{n} enabled', { n: n.enabled })} />
        <StatCard label={t('Right now')} icon={Zap} value={fmtRate(n.downRate + n.upRate)} sub={<Rates down={n.downRate} up={n.upRate} />} />
        <StatCard label={t('All-time traffic')} icon={ChartNoAxesColumn} value={fmtBytes(n.down + n.up)} sub={<TotalSplit down={n.down} up={n.up} />} />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <Card className="gap-0 overflow-hidden py-0 shadow-card">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-5 py-4">
            <h2 className="text-base font-semibold tracking-tight">{t('Clients on {name}', { name: s.iface })}</h2>
            <span className="text-sm text-muted-foreground">{t('{n} total', { n: n.total })}</span>
            <span className="flex-1" />
            {n.total > 0 && <a href={`#/clients?iface=${s.id}`} className="text-sm font-medium text-brand-text hover:underline underline-offset-4">{t('View all in Clients')}</a>}
          </div>
          {!clients ? (
            <div className="divide-y">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3 px-5 py-3.5"><span className="size-9 animate-pulse rounded-full bg-muted" /><span className="h-4 w-40 animate-pulse rounded bg-muted" /></div>)}</div>
          ) : shown.length ? (
            <>
              <ul className="divide-y">
                {shown.map((c) => (
                  <li key={c.id}>
                    <a href={`#/clients/${c.id}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                      <InitialsAvatar name={c.name} online={c.online} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{c.name}</div>
                        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <span className="truncate font-mono">{bareIp(c.address)}{c.routedIps ? ` · ${t('routes {ips}', { ips: c.routedIps })}` : ''}</span>
                          {c.groupName && <GroupChip name={c.groupName} color={c.groupColor} small />}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                        <ClientStatus client={c} detail={!c.online} className="text-[13px]" />
                        {c.online && <Rates down={c.downRate} up={c.upRate} className="text-xs text-muted-foreground max-sm:hidden" />}
                      </div>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground/60 max-sm:hidden" />
                    </a>
                  </li>
                ))}
              </ul>
              {mine.length > shown.length && (
                <div className="border-t px-5 py-3">
                  <Button variant="outline" size="sm" asChild><a href={`#/clients?iface=${s.id}`}>{t('Show all {n} clients', { n: mine.length })}</a></Button>
                </div>
              )}
            </>
          ) : (
            <EmptyState
              icon={Users}
              title={t('No clients on {name} yet', { name: s.iface })}
              description={t('Add a phone or laptop and scan its QR code.')}
              actions={<Button onClick={onNewClient}><Plus />{t('New client')}</Button>}
            />
          )}
        </Card>

        <Card className="gap-0 py-0 shadow-card">
          <div className="flex items-center gap-3 border-b px-5 py-4">
            <h2 className="flex-1 text-base font-semibold tracking-tight">{t('Connection details')}</h2>
            <a href={settingsHref} className="text-sm font-medium text-brand-text hover:underline underline-offset-4">{t('Edit')}</a>
          </div>
          <dl className="divide-y px-5">
            <KV label={t('Endpoint')}>
              {endpoint ? <Copyable value={endpoint} /> : (
                <span className="inline-flex items-center gap-2">
                  <span className="font-medium text-warning">{t('Not set')}</span>
                  <a href={settingsHref} className="font-medium text-brand-text hover:underline underline-offset-4">{t('Set it')}</a>
                </span>
              )}
            </KV>
            <KV label={t('Public key')}><Copyable value={s.publicKey} display={`${String(s.publicKey).slice(0, 12)}…`} /></KV>
            <KV label={t('Subnet')} mono>{s.network}{s.network6 ? <><br />{s.network6}</> : null}</KV>
            <KV label={t('Server address')} mono>{bareIp(s.address)}</KV>
            <KV label={t('Tunnel')}>{tunnelMode(s.allowedIps)}</KV>
            <KV label="DNS" mono={!!s.dns}>{s.dns || t('None')}</KV>
            <KV label="Keepalive">{s.keepalive ? `${s.keepalive} s` : t('Off')}</KV>
            <KV label="MTU">{s.mtu || t('Automatic')}</KV>
            {multi && <KV label={t('Other networks')}>{s.crossInterface ? t('Can reach them') : t('Isolated')}</KV>}
            <KV label={t('Between clients')}>{s.clientIsolation ? t('Blocked') : t('Allowed')}</KV>
          </dl>
        </Card>
      </div>
    </div>
  );
}

function TotalSplit({ down, up }: { down: number; up: number }) {
  return (
    <span className="inline-flex items-center gap-3 tabular-nums">
      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-chart-down" aria-hidden /><span className="sr-only">{t('Download')}</span>{fmtBytes(down)}</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-chart-up" aria-hidden /><span className="sr-only">{t('Upload')}</span>{fmtBytes(up)}</span>
    </span>
  );
}

function KV({ label, children, mono }: { label: ReactNode; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 text-right', mono && 'font-mono text-[12.5px] leading-5')}>{children}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ settings

const HOOKS = ['preUp', 'postUp', 'preDown', 'postDown'] as const;
const FIELDS = ['host', 'port', 'mtu', 'address', 'address6', 'dns', 'allowedIps', 'keepalive', 'wanIface', 'table', 'fwMark', ...HOOKS];

function toForm(s: any, multi: boolean) {
  return {
    host: s.host || '',
    port: String(s.port ?? ''),
    mtu: s.mtu === null || s.mtu === undefined ? '' : String(s.mtu),
    address: s.address || '',
    address6: s.address6 || '',
    dns: s.dns || '',
    allowedIps: s.allowedIps || '',
    keepalive: String(s.keepalive ?? 0),
    clientIsolation: !!s.clientIsolation,
    ...(multi ? { crossInterface: !!s.crossInterface } : {}),
    wanIface: s.wanIface || '',
    table: s.table || '',
    fwMark: s.fwMark || '',
    preUp: s.preUp || '',
    postUp: s.postUp || '',
    preDown: s.preDown || '',
    postDown: s.postDown || '',
  } as Record<string, any>;
}

const DNS_PRESETS = [
  { label: 'Cloudflare', value: '1.1.1.1, 1.0.0.1' },
  { label: 'Google', value: '8.8.8.8, 8.8.4.4' },
  { label: 'Quad9', value: '9.9.9.9, 149.112.112.112' },
  { label: () => t('AdGuard (blocks ads)'), value: '94.140.14.14, 94.140.15.15' },
];

function SettingsForm({ s, multi }: { s: any; multi: boolean }) {
  const initial = useMemo(() => toForm(s, multi), [s, multi]);
  const initialKey = JSON.stringify(initial);
  const [base, setBase] = useState(initial);
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const fe = useFormErrors();
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  useUnsavedChanges(dirty && !leaving);

  // New data from the server (another tab, a banner action): take it unless there are unsaved edits
  useEffect(() => {
    if (!dirty) { setBase(initial); setForm(initial); }
  }, [initialKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string, v: any) => { setForm((f) => ({ ...f, [k]: v })); fe.clearField(k); };
  const bind = (k: string) => ({
    id: `net-${k}`,
    name: k,
    value: form[k] as string,
    'aria-invalid': !!fe.errors[k] || undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, e.target.value),
  });
  const advancedSet = !!(s.postUp || s.postDown || s.preUp || s.preDown || s.table || s.fwMark);
  const [advancedOpen, setAdvancedOpen] = useState(advancedSet);
  useEffect(() => {
    // A server error in a hidden advanced field: open the section so it shows
    if (Object.keys(fe.errors).some((k) => fe.errors[k] && ['wanIface', 'table', 'fwMark', ...HOOKS].includes(k))) setAdvancedOpen(true);
  }, [fe.errors]);
  const splitTunnel = [s.network, s.network6].filter(Boolean).join(', ');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (['port', 'address', 'address6', 'host'].some((k) => String(form[k]) !== String(s[k] ?? ''))) {
      const ok = await confirm({
        title: t('Apply network changes to {name}?', { name: s.iface }),
        message: t('Connected devices will drop and must import their updated config (new QR code) before they can reconnect.'),
        confirmLabel: t('Save and apply'),
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const res = await put(`/api/interfaces/${s.id}`, { ...form, mtu: form.mtu === '' ? null : form.mtu });
      notifyResult(res, res.changed.length ? (res.restart ? t('Saved. {name} restarted', { name: s.iface }) : t('Saved')) : t('Nothing changed'));
      fe.clear();
      const next = toForm(res.settings, multi);
      setBase(next);
      setForm(next);
      refreshAll();
    } catch (err) {
      fe.show(err, FIELDS);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (await deleteNetwork(s)) {
      flushSync(() => setLeaving(true));
      navigate('#/networks');
    }
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={submit} noValidate>
      {fe.general && <Notice tone="danger">{fe.general}</Notice>}

      <SettingsCard title={t('Address')} description={t('How clients reach this network')}>
        <Field label={t('Public address (endpoint)')} htmlFor="net-host" hint={t('Domain name or public IP of this server. Written into every client config.')} error={fe.errors.host} className="sm:col-span-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input {...bind('host')} className="font-mono" placeholder={t('{host} or {ip}', { host: 'vpn.example.com', ip: '203.0.113.10' })} />
            <Button
              variant="outline"
              className="shrink-0"
              title={t('Use the address you opened this page with')}
              onClick={() => { set('host', location.hostname); document.getElementById('net-host')?.focus(); }}
            >
              {t('Use {host}', { host: location.hostname })}
            </Button>
          </div>
        </Field>
        <Field label={t('Listen port (UDP)')} htmlFor="net-port" hint={t('Open this UDP port in your cloud firewall.')} error={fe.errors.port}>
          <Input {...bind('port')} type="number" min={1} max={65535} />
        </Field>
        <Field label="MTU" htmlFor="net-mtu" error={fe.errors.mtu}>
          <Input {...bind('mtu')} type="number" min={1280} max={9000} placeholder={t('Automatic (1420)')} />
        </Field>
        <Field label={t('VPN subnet (IPv4)')} htmlFor="net-address" hint={t('Server address and size, e.g. 10.8.0.1/24 (253 clients).')} error={fe.errors.address}>
          <Input {...bind('address')} className="font-mono" />
        </Field>
        <Field label={t('VPN subnet (IPv6)')} htmlFor="net-address6" optional hint={t('Leave empty to use IPv4 only.')} error={fe.errors.address6}>
          <Input {...bind('address6')} className="font-mono" placeholder="fd42:42:42::1/64" />
        </Field>
      </SettingsCard>

      <SettingsCard title={t('Client defaults')} description={t('Used unless a client overrides them')}>
        <Field label={t('DNS servers')} htmlFor="net-dns" error={fe.errors.dns} className="sm:col-span-2">
          <Input {...bind('dns')} className="font-mono" placeholder="1.1.1.1, 1.0.0.1" />
          <div className="flex flex-wrap gap-1.5">
            {DNS_PRESETS.map((p) => {
              const label = typeof p.label === 'function' ? p.label() : p.label;
              return <PresetChip key={p.value} onClick={() => set('dns', p.value)}>{label}</PresetChip>;
            })}
          </div>
        </Field>
        <Field label="Allowed IPs" htmlFor="net-allowedIps" hint={t('Which destinations clients send through the VPN.')} error={fe.errors.allowedIps} className="sm:col-span-2">
          <Input {...bind('allowedIps')} className="font-mono" />
          <div className="flex flex-wrap gap-1.5">
            <PresetChip onClick={() => set('allowedIps', '0.0.0.0/0, ::/0')}>{t('All traffic (full tunnel)')}</PresetChip>
            <PresetChip onClick={() => set('allowedIps', splitTunnel)}>{t('VPN subnet only (split tunnel)')}</PresetChip>
          </div>
        </Field>
        <Field label="Persistent keepalive" htmlFor="net-keepalive" hint={t('25 keeps clients reachable behind NAT. 0 disables it.')} error={fe.errors.keepalive}>
          <div className="flex">
            <Input {...bind('keepalive')} type="number" min={0} max={3600} className="rounded-r-none" />
            <span className="inline-flex items-center rounded-r-md border border-l-0 bg-muted px-3 text-sm text-muted-foreground">{t('sec')}</span>
          </div>
        </Field>
      </SettingsCard>

      <SettingsCard title={t('Access')} description={t('Who can talk to whom')} single>
        <SwitchRow
          id="net-clientIsolation"
          checked={!!form.clientIsolation}
          onChange={(v) => set('clientIsolation', v)}
          label={t('Block traffic between clients')}
          hint={t('Clients can still reach the internet and the server.')}
        />
        {multi && (
          <SwitchRow
            id="net-crossInterface"
            checked={!!form.crossInterface}
            onChange={(v) => set('crossInterface', v)}
            label={t('Let clients of {name} reach other networks', { name: s.iface })}
            hint={t('Off: each network is on its own. Replies always flow, so other networks you allowed can still reach {name}.', { name: s.iface })}
          />
        )}
      </SettingsCard>

      <Card className="gap-0 py-0 shadow-card">
        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="group/adv">
          <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-xl px-5 py-4 text-left text-base font-semibold tracking-tight hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]/adv:rotate-90" />
            {t('Routing & firewall (advanced)')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="grid gap-5 border-t px-5 py-5 sm:grid-cols-2">
              <Field label={t('Internet interface')} htmlFor="net-wanIface" hint={t('Traffic from clients is NAT-ed out of this interface.')} error={fe.errors.wanIface}>
                <Input {...bind('wanIface')} className="font-mono" />
              </Field>
              <Field
                label={t('Routing table')}
                htmlFor="net-table"
                hint={th('{off} = add no routes, a number or name = use that table (policy routing).', { off: <code className="font-mono text-foreground">off</code> })}
                error={fe.errors.table}
              >
                <Input {...bind('table')} className="font-mono" placeholder="auto" />
              </Field>
              <Field
                label="FwMark"
                htmlFor="net-fwMark"
                hint={th("Marks WireGuard's own packets, e.g. {example}, for policy routing.", { example: <code className="font-mono text-foreground">0xca6c</code> })}
                error={fe.errors.fwMark}
              >
                <Input {...bind('fwMark')} className="font-mono" placeholder="off" />
              </Field>
              <span className="max-sm:hidden" />
              <Field label="PreUp" htmlFor="net-preUp" error={fe.errors.preUp} className="sm:col-span-2">
                <Textarea {...bind('preUp')} rows={2} className="font-mono text-[12.5px]" placeholder={t('Runs before the interface is created (optional)')} />
              </Field>
              <Field label="PostUp" htmlFor="net-postUp" hint={t('Leave empty to use the generated NAT rules shown as placeholder. Hooks run as root.')} error={fe.errors.postUp} className="sm:col-span-2">
                <Textarea {...bind('postUp')} rows={4} className="font-mono text-[12.5px]" placeholder={s.defaultPostUp} />
              </Field>
              <Field label="PreDown" htmlFor="net-preDown" error={fe.errors.preDown} className="sm:col-span-2">
                <Textarea {...bind('preDown')} rows={2} className="font-mono text-[12.5px]" placeholder={t('Runs before the interface is removed (optional)')} />
              </Field>
              <Field label="PostDown" htmlFor="net-postDown" error={fe.errors.postDown} className="sm:col-span-2">
                <Textarea {...bind('postDown')} rows={4} className="font-mono text-[12.5px]" placeholder={s.defaultPostDown} />
              </Field>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      <Card className="gap-0 border-danger-border py-0 shadow-card">
        <div className="border-b border-danger-border px-5 py-4">
          <h2 className="text-base font-semibold tracking-tight text-danger">{t('Danger zone')}</h2>
        </div>
        <div className="divide-y divide-danger-border/60">
          <DangerRow
            text={th('{title} Every device on {name} must import its updated config. Do this if the key may have leaked.', { title: <strong className="text-foreground">{t('Rotate server key.')}</strong>, name: s.iface })}
            action={<Button variant="outline" className="border-danger-border text-danger hover:bg-danger-soft hover:text-danger" onClick={() => rotateServerKey(s)}><KeyRound />{t('Rotate server key')}</Button>}
          />
          {multi && (
            <DangerRow
              text={th('{title} Stops the network and removes its config. Its clients must be removed first.', { title: <strong className="text-foreground">{t('Delete {name}.', { name: s.iface })}</strong> })}
              action={<Button variant="destructive" onClick={remove}><Trash2 />{t('Delete {name}', { name: s.iface })}</Button>}
            />
          )}
        </div>
      </Card>

      {dirty && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-xl border bg-background/95 px-4 py-3 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/85" role="region" aria-label={t('Unsaved changes')}>
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            <span className="size-2 rounded-full bg-warning" aria-hidden />{t('Unsaved changes')}
          </span>
          <span className="min-w-0 flex-1 text-sm text-muted-foreground max-md:hidden">{t('Changing the address, port or subnet means every device must re-import its config.')}</span>
          <span className="flex-1 md:hidden" />
          <Button variant="ghost" onClick={() => { setForm(base); fe.clear(); }}>{t('Discard')}</Button>
          <Button type="submit" loading={saving}>{t('Save {name}', { name: s.iface })}</Button>
        </div>
      )}
    </form>
  );
}

function SettingsCard({ title, description, children, single }: { title: string; description?: string; children: ReactNode; single?: boolean }) {
  return (
    <Card className="gap-0 py-0 shadow-card">
      <div className="border-b px-5 py-4">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className={cn('grid items-start gap-5 px-5 py-5', !single && 'sm:grid-cols-2')}>{children}</div>
    </Card>
  );
}

function SwitchRow({ id, checked, onChange, label, hint }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" aria-describedby={`${id}-hint`} />
      <label htmlFor={id} className="grid gap-0.5 text-sm">
        <span className="font-medium">{label}</span>
        <span id={`${id}-hint`} className="text-muted-foreground">{hint}</span>
      </label>
    </div>
  );
}

function DangerRow({ text, action }: { text: ReactNode; action: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="max-w-xl text-sm text-muted-foreground">{text}</div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}
