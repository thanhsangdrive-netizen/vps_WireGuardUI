// Connect dialog: phone (QR code), Windows / macOS / Linux (one-line command), file & share link.
// Contract: openConnect(client, { focusShare }) opens it from anywhere. focusShare opens the
// "File & link" tab and highlights the share link part. A client that keeps its private key on
// the device gets a config template instead (there is no QR code).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Copy, Download, Eye, EyeOff, FileText, Globe, Info, Laptop, Link2, Monitor, Smartphone, SquareTerminal, RefreshCw,
} from 'lucide-react';
import { t, th, locale } from '@/i18n';
import { api, del, post, errorMessage } from '@/lib/api';
import { notify, copyText } from '@/lib/notify';
import type { Client } from '@/lib/types';
import { cn } from '@/lib/utils';
import { openDialog, useClosable } from '@/components/dialogs';
import { CopyButton, Notice } from '@/components/common';
import { CommandPanel, Steps, COMPUTER_OS, type ComputerOs } from '@/components/setup-command';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { clientsChanged } from './shared';

export function openConnect(client: Client, opts: { focusShare?: boolean } = {}): void {
  if (client.keyMode === 'device') {
    openDialog((close) => <TemplateDialog client={client} close={close} />);
    return;
  }
  openDialog((close) => <ConnectDialog client={client} focusShare={!!opts.focusShare} close={close} />);
}

const CONNECT_TAB_KEY = 'wgui-connect-tab';
const TABS: { key: string; icon: typeof Monitor; label: () => string }[] = [
  { key: 'phone', icon: Smartphone, label: () => t('Phone') },
  { key: 'windows', icon: Monitor, label: () => 'Windows' },
  { key: 'macos', icon: Laptop, label: () => 'macOS' },
  { key: 'linux', icon: SquareTerminal, label: () => 'Linux' },
  { key: 'file', icon: Link2, label: () => t('File & link') },
];

const isComputer = (k: string): k is ComputerOs => (COMPUTER_OS as readonly string[]).includes(k);

function ConnectDialog({ client: c, focusShare, close }: { client: Client; focusShare: boolean; close: () => void }) {
  const d = useClosable(close);
  const [tab, setTabState] = useState(() => {
    if (focusShare) return 'file';
    if (c.exit) return 'linux'; // an internet exit is a Linux server
    let saved = 'phone';
    try { saved = localStorage.getItem(CONNECT_TAB_KEY) || 'phone'; } catch { /* storage blocked */ }
    return TABS.some((x) => x.key === saved) ? saved : 'phone';
  });
  const setTab = (k: string) => {
    setTabState(k);
    try { localStorage.setItem(CONNECT_TAB_KEY, k); } catch { /* storage blocked */ }
  };
  const [v] = useState(() => Date.now());

  // ------------------------------------------------ one command (works on any computer, once)
  const [cmd, setCmd] = useState<any>(null);
  const [cmdError, setCmdError] = useState<string | null>(null);
  const cmdLoading = useRef(false);
  const [linksActive, setLinksActive] = useState<number>(c.shareLinks || 0);
  const [revokable, setRevokable] = useState<boolean>(!!c.shareLinks);

  useEffect(() => {
    if (!isComputer(tab) || cmd || cmdError || cmdLoading.current) return;
    cmdLoading.current = true;
    post(`/api/clients/${c.id}/connect-command`)
      .then((r) => { setCmd(r); setRevokable(true); clientsChanged(); })
      .catch((err) => setCmdError(errorMessage(err)))
      .finally(() => { cmdLoading.current = false; });
  }, [tab, cmd, cmdError, c.id]);

  // ------------------------------------------------ config file
  const [config, setConfig] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const loadConfig = async () => {
    if (config !== null) return config;
    const text = await api<string>(`/api/clients/${c.id}/config`);
    setConfig(text);
    return text;
  };

  // ------------------------------------------------ share link
  const [hours, setHours] = useState('24');
  const [oneTime, setOneTime] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: number; oneTime: boolean } | null>(null);
  const [highlight, setHighlight] = useState(false);
  const shareRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusShare) return;
    const a = setTimeout(() => {
      shareRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      createRef.current?.focus({ preventScroll: true });
      setHighlight(true);
    }, 250);
    const b = setTimeout(() => setHighlight(false), 2200);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [focusShare]);

  useEffect(() => { if (link) linkRef.current?.select(); }, [link]);

  const createLink = async () => {
    setCreating(true);
    try {
      const res = await post(`/api/clients/${c.id}/share`, { hours: Number(hours), oneTime });
      setLink({ url: `${location.origin}${res.path}`, expiresAt: res.expiresAt, oneTime: res.oneTime });
      setLinksActive((n) => n + 1);
      setRevokable(true);
      clientsChanged();
    } catch (err) {
      notify.error(err);
    } finally {
      setCreating(false);
    }
  };

  const revokeAll = async () => {
    setRevoking(true);
    try {
      await del(`/api/clients/${c.id}/share`);
      setLink(null);
      setLinksActive(0);
      setRevokable(false);
      // The one-line command was a one-time link too: it no longer works
      setCmd(null);
      setCmdError(null);
      clientsChanged();
      notify.success(t('Share links revoked'));
    } catch (err) {
      notify.error(err);
    } finally {
      setRevoking(false);
    }
  };

  const fmtWhen = (ts: number) => new Date(ts).toLocaleString(locale);

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] grid-cols-1 gap-5 overflow-y-auto sm:max-w-2xl scroll-thin" data-dialog="connect">
        <DialogHeader>
          <DialogTitle>{t('Connect {name}', { name: c.name })}</DialogTitle>
          <DialogDescription>{t('Choose the device to set up.')}</DialogDescription>
        </DialogHeader>

        {!c.enabled && (
          <Notice tone="warning">{t('This client is disabled. Enable it so the device can connect.')}</Notice>
        )}
        {c.exit && (
          <Notice tone="brand" icon={Globe}>
            {t('This client is an internet exit. Set it up on that Linux server with the Linux command: its config also turns on forwarding and NAT there.')}
          </Notice>
        )}

        <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-5">
          <TabsList className="grid h-auto w-full grid-cols-5 group-data-[orientation=horizontal]/tabs:h-auto" aria-label={t('Device')}>
            {TABS.map((x) => (
              <TabsTrigger
                key={x.key}
                value={x.key}
                data-tab={x.key}
                className="h-auto min-w-0 flex-col gap-1 whitespace-normal px-1 py-1.5 text-[11.5px] leading-tight sm:flex-row sm:gap-1.5 sm:px-2.5 sm:text-sm"
                onClick={() => setTab(x.key)}
              >
                <x.icon />
                <span className="text-center">{x.label()}</span>
              </TabsTrigger>
            ))}
          </TabsList>

          {/* ------------------------------------------------ phone */}
          <TabsContent value="phone" data-panel="phone">
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start">
              <div className="flex flex-col items-center gap-2">
                <div className="rounded-xl border bg-card p-2.5 shadow-card">
                  <img
                    src={`/api/clients/${c.id}/qr.svg?v=${v}`}
                    alt={t('QR code containing the WireGuard configuration for {name}', { name: c.name })}
                    width={220}
                    height={220}
                    className="size-[220px] rounded-md"
                  />
                </div>
                <Button variant="ghost" size="sm" asChild>
                  <a href={`/api/clients/${c.id}/qr.png`} download><Download />{t('Save QR as PNG')}</a>
                </Button>
              </div>
              <div className="grid gap-4">
                <Steps>{[
                  th('Install {app} from the App Store or Google Play.', { app: <strong>WireGuard</strong> }),
                  th('Open it, tap {plus} → {scan} and point the camera at this code.', { plus: <strong>+</strong>, scan: <strong>{t('Scan from QR code')}</strong> }),
                  t('Turn the tunnel on. It shows up as online here within a few seconds.'),
                ]}</Steps>
                <Notice tone="warning" icon={AlertTriangle}>{t('This code contains the private key. Only show it to the device owner.')}</Notice>
                <p className="text-sm text-muted-foreground">
                  {th('Setting up a phone that is not with you? Send a link from {tab}.', {
                    tab: (
                      <button type="button" data-go="file" className="font-medium text-brand-text underline-offset-4 hover:underline" onClick={() => setTab('file')}>
                        {t('File & link')}
                      </button>
                    ),
                  })}
                </p>
              </div>
            </div>
          </TabsContent>

          {/* ------------------------------------------------ computers */}
          {COMPUTER_OS.map((os) => (
            <TabsContent key={os} value={os} data-panel={os}>
              {cmdError ? (
                <Notice tone="danger" actions={<Button size="sm" variant="outline" onClick={() => setCmdError(null)}><RefreshCw />{t('Try again')}</Button>}>
                  {cmdError}
                </Notice>
              ) : !cmd ? (
                <div className="grid gap-3" aria-busy="true">
                  <p className="text-sm text-muted-foreground">{t('Creating a one-time command…')}</p>
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-24 w-full rounded-lg" />
                </div>
              ) : (
                <CommandPanel
                  os={os}
                  cmd={cmd}
                  hint={t('Works once, on one computer, within {hours} hours. {revoke} in the File & link tab cancels it.', {
                    hours: Math.max(1, Math.round((cmd.expiresAt - Date.now()) / 3600000)),
                    revoke: t('Revoke all'),
                  })}
                />
              )}
            </TabsContent>
          ))}

          {/* ------------------------------------------------ file & link */}
          <TabsContent value="file" data-panel="file" className="grid min-w-0 grid-cols-1 gap-4">
            <Block icon={FileText} title={t('Config file')} description={th('For macOS, routers and other devices: import it in WireGuard with {import}.', { import: <strong className="font-medium text-foreground">{t('Import tunnel from file')}</strong> })}>
              <div className="flex flex-wrap gap-2">
                <Button asChild data-a="download-config">
                  <a href={`/api/clients/${c.id}/config`} download><Download />{t('Download .conf')}</a>
                </Button>
                <Button
                  variant="outline"
                  data-a="copy-config"
                  onClick={async () => {
                    try { await copyText(await loadConfig(), t('Config copied')); } catch (err) { notify.error(err); }
                  }}
                >
                  <Copy />{t('Copy config')}
                </Button>
                <Button
                  variant="ghost"
                  data-a="show-config"
                  aria-expanded={showConfig}
                  onClick={async () => {
                    if (!showConfig) { try { await loadConfig(); } catch (err) { notify.error(err); return; } }
                    setShowConfig((s) => !s);
                  }}
                >
                  {showConfig ? <EyeOff /> : <Eye />}{showConfig ? t('Hide') : t('Show')}
                </Button>
              </div>
              {showConfig && config !== null && <pre className="code-block max-h-72 overflow-auto scroll-thin" data-config>{config}</pre>}
            </Block>

            <div
              ref={shareRef}
              data-share
              className={cn('rounded-lg transition-shadow duration-500', highlight && 'ring-2 ring-primary ring-offset-2 ring-offset-background')}
            >
              <Block
                icon={Link2}
                title={t('Share link')}
                aside={linksActive > 0 ? <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand-text" data-share-count>{t('{n} active', { n: linksActive })}</span> : null}
                description={t('A private page with the QR code and download button, handy for sending to someone over chat.')}
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <Select value={hours} onValueChange={setHours}>
                    <SelectTrigger className="w-auto min-w-40" aria-label={t('Link valid for')} data-share-hours><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">{t('Valid 1 hour')}</SelectItem>
                      <SelectItem value="24">{t('Valid 24 hours')}</SelectItem>
                      <SelectItem value="168">{t('Valid 7 days')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-2">
                    <Switch id="share-once" checked={oneTime} onCheckedChange={setOneTime} data-share-once />
                    <Label htmlFor="share-once" className="font-normal">{t('One-time link')}</Label>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button ref={createRef} variant="outline" loading={creating} onClick={createLink} data-a="create-link"><Link2 />{t('Create link')}</Button>
                  {revokable && (
                    <Button variant="ghost" className="text-danger hover:bg-danger-soft hover:text-danger" loading={revoking} onClick={revokeAll} data-a="revoke-links">
                      {t('Revoke all')}
                    </Button>
                  )}
                </div>
                {link && (
                  <div className="grid gap-2" data-share-result>
                    <div className="flex gap-2">
                      <Input ref={linkRef} readOnly value={link.url} className="font-mono text-[13px]" aria-label={t('Share link')} onFocus={(e) => e.currentTarget.select()} />
                      <CopyButton value={link.url} variant="outline" size="default" showLabel label={t('Copy')} toast={t('Link copied')} />
                    </div>
                    <p className="text-[13px] text-muted-foreground">
                      {link.oneTime
                        ? t('Works once: the first browser that opens it can use it for 15 minutes, then it stops working. Unused, it expires {date}.', { date: fmtWhen(link.expiresAt) })
                        : t('Expires {date}. Anyone with the link can set up this device.', { date: fmtWhen(link.expiresAt) })}
                    </p>
                  </div>
                )}
              </Block>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function Block({ icon: Icon, title, description, aside, children }: { icon: typeof Info; title: ReactNode; description?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-3.5 rounded-lg border p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icon className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{title}</h3>
            {aside}
          </div>
          {description && <p className="mt-0.5 text-[13px] text-muted-foreground text-pretty">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ device-held key: template

function TemplateDialog({ client: c, close }: { client: Client; close: () => void }) {
  const d = useClosable(close);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<string>(`/api/clients/${c.id}/config`).then(setText).catch((err) => setError(errorMessage(err)));
  }, [c.id]);
  const code = (s: ReactNode) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{s}</code>;
  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] grid-cols-1 gap-5 overflow-y-auto sm:max-w-2xl scroll-thin" data-dialog="template">
        <DialogHeader>
          <DialogTitle>{t('Set up {name}', { name: c.name })}</DialogTitle>
          <DialogDescription>{t('This device keeps its own private key, so there is no QR code.')}</DialogDescription>
        </DialogHeader>
        <Steps>{[
          t('Copy or download the template below to the device.'),
          th('Replace {placeholder} with the private key that belongs to the public key {key}.', {
            placeholder: code('<paste-this-device-private-key-here>'),
            key: code(`${String(c.publicKey).slice(0, 12)}…`),
          }),
          th('Import it into WireGuard (or save it as {path} on Linux) and bring the tunnel up.', { path: code('/etc/wireguard/wg0.conf') }),
        ]}</Steps>
        {error
          ? <Notice tone="danger">{error}</Notice>
          : text === null
            ? <Skeleton className="h-48 w-full rounded-lg" />
            : <pre className="code-block max-h-80 overflow-auto scroll-thin" data-config>{text}</pre>}
        {c.routedIps && (
          <Notice icon={Info}>
            {th('This client routes {ips}. On the device, enable IP forwarding ({cmd}) so the LAN behind it is reachable.', {
              ips: code(c.routedIps),
              cmd: code('sysctl -w net.ipv4.ip_forward=1'),
            })}
          </Notice>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={text === null} onClick={() => text !== null && copyText(text, t('Template copied'))}><Copy />{t('Copy')}</Button>
          <Button asChild autoFocus>
            <a href={`/api/clients/${c.id}/config`} download><Download />{t('Download template')}</a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
