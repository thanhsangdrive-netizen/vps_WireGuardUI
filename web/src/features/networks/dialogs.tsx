// Network dialogs and actions: add a network, import a WireGuard config, view the server config,
// restart, rotate the server key, delete. Used by the networks list and the network page.

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, ChevronRight, FileUp, Info, Plus, Server, Upload } from 'lucide-react';
import { t, th, tServer } from '@/i18n';
import { post, del, errorMessage, ApiError } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { notify, notifyResult } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { CopyButton, Field, Notice } from '@/components/common';
import { openDialog, useClosable, confirm } from '@/components/dialogs';
import { networksChanged } from './lib';

type Iface = any;

/** Field errors from the server ({ field }) or one message for the whole form. */
export function useFormErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState('');
  return {
    errors,
    general,
    clear: () => { setErrors({}); setGeneral(''); },
    clearField: (k: string) => setErrors((e) => (e[k] ? { ...e, [k]: '' } : e)),
    show: (err: unknown, fields: string[]) => {
      const field = err instanceof ApiError ? err.field : undefined;
      if (field && fields.includes(field)) {
        setErrors({ [field]: errorMessage(err) });
        setGeneral('');
        setTimeout(() => document.querySelector<HTMLElement>(`[name="${field}"]`)?.focus(), 0);
      } else {
        setErrors({});
        setGeneral(errorMessage(err));
      }
    },
  };
}

function Chip({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 items-center rounded-full border bg-background px-3 text-xs font-medium text-foreground/80 transition-colors hover:border-foreground/25 hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {children}
    </button>
  );
}
export { Chip as PresetChip };

// ------------------------------------------------------------------ add a network

function suggestion(list: Iface[]) {
  const names = new Set(list.map((x) => x.iface));
  let n = 1;
  while (names.has(`wg${n}`)) n++;
  const ports = new Set(list.map((x) => x.port));
  let port = list.length ? Math.max(...list.map((x) => x.port)) + 10 : 51820;
  while (ports.has(port)) port++;
  const used = new Set(list.map((x) => String(x.address).split('.').slice(0, 2).join('.')));
  let octet = 8;
  while (used.has(`10.${octet}`) && octet < 250) octet++;
  return { name: `wg${n}`, port: String(port), address: `10.${octet}.0.1/24` };
}

function nextHoneyRouterNumber(usedNames: Set<string>) {
  for (let n = 1; n <= 85; n++) {
    if (!usedNames.has(`wg-honey-r${n}`)) return n;
  }
  return 1;
}

function honeyPreset(routerNo: number, host: string) {
  const n = Math.max(1, Math.min(85, Math.trunc(routerNo) || 1));
  const octet = 170 + n;
  return {
    name: `wg-honey-r${n}`,
    port: String(51820 + n),
    address: `10.78.${octet}.1/30`,
    host,
    allowedIps: `10.78.${octet}.1/32, 172.30.${octet}.0/24`,
  };
}

function AddNetworkDialog({ list, onCreated, close }: { list: Iface[]; onCreated?: (s: Iface) => void; close: () => void }) {
  const d = useClosable(close);
  const inventory = useApiQuery<{ interfaces: { name: string }[] }>('/api/honey-routing/inventory');
  const [mode, setMode] = useState<'standard' | 'honey'>('standard');
  const [routerNo, setRouterNo] = useState(() => String(nextHoneyRouterNumber(new Set(list.map((x) => x.iface)))));
  const [form, setForm] = useState(() => {
    const sug = suggestion(list);
    return { ...sug, host: list[0]?.host || '', allowedIps: '0.0.0.0/0, ::/0' };
  });
  const [busy, setBusy] = useState(false);
  const fe = useFormErrors();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => { setForm({ ...form, [k]: e.target.value }); fe.clearField(k); };
  const isHoney = mode === 'honey' || /^wg-honey-/i.test(form.name.trim());

  const allUsedNames = () => new Set([
    ...list.map((x) => String(x.iface || '')),
    ...(inventory.data?.interfaces || []).map((x) => String(x.name || '')),
  ]);

  const selectMode = (nextMode: 'standard' | 'honey') => {
    setMode(nextMode);
    fe.clear();
    if (nextMode === 'honey') {
      const nextNo = nextHoneyRouterNumber(allUsedNames());
      setRouterNo(String(nextNo));
      setForm((prev) => honeyPreset(nextNo, prev.host || list[0]?.host || ''));
    } else {
      const sug = suggestion(list);
      setForm((prev) => ({ ...sug, host: prev.host || list[0]?.host || '', allowedIps: '0.0.0.0/0, ::/0' }));
    }
  };

  const applyRouterNumber = (raw: string) => {
    setRouterNo(raw);
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1 && n <= 85) {
      setForm((prev) => honeyPreset(n, prev.host));
      fe.clear();
    }
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = { ...form, port: Number(form.port), ...(isHoney ? { table: 'off' } : {}) };
      const res = await post('/api/interfaces', payload);
      d.dismiss();
      notifyResult(res, t('{name} created. Open {port}/udp in your cloud firewall', { name: res.settings.iface, port: res.settings.port }));
      networksChanged();
      onCreated?.(res.settings);
    } catch (err) {
      fe.show(err, ['name', 'port', 'address', 'host', 'allowedIps']);
      setBusy(false);
    }
  }

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Add a network')}</DialogTitle>
          <DialogDescription>{t('A separate VPN with its own port, subnet and keys, for another team, a site-to-site link or guests. Existing networks restart briefly to update their firewall rules.')}</DialogDescription>
        </DialogHeader>
        <form id="add-network-form" className="grid items-start gap-5 sm:grid-cols-2" onSubmit={submit} noValidate>
          <div className="grid gap-1.5 sm:col-span-2">
            <span className="text-sm font-medium">{t('Server template')}</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => selectMode('standard')}
                className={cn(
                  'rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  mode === 'standard' ? 'border-foreground/40 bg-muted/60' : 'bg-background hover:bg-muted/30',
                )}
              >
                <span className="block text-sm font-semibold">{t('Standard VPN')}</span>
                <span className="block font-mono text-xs text-muted-foreground">wg1 · 10.x.0.1/24</span>
              </button>
              <button
                type="button"
                onClick={() => selectMode('honey')}
                className={cn(
                  'rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  mode === 'honey' ? 'border-foreground/40 bg-muted/60' : 'bg-background hover:bg-muted/30',
                )}
              >
                <span className="block text-sm font-semibold">{t('Honey Router (wg-honey-*)')}</span>
                <span className="block font-mono text-xs text-muted-foreground">wg-honey-rN · Table=off</span>
              </button>
            </div>
          </div>
          {mode === 'honey' && (
            <Field
              label={t('Router number (1-85)')}
              htmlFor="an-router-no"
              hint={t('Automatically fills interface name, UDP port, /30 tunnel subnet, Table = off, and MTU 1420.')}
              className="sm:col-span-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="an-router-no"
                  type="number"
                  min={1}
                  max={85}
                  value={routerNo}
                  onChange={(e) => applyRouterNumber(e.target.value)}
                  className="w-28 font-mono"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <Chip key={n} onClick={() => applyRouterNumber(String(n))}>R{n}</Chip>
                  ))}
                </div>
              </div>
            </Field>
          )}
          {fe.general && <Notice tone="danger" className="sm:col-span-2">{fe.general}</Notice>}
          {isHoney && (
            <Notice tone="info" icon={Info} className="sm:col-span-2">
              {t('Honey tunnels automatically use Table = off and start independently without restarting existing networks, protecting VPS SSH and services.')}
            </Notice>
          )}
          <Field label={t('Interface name')} htmlFor="an-name" hint={t("Shown as the network's name, e.g. wg1.")} error={fe.errors.name}>
            <Input id="an-name" name="name" className="font-mono" value={form.name} onChange={set('name')} autoFocus autoComplete="off" aria-invalid={!!fe.errors.name} />
          </Field>
          <Field label={t('Listen port (UDP)')} htmlFor="an-port" error={fe.errors.port}>
            <Input id="an-port" name="port" type="number" min={1} max={65535} value={form.port} onChange={set('port')} aria-invalid={!!fe.errors.port} />
          </Field>
          <Field label={t('VPN subnet (IPv4)')} htmlFor="an-addr" hint={t('Must not overlap other networks or your LANs.')} error={fe.errors.address} className="sm:col-span-2">
            <Input id="an-addr" name="address" className="font-mono" value={form.address} onChange={set('address')} aria-invalid={!!fe.errors.address} />
          </Field>
          <Field label={t('Public address (endpoint)')} htmlFor="an-host" error={fe.errors.host} className="sm:col-span-2">
            <Input id="an-host" name="host" className="font-mono" value={form.host} placeholder="vpn.example.com" onChange={set('host')} aria-invalid={!!fe.errors.host} />
          </Field>
          <Field label={t('Default allowed IPs for clients')} htmlFor="an-allowed" error={fe.errors.allowedIps} className="sm:col-span-2">
            <Input id="an-allowed" name="allowedIps" className="font-mono" value={form.allowedIps} onChange={set('allowedIps')} aria-invalid={!!fe.errors.allowedIps} />
            <div className="flex flex-wrap gap-1.5">
              <Chip onClick={() => setForm({ ...form, allowedIps: '0.0.0.0/0, ::/0' })}>{t('All traffic')}</Chip>
              <Chip onClick={() => setForm({ ...form, allowedIps: form.address.replace(/\.\d+\/(\d+)$/, '.0/$1') })}>{t('VPN subnet only')}</Chip>
            </div>
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
          <Button type="submit" form="add-network-form" loading={busy}><Plus />{t('Create network')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openAddNetwork(list: Iface[], opts: { onCreated?: (s: Iface) => void } = {}) {
  openDialog((close) => <AddNetworkDialog list={list} onCreated={opts.onCreated} close={close} />);
}

// ------------------------------------------------------------------ import a config

const IMPORT_PLACEHOLDER = '[Interface]\nPrivateKey = …\nAddress = 10.66.66.1/24\nListenPort = 51820\n\n### Client alice\n[Peer]\nPublicKey = …\nAllowedIPs = 10.66.66.2/32';

function ImportDialog({ s, onDone, close }: { s: Iface; onDone?: () => void; close: () => void }) {
  const d = useClosable(close);
  const [text, setText] = useState('');
  const [replaceServer, setReplaceServer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fe = useFormErrors();

  const loadFile = async (f?: File | null) => {
    if (!f) return;
    setText(await f.text());
    fe.clear();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (replaceServer) {
      const ok = await confirm({
        title: t('Replace the server key and addresses of {name}?', { name: s.iface }),
        message: t('{name} takes over the key, port and subnet from the pasted config. Clients already on {name} ({n}) will need new configs.', { name: s.iface, n: s.clients }),
        confirmLabel: t('Import and take over'),
        danger: s.clients > 0,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await post(`/api/interfaces/${s.id}/import`, { text, replaceServer });
      setResult(res);
      networksChanged();
      notify.success(res.imported === 1
        ? t('Imported {n} client into {name}', { n: res.imported, name: s.iface })
        : t('Imported {n} clients into {name}', { n: res.imported, name: s.iface }));
      onDone?.();
    } catch (err) {
      fe.show(err, ['text']);
    } finally {
      setBusy(false);
    }
  }

  const one = result?.imported === 1;
  const summary = !result ? '' : result.serverReplaced
    ? (one ? t('Imported {n} client and the server key/addresses.', { n: result.imported }) : t('Imported {n} clients and the server key/addresses.', { n: result.imported }))
    : (one ? t('Imported {n} client.', { n: result.imported }) : t('Imported {n} clients.', { n: result.imported }));

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Import into {name}', { name: s.iface })}</DialogTitle>
          <DialogDescription>{t('Bring peers over from an existing WireGuard server config (wg0.conf from another script or server).')}</DialogDescription>
        </DialogHeader>
        <form id="import-form" className="grid min-w-0 gap-4" onSubmit={submit} noValidate>
          {fe.general && <Notice tone="danger">{fe.general}</Notice>}
          <Field label={t('Server config')} htmlFor="imp-text" error={fe.errors.text}>
            <div
              className={cn('relative rounded-md', dragging && 'ring-[3px] ring-ring/50')}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); loadFile(e.dataTransfer.files?.[0]); }}
            >
              <Textarea
                id="imp-text"
                name="text"
                rows={11}
                spellCheck={false}
                value={text}
                placeholder={IMPORT_PLACEHOLDER}
                onChange={(e) => { setText(e.target.value); fe.clearField('text'); }}
                className="max-h-[45vh] min-h-48 font-mono text-[12.5px] leading-relaxed"
                aria-invalid={!!fe.errors.text}
                disabled={!!result}
              />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button variant="outline" size="sm" className="w-fit" onClick={() => fileRef.current?.click()} disabled={!!result}><FileUp />{t('Load file…')}</Button>
              <input ref={fileRef} type="file" accept=".conf,text/plain" hidden onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = ''; }} />
              <span className="text-[13px] text-muted-foreground">
                {th('Comments above each [Peer] (e.g. {example}) become client names.', { example: <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground">### Client alice</code> })}
              </span>
            </div>
          </Field>
          <label className="flex items-start gap-3 rounded-lg border p-3.5 text-sm">
            <Switch checked={replaceServer} onCheckedChange={setReplaceServer} disabled={!!result} className="mt-0.5" />
            <span>
              {th("Take over this config's server key, port and subnet {note}", { note: <span className="text-muted-foreground">{t('(devices keep working without any change)')}</span> })}
            </span>
          </label>
          <Notice tone="info" icon={Info}>
            {th('Imported peers keep their own private keys, so they appear as {ownKey} clients: no QR codes, but they connect exactly as before. Use {generate} later if you want QR codes for them.', {
              ownKey: <strong>{t('Own key')}</strong>,
              generate: <em>{t('Generate keys on server')}</em>,
            })}
          </Notice>
          {result && (
            <div className="grid gap-2 rounded-lg border bg-muted/40 p-4 text-sm" role="status">
              <div className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4 shrink-0 text-success" />{summary}</div>
              {result.skipped.map((x: any, i: number) => (
                <div key={i} className="text-muted-foreground">{t('Skipped “{name}”: {reason}', { name: x.name, reason: tServer(x.reason) })}</div>
              ))}
              {result.warning && <Notice tone="warning">{tServer(result.warning)}</Notice>}
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={d.dismiss}>{t('Close')}</Button>
          {!result && <Button type="submit" form="import-form" loading={busy}><Upload />{t('Import')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openImport(s: Iface, opts: { onDone?: () => void } = {}) {
  openDialog((close) => <ImportDialog s={s} onDone={opts.onDone} close={close} />);
}

function ImportPickerDialog({ list, onPick, close }: { list: Iface[]; onPick: (s: Iface) => void; close: () => void }) {
  const d = useClosable(close);
  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Import into which network?')}</DialogTitle>
          <DialogDescription>{t('Peers from the pasted config are added as clients of the network you pick.')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {list.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => { d.dismiss(); onPick(s); }}
              className="group flex w-full items-center gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/60 text-muted-foreground"><Server className="size-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{s.iface}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {s.network} · {t('port {port}', { port: s.port })} · {s.clients === 1 ? t('{n} client', { n: s.clients }) : t('{n} clients', { n: s.clients })}
                </span>
              </span>
              <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** With one network import straight into it; with several, ask which one first. */
export function pickAndImport(list: Iface[], opts: { onDone?: () => void } = {}) {
  if (!list.length) return;
  if (list.length === 1) { openImport(list[0], opts); return; }
  openDialog((close) => <ImportPickerDialog list={list} onPick={(s) => openImport(s, opts)} close={close} />);
}

// ------------------------------------------------------------------ server config

function ServerConfigDialog({ s, close }: { s: Iface; close: () => void }) {
  const d = useClosable(close);
  const { data, error, isLoading } = useApiQuery<{ text: string }>(`/api/interfaces/${s.id}/config`, { staleTime: 0 });
  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-mono">{s.iface}.conf</DialogTitle>
          <DialogDescription>{t('Generated server config (keys hidden)')}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="grid gap-2 rounded-lg border p-4">{[70, 55, 62, 40, 80, 50].map((w, i) => <Skeleton key={i} className="h-3.5" style={{ width: `${w}%` }} />)}</div>
        ) : error ? (
          <Notice tone="danger">{errorMessage(error)}</Notice>
        ) : (
          <pre className="code-block min-h-0 overflow-auto whitespace-pre scroll-thin">{data?.text}</pre>
        )}
        <DialogFooter>
          {data?.text && <CopyButton value={data.text} variant="outline" size="default" showLabel label={t('Copy')} />}
          <Button onClick={d.dismiss}>{t('Close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openServerConfig(s: Iface) {
  openDialog((close) => <ServerConfigDialog s={s} close={close} />);
}

// ------------------------------------------------------------------ actions

/** Restart after asking. Resolves true when it restarted. */
export async function restartNetwork(s: Iface, setBusy?: (b: boolean) => void) {
  const ok = await confirm({
    title: t('Restart {name}?', { name: s.iface }),
    message: t('Its clients disconnect for a moment and reconnect automatically.'),
    confirmLabel: t('Restart'),
  });
  if (!ok) return false;
  setBusy?.(true);
  try {
    const res = await post(`/api/interfaces/${s.id}/restart`);
    notifyResult(res, t('{name} restarted', { name: s.iface }));
    networksChanged();
    return true;
  } catch (err) {
    notify.error(err);
    return false;
  } finally {
    setBusy?.(false);
  }
}

export async function rotateServerKey(s: Iface) {
  const ok = await confirm({
    title: t('Rotate the server key of {name}?', { name: s.iface }),
    message: t('A new server key pair is generated. All {n} devices on {name} stop connecting until they import their updated config (QR codes and templates change). Do this if the server key may have leaked.', { n: s.clients, name: s.iface }),
    confirmLabel: t('Rotate server key'),
    danger: true,
  });
  if (!ok) return false;
  try {
    const res = await post(`/api/interfaces/${s.id}/rotate-keys`);
    notifyResult(res, t('Server key rotated. Send every device its new config'));
    networksChanged();
    return true;
  } catch (err) {
    notify.error(err);
    return false;
  }
}

/** Delete after asking. A network that still has clients cannot go: offer to show them instead. */
export async function deleteNetwork(s: Iface) {
  if (s.clients) {
    const show = await confirm({
      title: t('Delete {name}?', { name: s.iface }),
      message: t('{name} still has {n} clients. Delete them or move them to another network first.', { name: s.iface, n: s.clients }),
      confirmLabel: t('Show clients'),
    });
    if (show) location.hash = `#/clients?iface=${s.id}`;
    return false;
  }
  const ok = await confirm({
    title: t('Delete {name}?', { name: s.iface }),
    message: t('The network is stopped and its config file removed. Port {port}/udp is no longer used.', { port: s.port }),
    confirmLabel: t('Delete network'),
    danger: true,
    typeToConfirm: s.iface,
  });
  if (!ok) return false;
  try {
    const res = await del(`/api/interfaces/${s.id}`);
    notifyResult(res, t('{name} deleted', { name: s.iface }));
    networksChanged();
    return true;
  } catch (err) {
    notify.error(err);
    return false;
  }
}

