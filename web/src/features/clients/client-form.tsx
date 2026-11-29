// New / edit client form, in a sheet on the right.
// Contract: openClientForm(client | null, { groupId, interfaceId, onSaved }) opens it from anywhere.

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ChevronDown, Eye, Globe, KeyRound, Network, Plus, Router, Shield, type LucideIcon,
} from 'lucide-react';
import { t, th } from '@/i18n';
import { post, put, ApiError } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { notifyResult } from '@/lib/notify';
import type { Client } from '@/lib/types';
import { cn } from '@/lib/utils';
import { confirm, openDialog, useClosable } from '@/components/dialogs';
import { Field, GroupDot, Notice } from '@/components/common';
import { KIND_META } from '@/components/client-bits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { openConnect } from './connect-dialog';
import { openGroupForm } from './group-form';
import { GB, clientsChanged, ip, useGroups, useInterfaces, type Iface } from './shared';

export interface ClientFormOptions {
  groupId?: number;
  interfaceId?: number;
  onSaved?: (client: Client) => void;
}

export function openClientForm(client: Client | null, opts: ClientFormOptions = {}): void {
  openDialog((close) => <ClientFormSheet client={client} opts={opts} close={close} />);
}

// ------------------------------------------------------------------ helpers

const EXPIRY_PRESETS = [
  { key: '', label: t('Never') },
  { key: '1', label: t('1 day') },
  { key: '7', label: t('7 days') },
  { key: '30', label: t('30 days') },
  { key: '90', label: t('90 days') },
];

/** Timestamp -> value for <input type="datetime-local"> in the browser's time zone. */
function toDateTimeInput(ts?: number | null) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "(extra protection)" -> "Extra protection": the old UI's inline notes, shown as a hint line. */
function unparen(s: string) {
  const v = s.replace(/^\s*\((.*)\)\s*$/s, '$1');
  return v.charAt(0).toUpperCase() + v.slice(1);
}

type SectionKey = 'keys' | 'network' | 'firewall' | 'monitor' | 'site' | 'exit';

/** Which collapsible section holds a field (server errors open it). */
const FIELD_SECTION: Record<string, SectionKey> = {
  publicKey: 'keys',
  address: 'network', mtu: 'network', allowedIps: 'network', dns: 'network', keepalive: 'network',
  firewall: 'firewall',
  routedIps: 'site', peerEndpoint: 'site', peerKeepalive: 'site',
  exit: 'exit',
};

interface FormState {
  name: string;
  groupId: string;
  note: string;
  interfaceId: string;
  expiresAt: string;
  quotaGB: string;
  monthly: boolean;
  keyMode: 'server' | 'device';
  publicKey: string;
  presharedKey: boolean;
  address: string;
  mtu: string;
  allowedIps: string;
  dns: string;
  keepalive: string;
  fwOn: boolean;
  firewall: string;
  monitor: boolean;
  routedIps: string;
  peerEndpoint: string;
  peerKeepalive: string;
  exitOn: boolean;
  exitAll: boolean;
  exitPicked: string[];
  exitFallback: boolean;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function initialState(c: Client | null, opts: ClientFormOptions): FormState {
  return {
    name: c?.name || '',
    groupId: c ? (c.groupId ? String(c.groupId) : 'none') : (opts.groupId ? String(opts.groupId) : 'none'),
    note: c?.note || '',
    interfaceId: str(c?.interfaceId || opts.interfaceId || ''),
    expiresAt: toDateTimeInput(c?.expiresAt),
    quotaGB: c?.quotaBytes ? String(+(c.quotaBytes / GB).toFixed(2)) : '',
    monthly: c?.quotaPeriod === 'monthly',
    keyMode: c?.keyMode === 'device' ? 'device' : 'server',
    publicKey: c?.keyMode === 'device' ? c.publicKey : '',
    presharedKey: !c || !!c.hasPresharedKey,
    address: c?.address ? ip(c.address) : '',
    mtu: str(c?.mtu),
    allowedIps: c?.allowedIps || '',
    dns: c?.dns || '',
    keepalive: str(c?.keepalive),
    fwOn: !!c?.firewall,
    firewall: String(c?.firewall || '').split(', ').join('\n'),
    monitor: c ? c.monitor !== false : true,
    routedIps: c?.routedIps || '',
    peerEndpoint: c?.peerEndpoint || '',
    peerKeepalive: str(c?.peerKeepalive),
    exitOn: !!c?.exit,
    exitAll: !c?.exit || c.exit.for === 'all',
    exitPicked: c?.exit && c.exit.for !== 'all' ? [...c.exit.for] : [],
    exitFallback: !c?.exit || !!c.exit.fallback,
  };
}

// ------------------------------------------------------------------ small pieces

function Chip({ active, children, onClick, ...rest }: { active?: boolean; children: ReactNode; onClick: () => void; [k: string]: any }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
        active ? 'border-primary/40 bg-brand-soft text-brand-text' : 'bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

function SwitchRow({ id, checked, onChange, label, hint, disabled }: {
  id: string; checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5" />
      <Label htmlFor={id} className={cn('grid gap-0.5 font-normal leading-snug', disabled && 'opacity-60')}>
        <span className="font-medium">{label}</span>
        {hint && <span className="text-[13px] text-muted-foreground">{hint}</span>}
      </Label>
    </div>
  );
}

function Addon({ children, unit }: { children: ReactNode; unit: string }) {
  return (
    <div className="relative">
      {children}
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{unit}</span>
    </div>
  );
}

function Section({ id, icon: Icon, title, description, open, onOpenChange, badge, children }: {
  id: SectionKey;
  icon: LucideIcon;
  title: ReactNode;
  description: ReactNode;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="group/s rounded-lg border bg-card" data-section={id}>
      <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-lg px-3.5 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icon className="size-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{description}</span>
        </span>
        {badge}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/s:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid grid-cols-1 gap-4 border-t px-3.5 pb-4 pt-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function SectionBadge({ children }: { children: ReactNode }) {
  return <span className="hidden shrink-0 rounded-full border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground/80 sm:inline">{children}</span>;
}

// ------------------------------------------------------------------ the sheet

function ClientFormSheet({ client, opts, close }: { client: Client | null; opts: ClientFormOptions; close: () => void }) {
  const d = useClosable(close);
  const isNew = !client;
  const c = client;
  const deviceKey = c?.keyMode === 'device';

  const ifsQ = useInterfaces();
  const groupsQ = useGroups();
  const clientsQ = useApiQuery<Client[]>('/api/clients');
  const ifs = ifsQ.data || [];
  const groups = groupsQ.data?.groups || [];
  const allClients = clientsQ.data || [];
  const loading = ifsQ.isLoading || groupsQ.isLoading || clientsQ.isLoading;
  const loadError = ifsQ.error || groupsQ.error || clientsQ.error;

  const [initial] = useState(() => initialState(c, opts));
  const [f, setF] = useState<FormState>(initial);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const dirty = useMemo(() => JSON.stringify(f) !== JSON.stringify(initial), [f, initial]);

  const [expChip, setExpChip] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<SectionKey, boolean>>(() => ({
    keys: !isNew && deviceKey,
    network: !isNew && !!(c!.mtu || c!.dns || c!.allowedIps || (c!.keepalive !== null && c!.keepalive !== undefined)),
    firewall: !!c?.firewall,
    monitor: c?.monitor === false,
    site: !isNew && !!(c!.routedIps || c!.peerEndpoint || c!.peerKeepalive),
    exit: !!c?.exit,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const focusField = useRef<string | null>(null);

  const iface: Iface | undefined = ifs.find((s) => String(s.id) === f.interfaceId) || ifs[0];

  // Focus the field a server error points at, once its section is open
  useEffect(() => {
    const field = focusField.current;
    if (!field) return;
    focusField.current = null;
    const el = document.getElementById(`cf-${field}`) || document.querySelector(`[data-section="${FIELD_SECTION[field]}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      (el as HTMLElement).focus?.({ preventScroll: true });
    }
  }, [errors]);

  const showError = (field: string | undefined, message: string) => {
    const known = !!field && (!!FIELD_SECTION[field] || !!document.getElementById(`cf-${field}`));
    if (known) {
      const sec = FIELD_SECTION[field!];
      if (sec) setOpen((o) => ({ ...o, [sec]: true }));
      focusField.current = field!;
      setErrors({ [field!]: message });
      setFormError('');
    } else {
      setErrors({});
      setFormError(message);
    }
  };

  const requestClose = async () => {
    if (dirty && !saving) {
      const ok = await confirm({
        title: t('Discard unsaved changes?'),
        message: t('Your changes to this client are not saved.'),
        confirmLabel: t('Discard changes'),
        danger: true,
      });
      if (!ok) return;
    }
    d.dismiss();
  };

  // ---------------------------------------------------------------- derived
  const sitesOnIface = useMemo(() => {
    if (!iface) return [] as string[];
    return [...new Set(allClients
      .filter((x) => x.interfaceId === iface.id && x.id !== c?.id && x.routedIps)
      .flatMap((x) => String(x.routedIps).split(',').map((v) => v.trim())))];
  }, [allClients, iface, c?.id]);
  const vpnOnly = iface ? [iface.network, iface.network6].filter(Boolean).join(', ') : '';
  const allowedPresets = [
    { label: t('Server default'), value: '' },
    { label: t('All traffic'), value: '0.0.0.0/0, ::/0' },
    { label: t('VPN subnet only'), value: vpnOnly },
    ...(sitesOnIface.length ? [{ label: t('VPN + site networks'), value: [vpnOnly, ...sitesOnIface].join(', ') }] : []),
  ];
  const exitTaken = iface ? allClients.find((x) => x.interfaceId === iface.id && x.exit && x.id !== c?.id) : undefined;
  const exitDevices = iface ? allClients.filter((x) => x.interfaceId === iface.id && x.id !== c?.id) : [];

  const addFirewall = (lines: string) => {
    setF((s) => {
      const cur = s.firewall.trim();
      return { ...s, firewall: cur ? `${cur}\n${lines}` : lines };
    });
  };

  const keyHint = f.keyMode === 'device'
    ? (isNew ? t('More private: the device generates its own key pair.') : t('Saving switches this client to the device\'s key; the current config stops working.'))
    : (isNew ? t('Easiest: you get a QR code and a ready-to-use config.') : t('The device uses the config/QR code from this server.'));

  // ---------------------------------------------------------------- submit
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || loading) return;
    if (!f.name.trim()) return showError('name', t('Name is required (max 64 characters)'));
    const body: Record<string, any> = {
      name: f.name,
      note: f.note,
      groupId: f.groupId !== 'none' ? Number(f.groupId) : null,
      expiresAt: f.expiresAt ? new Date(f.expiresAt).getTime() : null,
      quotaBytes: f.quotaGB ? Math.round(Number(f.quotaGB) * GB) : null,
      quotaPeriod: f.monthly ? 'monthly' : 'none',
      allowedIps: f.allowedIps,
      dns: f.dns,
      keepalive: f.keepalive,
      mtu: f.mtu,
      routedIps: f.routedIps,
      firewall: f.fwOn ? f.firewall : '',
      monitor: f.monitor,
      peerEndpoint: f.peerEndpoint,
      peerKeepalive: f.peerKeepalive,
      presharedKey: f.presharedKey,
      exit: f.exitOn ? { for: f.exitAll ? 'all' : f.exitPicked, fallback: f.exitFallback } : null,
    };
    if (f.address.trim()) body.address = f.address.trim();
    if (isNew && iface) body.interfaceId = iface.id;
    if (f.keyMode === 'device') {
      if (!f.publicKey.trim()) return showError('publicKey', t('Paste the device\'s public key'));
      body.publicKey = f.publicKey.trim();
    }
    if (body.expiresAt && body.expiresAt < Date.now()) return showError('expiresAt', t('Expiry must be in the future'));
    if (!isNew && f.keyMode === 'device' && !deviceKey) {
      const ok = await confirm({
        title: t('Switch to the device\'s own key?'),
        message: t('The server forgets the current private key. The config and QR code the device uses now stop working until it is set up with its own key.'),
        confirmLabel: t('Switch key'),
        danger: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const res = isNew ? await post('/api/clients', body) : await put(`/api/clients/${c!.id}`, body);
      notifyResult(res, isNew ? t('Client "{name}" created', { name: res.client.name }) : t('Changes saved'));
      clientsChanged();
      d.dismiss();
      opts.onSaved?.(res.client);
      if (isNew) openConnect(res.client);
    } catch (err) {
      setSaving(false);
      const field = err instanceof ApiError ? (err.field === 'quotaBytes' ? 'quotaGB' : err.field) : undefined;
      showError(field, err instanceof Error ? err.message : String(err));
    }
  };

  const err = (k: string) => errors[k];
  const invalid = (k: string) => (errors[k] ? true : undefined);

  return (
    <Sheet open={d.open} onOpenChange={(o) => { if (!o) requestClose(); }}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-xl" data-form="client" onOpenAutoFocus={(e) => { e.preventDefault(); document.getElementById('cf-name')?.focus(); }}>
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <SheetHeader className="border-b px-6 py-5 pr-12">
            <SheetTitle className="text-lg">{isNew ? t('New client') : t('Edit {name}', { name: c!.name })}</SheetTitle>
            <SheetDescription>
              {isNew ? t('Creates keys and an IP address automatically. You can connect a device right after.') : t('Changes apply to the VPN as soon as you save.')}
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 scroll-thin">
            {loadError ? (
              <Notice tone="danger">{loadError.message}</Notice>
            ) : loading ? (
              <div className="grid gap-5" aria-busy="true">
                {[0, 1, 2, 3].map((i) => <div key={i} className="grid gap-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-9 w-full" /></div>)}
                <Skeleton className="h-14 w-full rounded-lg" />
                <Skeleton className="h-14 w-full rounded-lg" />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6">
                {formError && <Notice tone="danger">{formError}</Notice>}

                {/* ---------------------------------------------------- basics */}
                <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                  <Field label={t('Name')} htmlFor="cf-name" error={err('name')} className="sm:col-span-2">
                    <Input id="cf-name" maxLength={64} autoComplete="off" placeholder={t('e.g. Alice\'s iPhone')} value={f.name} aria-invalid={invalid('name')} onChange={(e) => set('name', e.target.value)} />
                  </Field>
                  <Field label={t('Group')} htmlFor="cf-groupId" hint={t('Who or what uses it: a person, a machine, a site…')} error={err('groupId')}>
                    <Select
                      value={f.groupId}
                      onValueChange={(v) => {
                        if (v !== '__new') { set('groupId', v); return; }
                        openGroupForm(null).then((g) => { if (g) set('groupId', String(g.id)); });
                      }}
                    >
                      <SelectTrigger id="cf-groupId" className="w-full" aria-invalid={invalid('groupId')}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none"><span className="text-muted-foreground">{t('No group')}</span></SelectItem>
                        {groups.map((g) => (
                          <SelectItem key={g.id} value={String(g.id)}>
                            <GroupDot color={g.color} />
                            <span className="truncate">{g.name}</span>
                            <span className="text-xs text-muted-foreground">{KIND_META[g.kind]?.label || g.kind}</span>
                          </SelectItem>
                        ))}
                        <SelectSeparator />
                        <SelectItem value="__new"><Plus />{t('New group')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={t('Note')} htmlFor="cf-note" optional error={err('note')}>
                    <Input id="cf-note" maxLength={500} placeholder={t('e.g. Alice, finance team')} value={f.note} onChange={(e) => set('note', e.target.value)} />
                  </Field>
                  {ifs.length > 1 && (
                    <Field label={t('Network')} htmlFor="cf-interfaceId" className="sm:col-span-2" error={err('interfaceId')}>
                      {isNew ? (
                        <Select value={String(iface?.id ?? '')} onValueChange={(v) => setF((s) => ({ ...s, interfaceId: v, exitPicked: [] }))}>
                          <SelectTrigger id="cf-interfaceId" className="w-full"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {ifs.map((s) => (
                              <SelectItem key={s.id} value={String(s.id)}>
                                <span className="font-mono text-[13px]">{s.iface}</span>
                                <span className="text-muted-foreground">{s.network}, {t('port {port}', { port: s.port })}</span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input id="cf-interfaceId" disabled className="font-mono" value={iface ? `${iface.iface} (${iface.network})` : ''} />
                      )}
                    </Field>
                  )}
                </div>

                {/* ---------------------------------------------------- limits */}
                <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                  <Field label={t('Access expires')} htmlFor="cf-expiresAt" className="sm:col-span-2" hint={t('The client is disabled automatically at that date and time (your time zone).')} error={err('expiresAt')}>
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('Access expires')}>
                      {EXPIRY_PRESETS.map((p) => (
                        <Chip
                          key={p.key}
                          data-days={p.key}
                          active={expChip !== null ? expChip === p.key : (!f.expiresAt && !p.key)}
                          onClick={() => {
                            set('expiresAt', p.key ? toDateTimeInput(Date.now() + Number(p.key) * 86400000) : '');
                            setExpChip(p.key);
                          }}
                        >
                          {p.label}
                        </Chip>
                      ))}
                    </div>
                    <Input
                      id="cf-expiresAt"
                      type="datetime-local"
                      className="sm:max-w-64"
                      value={f.expiresAt}
                      aria-invalid={invalid('expiresAt')}
                      onChange={(e) => { set('expiresAt', e.target.value); setExpChip(null); }}
                    />
                  </Field>
                  <Field label={t('Data limit')} htmlFor="cf-quotaGB" error={err('quotaGB')}>
                    <Addon unit="GB">
                      <Input id="cf-quotaGB" type="number" min={0} step="any" inputMode="decimal" className="pr-12" placeholder={t('Unlimited')} value={f.quotaGB} aria-invalid={invalid('quotaGB')} onChange={(e) => set('quotaGB', e.target.value)} />
                    </Addon>
                  </Field>
                  <Field label={t('Limit period')}>
                    <div className="flex h-9 items-center">
                      <SwitchRow id="cf-monthly" checked={f.monthly} onChange={(v) => set('monthly', v)} label={t('Reset every month')} />
                    </div>
                  </Field>
                </div>

                {/* ---------------------------------------------------- advanced */}
                <div className="grid grid-cols-1 gap-2.5">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('Advanced')}</div>

                  <Section
                    id="keys" icon={KeyRound} title={t('Keys')}
                    description={t('How the device gets its keys')}
                    badge={f.keyMode === 'device' ? <SectionBadge>{t('Own key')}</SectionBadge> : null}
                    open={open.keys} onOpenChange={(o) => setOpen((s) => ({ ...s, keys: o }))}
                  >
                    {!deviceKey && (
                      <div className="grid gap-2">
                        <ToggleGroup
                          type="single" variant="outline" size="sm" className="w-full"
                          value={f.keyMode}
                          onValueChange={(v) => {
                            if (!v) return;
                            set('keyMode', v as FormState['keyMode']);
                            if (v === 'device') setTimeout(() => document.getElementById('cf-publicKey')?.focus(), 50);
                          }}
                        >
                          <ToggleGroupItem value="server" data-mode="server" className="flex-1 data-[state=on]:bg-foreground data-[state=on]:text-background">{isNew ? t('Generate keys here') : t('Keys generated here')}</ToggleGroupItem>
                          <ToggleGroupItem value="device" data-mode="device" className="flex-1 data-[state=on]:bg-foreground data-[state=on]:text-background">{t('Device\'s own key')}</ToggleGroupItem>
                        </ToggleGroup>
                        <p className="text-[13px] text-muted-foreground">{keyHint}</p>
                      </div>
                    )}
                    {f.keyMode === 'device' && (
                      <Field
                        label={t('Device public key')} htmlFor="cf-publicKey" error={err('publicKey')}
                        hint={th('Run {cmd} on the device (or create a tunnel in the WireGuard app) and paste the public key. The private key never leaves the device, so there is no QR code. You get a config template instead.', {
                          cmd: <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">wg genkey | tee private.key | wg pubkey</code>,
                        })}
                      >
                        <Input id="cf-publicKey" className="font-mono text-[13px]" autoComplete="off" spellCheck={false} placeholder={t('44 characters ending in =')} value={f.publicKey} aria-invalid={invalid('publicKey')} onChange={(e) => set('publicKey', e.target.value)} />
                      </Field>
                    )}
                    <SwitchRow
                      id="cf-psk" checked={f.presharedKey} onChange={(v) => set('presharedKey', v)}
                      label={t('Preshared key')}
                      hint={unparen(isNew ? t('(extra post-quantum protection)') : t('(extra post-quantum protection; changing it means the device needs the new config)'))}
                    />
                  </Section>

                  <Section
                    id="network" icon={Network} title={t('Network')}
                    description={t('Address, allowed IPs, DNS, keepalive and MTU')}
                    open={open.network} onOpenChange={(o) => setOpen((s) => ({ ...s, network: o }))}
                  >
                    <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                      <Field label={t('IP address')} htmlFor="cf-address" hint={iface ? t('Inside {network}', { network: iface.network }) : undefined} error={err('address')}>
                        <Input id="cf-address" className="font-mono text-[13px]" placeholder={t('Automatic')} value={f.address} aria-invalid={invalid('address')} onChange={(e) => set('address', e.target.value)} />
                      </Field>
                      <Field label="MTU" htmlFor="cf-mtu" error={err('mtu')}>
                        <Input id="cf-mtu" type="number" min={1280} max={9000} placeholder={iface?.mtu ? String(iface.mtu) : t('Server default')} value={f.mtu} aria-invalid={invalid('mtu')} onChange={(e) => set('mtu', e.target.value)} />
                      </Field>
                      <Field label={t('Allowed IPs (what the device sends through the VPN)')} htmlFor="cf-allowedIps" className="sm:col-span-2" error={err('allowedIps')}>
                        <Input id="cf-allowedIps" className="font-mono text-[13px]" placeholder={iface?.allowedIps || ''} value={f.allowedIps} aria-invalid={invalid('allowedIps')} onChange={(e) => set('allowedIps', e.target.value)} />
                        <div className="flex flex-wrap gap-1.5">
                          {allowedPresets.map((p) => (
                            <Chip key={p.label} data-allowed={p.value} active={f.allowedIps === p.value} onClick={() => set('allowedIps', p.value)}>{p.label}</Chip>
                          ))}
                        </div>
                      </Field>
                      <Field label={t('DNS servers')} htmlFor="cf-dns" error={err('dns')}>
                        <Input id="cf-dns" className="font-mono text-[13px]" placeholder={iface?.dns || t('None')} value={f.dns} aria-invalid={invalid('dns')} onChange={(e) => set('dns', e.target.value)} />
                      </Field>
                      <Field label={t('Persistent keepalive')} htmlFor="cf-keepalive" error={err('keepalive')}>
                        <Addon unit={t('sec')}>
                          <Input id="cf-keepalive" type="number" min={0} max={3600} className="pr-14" placeholder={str(iface?.keepalive)} value={f.keepalive} aria-invalid={invalid('keepalive')} onChange={(e) => set('keepalive', e.target.value)} />
                        </Addon>
                      </Field>
                    </div>
                  </Section>

                  <Section
                    id="firewall" icon={Shield} title={t('Access rules (firewall)')}
                    description={t('Limit what this client can reach')}
                    badge={f.fwOn ? <SectionBadge>{t('Restricted')}</SectionBadge> : null}
                    open={open.firewall} onOpenChange={(o) => setOpen((s) => ({ ...s, firewall: o }))}
                  >
                    <SwitchRow
                      id="cf-fw-on" checked={f.fwOn}
                      onChange={(v) => { set('fwOn', v); if (v) setTimeout(() => document.getElementById('cf-firewall')?.focus(), 50); }}
                      label={t('Only allow the destinations below')}
                      hint={unparen(t('(off: this client can reach everything the network allows)'))}
                    />
                    {f.fwOn && (
                      <Field
                        label={t('Allowed destinations')} htmlFor="cf-firewall" error={err('firewall')}
                        hint={th('One per line: a network ({net}), a host and port ({hostPort}, add {tcp} or {udp}), a port range ({range}), ping ({icmp}), or a port anywhere ({any}). Everything else is blocked, including the server itself. DNS to this client\'s DNS servers is always allowed.', {
                          net: <Code>192.168.1.0/24</Code>,
                          hostPort: <Code>10.0.0.5:443</Code>,
                          tcp: <Code>/tcp</Code>,
                          udp: <Code>/udp</Code>,
                          range: <Code>:8000-8100</Code>,
                          icmp: <Code>/icmp</Code>,
                          any: <Code>any:443/tcp</Code>,
                        })}
                      >
                        <Textarea
                          id="cf-firewall" rows={4} spellCheck={false} className="font-mono text-[13px]"
                          placeholder={'192.168.1.0/24\n10.0.0.5:443/tcp\nany:443/tcp'}
                          value={f.firewall} aria-invalid={invalid('firewall')}
                          onChange={(e) => set('firewall', e.target.value)}
                        />
                        <div className="flex flex-wrap gap-1.5">
                          <Chip data-fw-add="web" onClick={() => addFirewall('any:80/tcp\nany:443/tcp')}><Plus className="-ml-0.5 mr-1 size-3" />{t('Web only (HTTP/HTTPS)')}</Chip>
                          <Chip data-fw-add="vpn" onClick={() => addFirewall(iface ? [iface.network, iface.network6].filter(Boolean).join('\n') : '')}><Plus className="-ml-0.5 mr-1 size-3" />{t('This VPN network only')}</Chip>
                        </div>
                      </Field>
                    )}
                  </Section>

                  <Section
                    id="monitor" icon={Eye} title={t('Monitoring')}
                    description={t('Whether its sites and traffic are logged')}
                    badge={!f.monitor ? <SectionBadge>{t('Not monitored')}</SectionBadge> : null}
                    open={open.monitor} onOpenChange={(o) => setOpen((s) => ({ ...s, monitor: o }))}
                  >
                    <SwitchRow
                      id="cf-monitor" checked={f.monitor} onChange={(v) => set('monitor', v)}
                      label={t('Include this client in monitoring')}
                      hint={unparen(t('(off: its sites and traffic are never logged; its connections still are)'))}
                    />
                  </Section>

                  <Section
                    id="site" icon={Router} title={t('Site-to-site & server side')}
                    description={t('Networks behind this client and how the server reaches it')}
                    badge={f.routedIps.trim() ? <SectionBadge>{t('Site')}</SectionBadge> : null}
                    open={open.site} onOpenChange={(o) => setOpen((s) => ({ ...s, site: o }))}
                  >
                    <Field label={t('Networks behind this client')} htmlFor="cf-routedIps" error={err('routedIps')} hint={t('For a router or server that connects a whole LAN. The server routes these networks to this client. The device itself must forward traffic (IP forwarding on).')}>
                      <Input id="cf-routedIps" className="font-mono text-[13px]" placeholder={t('e.g. {example}', { example: '192.168.1.0/24' })} value={f.routedIps} aria-invalid={invalid('routedIps')} onChange={(e) => set('routedIps', e.target.value)} />
                    </Field>
                    <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                      <Field label={t('Server connects to')} htmlFor="cf-peerEndpoint" error={err('peerEndpoint')} hint={t('Only for peers with a fixed public address.')}>
                        <Input id="cf-peerEndpoint" className="font-mono text-[13px]" placeholder={t('Optional, e.g. {example}', { example: '203.0.113.5:51820' })} value={f.peerEndpoint} aria-invalid={invalid('peerEndpoint')} onChange={(e) => set('peerEndpoint', e.target.value)} />
                      </Field>
                      <Field label={t('Server-side keepalive')} htmlFor="cf-peerKeepalive" error={err('peerKeepalive')}>
                        <Addon unit={t('sec')}>
                          <Input id="cf-peerKeepalive" type="number" min={0} max={3600} className="pr-14" placeholder={t('Off')} value={f.peerKeepalive} aria-invalid={invalid('peerKeepalive')} onChange={(e) => set('peerKeepalive', e.target.value)} />
                        </Addon>
                      </Field>
                    </div>
                  </Section>

                  <Section
                    id="exit" icon={Globe} title={t('Internet exit')}
                    description={t('Let other devices go out to the internet through this one')}
                    badge={f.exitOn ? <SectionBadge>{t('Exit')}</SectionBadge> : null}
                    open={open.exit} onOpenChange={(o) => setOpen((s) => ({ ...s, exit: o }))}
                  >
                    {err('exit') && <Notice tone="danger">{err('exit')}</Notice>}
                    <SwitchRow
                      id="cf-exit-on" checked={f.exitOn} disabled={!!exitTaken && !f.exitOn}
                      onChange={(v) => set('exitOn', v)}
                      label={t('Other devices go out to the internet through this one')}
                      hint={unparen(t('(another Linux server you own, e.g. in another country)'))}
                    />
                    {exitTaken && (
                      <p className="text-[13px] text-muted-foreground">{t('"{name}" is already the internet exit of this network. A network has one.', { name: exitTaken.name })}</p>
                    )}
                    {f.exitOn && (
                      <>
                        <Field label={t('Who goes through it')}>
                          <ToggleGroup
                            type="single" variant="outline" size="sm" className="w-full"
                            value={f.exitAll ? 'all' : 'some'}
                            onValueChange={(v) => v && set('exitAll', v === 'all')}
                          >
                            <ToggleGroupItem value="all" data-who="all" className="h-auto min-h-8 flex-1 whitespace-normal py-1.5 data-[state=on]:bg-foreground data-[state=on]:text-background">{t('Every device on this network')}</ToggleGroupItem>
                            <ToggleGroupItem value="some" data-who="some" className="h-auto min-h-8 flex-1 whitespace-normal py-1.5 data-[state=on]:bg-foreground data-[state=on]:text-background">{t('Chosen groups and devices')}</ToggleGroupItem>
                          </ToggleGroup>
                          {!f.exitAll && (
                            <div className="max-h-64 overflow-y-auto rounded-lg border scroll-thin" data-exit-pick>
                              {groups.length > 0 && (
                                <>
                                  <div className="sticky top-0 z-10 border-b bg-muted/80 px-3 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur">{t('Groups')}</div>
                                  {groups.map((g) => (
                                    <PickRow key={`g${g.id}`} value={`g:${g.id}`} f={f} setF={setF}>
                                      <GroupDot color={g.color} /><span className="truncate">{g.name}</span>
                                    </PickRow>
                                  ))}
                                </>
                              )}
                              <div className="sticky top-0 z-10 border-y bg-muted/80 px-3 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur">{t('Devices')}</div>
                              {exitDevices.length
                                ? exitDevices.map((x) => (
                                  <PickRow key={`c${x.id}`} value={`c:${x.id}`} f={f} setF={setF}>
                                    <span className="truncate">{x.name}</span>
                                    <span className="ml-auto font-mono text-xs text-muted-foreground">{ip(x.address)}</span>
                                  </PickRow>
                                ))
                                : <div className="px-3 py-2.5 text-sm text-muted-foreground">{t('No other devices on this network yet.')}</div>}
                            </div>
                          )}
                        </Field>
                        <Field label={t('If it goes offline')} htmlFor="cf-exit-fb" hint={t('After saving, set that server up with the Linux one-line command from Connect. Only devices that send all their traffic through the VPN use the exit, over IPv4 (IPv6 to the internet is turned off for them).')}>
                          <Select value={f.exitFallback ? '1' : '0'} onValueChange={(v) => set('exitFallback', v === '1')}>
                            <SelectTrigger id="cf-exit-fb" className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="1">{t('Its devices go out directly from this server')}</SelectItem>
                              <SelectItem value="0">{t('Its devices have no internet until it is back')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                      </>
                    )}
                  </Section>
                </div>
              </div>
            )}
          </div>

          <SheetFooter className="mt-0 flex-row justify-end gap-2 border-t bg-background px-6 py-4">
            <Button variant="outline" onClick={requestClose}>{t('Cancel')}</Button>
            <Button type="submit" loading={saving} disabled={loading || !!loadError} data-a="save-client">
              {isNew && <Plus />}
              {isNew ? t('Create client') : t('Save changes')}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{children}</code>;
}

function PickRow({ value, f, setF, children }: { value: string; f: FormState; setF: React.Dispatch<React.SetStateAction<FormState>>; children: ReactNode }) {
  const checked = f.exitPicked.includes(value);
  const id = `cf-pick-${value.replace(':', '-')}`;
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => setF((s) => ({ ...s, exitPicked: v ? [...s.exitPicked, value] : s.exitPicked.filter((x) => x !== value) }))}
      />
      {children}
    </label>
  );
}
