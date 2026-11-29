// Public page behind a share link (/s/<token>): one tab per kind of device.
//   Phone or file: QR code, config download, copy, QR image.
//   Windows / macOS / Linux: a one-line command that installs WireGuard and connects.
// No sign-in and no app shell: everything comes from /api/share/<token>.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Clock, Copy, Download, Eye, Globe, Laptop, Lock, Monitor, QrCode, RefreshCw, Terminal } from 'lucide-react';
import { t, th, lang, LANGS, setLang, locale } from '@/i18n';
import { get, post, ApiError, errorMessage } from '@/lib/api';
import { copyText } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Notice } from '@/components/common';
import { CommandPanel, Steps, detectComputerOs, COMPUTER_OS, type ComputerOs } from '@/components/setup-command';

interface ShareData {
  name: string;
  expiresAt: number;
  oneTime: boolean;
  config: string;
  monitoring: { domains: boolean; connections: boolean; retentionDays: number; text: string } | null;
}

const token = decodeURIComponent(location.pathname.replace(/\/+$/, '').split('/').pop() || '');
const base = `/api/share/${encodeURIComponent(token)}`;
const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
const computer = detectComputerOs();

const when = (ts: number) => new Date(ts).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
const clock = (ts: number) => new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
/** Errors without a message of their own mean the link is gone. */
const linkError = (err: unknown) => (err instanceof ApiError && err.status !== 0 && !err.data?.error
  ? t('This link is invalid or has expired')
  : errorMessage(err));

type TabKey = 'phone' | ComputerOs;
const TABS: { key: TabKey; icon: typeof Monitor; label: () => string }[] = [
  { key: 'phone', icon: QrCode, label: () => t('Phone or file') },
  { key: 'windows', icon: Monitor, label: () => 'Windows' },
  { key: 'macos', icon: Laptop, label: () => 'macOS' },
  { key: 'linux', icon: Terminal, label: () => 'Linux' },
];

// The page claims a one-time link when it loads: ask once
let loadOnce: Promise<ShareData> | null = null;
const loadShare = () => (loadOnce ||= token ? get<ShareData>(base) : Promise.reject(new ApiError('', 404)));

export function SharePage() {
  const [state, setState] = useState<{ data?: ShareData; error?: string }>({});

  useEffect(() => {
    document.title = t('Set up your VPN');
    loadShare().then(
      (data) => { document.title = `${data.name} · ${t('VPN setup')}`; setState({ data }); },
      (err) => setState({ error: linkError(err) }),
    );
  }, []);

  const wide = !!computer && !!state.data;
  return (
    <div className="flex min-h-svh flex-col items-center bg-sidebar px-4 py-8 sm:py-16">
      <main className={cn('w-full', wide ? 'max-w-2xl' : 'max-w-md')}>
        {state.error ? <Unavailable error={state.error} /> : state.data ? <Ready data={state.data} /> : <Loading />}
        <LangSwitch />
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ states

function Header({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-4 px-5 pt-6 pb-5 sm:px-7">
      <img src="/logo.svg" alt="" width={48} height={48} className="size-12 shrink-0 rounded-[13px] shadow-card" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('VPN setup')}</div>
        <h1 className="mt-0.5 truncate text-xl font-semibold tracking-tight">{title}</h1>
        {sub && <div className="mt-1 text-sm text-muted-foreground">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

function Loading() {
  return (
    <Card className="gap-0 py-0 shadow-card" aria-busy="true" aria-label={t('Loading…')}>
      <div className="flex items-start gap-4 px-5 pt-6 pb-5 sm:px-7">
        <img src="/logo.svg" alt="" width={48} height={48} className="size-12 shrink-0 rounded-[13px] shadow-card" />
        <div className="grid flex-1 gap-2 pt-1"><Skeleton className="h-3 w-20" /><Skeleton className="h-6 w-44" /><Skeleton className="h-4 w-56" /></div>
      </div>
      <div className="grid gap-4 border-t px-5 py-6 sm:px-7">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="mx-auto size-52" />
      </div>
    </Card>
  );
}

function Unavailable({ error }: { error: string }) {
  useEffect(() => { document.title = `${t('Link unavailable')} · ${t('VPN setup')}`; }, []);
  return (
    <Card className="gap-0 py-0 shadow-card">
      <Header title={t('Link unavailable')} />
      <div className="flex flex-col items-center gap-4 border-t px-6 py-10 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-danger-soft text-danger"><AlertTriangle className="size-5" /></span>
        <p className="max-w-sm text-sm text-muted-foreground text-pretty">{t('{error}. Ask your administrator for a new link.', { error })}</p>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ the setup

function Ready({ data }: { data: ShareData }) {
  const [tab, setTab] = useState<TabKey>(computer || 'phone');
  const wide = !!computer;

  // One command works on any of the systems, once: it is made the first time a computer tab opens
  const [cmd, setCmd] = useState<any>(null);
  const [cmdError, setCmdError] = useState<string | null>(null);
  const loading = useRef<Promise<void> | null>(null);
  const loadCommand = () => {
    if (cmd || loading.current) return;
    setCmdError(null);
    loading.current = post(`${base}/connect-command`).then(setCmd, (err) => {
      loading.current = null;
      setCmdError(linkError(err));
    });
  };
  useEffect(() => { if (tab !== 'phone') loadCommand(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const sub = (
    <span className="inline-flex items-center gap-1.5">
      <Clock className="size-3.5 shrink-0" />
      {data.oneTime
        ? t('One-time link: works in this browser until {time}', { time: clock(data.expiresAt) })
        : t('Link valid until {time}', { time: when(data.expiresAt) })}
    </span>
  );

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <Header title={data.name} sub={sub} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)} className="gap-0 border-t">
        <div className="px-5 pt-5 sm:px-7">
          <TabsList aria-label={t('Device')} className="grid w-full grid-cols-2 gap-1 group-data-[orientation=horizontal]/tabs:h-auto sm:grid-cols-4">
            {TABS.map((x) => (
              <TabsTrigger key={x.key} value={x.key} className="h-8 gap-1.5">
                <x.icon />
                <span className="truncate">{x.label()}</span>
                {x.key === computer && <span className="sr-only"> {t('(this computer)')}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="phone" className="px-5 py-6 sm:px-7">
          <PhonePanel data={data} wide={wide} />
        </TabsContent>
        {COMPUTER_OS.map((os) => (
          <TabsContent key={os} value={os} className="px-5 py-6 sm:px-7">
            {cmd ? (
              <div className="grid gap-4">
                <CommandPanel
                  os={os}
                  cmd={cmd}
                  audience="user"
                  hint={t('Works once, on one computer, until {time}.', { time: when(cmd.expiresAt) })}
                />
                <p className="text-sm text-muted-foreground">
                  {th('Rather do it by hand? {link}', {
                    link: <button type="button" className="font-medium text-brand-text underline-offset-4 hover:underline" onClick={() => setTab('phone')}>{t('Download the config file')}</button>,
                  })}
                </p>
              </div>
            ) : cmdError ? (
              <Notice tone="danger" actions={<Button size="sm" variant="outline" className="bg-background" onClick={loadCommand}><RefreshCw />{t('Try again')}</Button>}>
                {cmdError}
              </Notice>
            ) : (
              <div className="grid gap-3" aria-busy="true">
                <p className="text-sm text-muted-foreground">{t('Creating a one-time command…')}</p>
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            )}
          </TabsContent>
        ))}
      </Tabs>

      {(data.oneTime || data.monitoring) && (
        <div className="grid gap-3 px-5 pb-6 sm:px-7">
          {data.oneTime && (
            <Notice tone="warning" icon={Clock}>
              {t('This link was opened once and now only works in this browser. Set up your device now: it stops working soon.')}
            </Notice>
          )}
          <MonitoringNotice m={data.monitoring} />
        </div>
      )}

      <div className="flex items-center gap-2 border-t bg-muted/40 px-5 py-3 text-[13px] text-muted-foreground sm:px-7">
        <Lock className="size-3.5 shrink-0" />
        {t('Keep this page private. The code gives access to the VPN.')}
      </div>
    </Card>
  );
}

function PhonePanel({ data, wide }: { data: ShareData; wide: boolean }) {
  const steps = (
    <Steps>
      {[
        th('Install the {app} app (App Store, Google Play, or wireguard.com).', { app: <strong>WireGuard</strong> }),
        isMobile
          ? t('Download the config below and open it with WireGuard, or scan the QR code from another screen.')
          : th('Open WireGuard on your phone, tap {plus} → {scan}. On a computer, download the config and import it.', { plus: <strong>+</strong>, scan: <strong>{t('Scan from QR code')}</strong> }),
        t('Turn the tunnel on. Done!'),
      ]}
    </Steps>
  );
  const qr = (
    <div className={cn('mx-auto w-full rounded-xl border bg-white p-3 shadow-card', wide ? 'max-w-[220px]' : 'max-w-[260px]')}>
      <img src={`${base}/qr.svg`} alt={t('WireGuard configuration QR code')} className="block aspect-square w-full" />
    </div>
  );
  const actions = (
    <div className="grid gap-2">
      <Button size="lg" className="w-full" asChild>
        <a href={`${base}/config`} download><Download />{t('Download config')}</a>
      </Button>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => copyText(data.config, t('Config copied'))}><Copy />{t('Copy config')}</Button>
        <Button variant="outline" asChild>
          <a href={`${base}/qr.png`} download><QrCode />{t('Save QR image')}</a>
        </Button>
      </div>
    </div>
  );

  if (wide) {
    return (
      <div className="grid items-start gap-6 sm:grid-cols-[220px_minmax(0,1fr)]">
        {qr}
        <div className="grid gap-5">{steps}{actions}</div>
      </div>
    );
  }
  return (
    <div className="grid gap-6">
      {steps}
      {isMobile ? <>{actions}{qr}</> : <>{qr}{actions}</>}
    </div>
  );
}

/** People are told when the VPN they are about to use is monitored (the admin can turn this off). */
function MonitoringNotice({ m }: { m: ShareData['monitoring'] }) {
  if (!m) return null;
  const what = m.domains && m.connections
    ? t('the sites you visit (domain names only, not pages or content) and the addresses your device connects to, with the amount of data')
    : m.domains ? t('the sites you visit (domain names only, not pages or content)')
      : t('the addresses your device connects to, with the amount of data');
  return (
    <Notice tone="info" icon={Eye} title={t('This VPN is monitored.')}>
      {t('While connected, it records {what}. Records are kept for {n} days.', { what, n: m.retentionDays })}
      {m.text && <div className="mt-2 whitespace-pre-line border-l-2 pl-3 text-foreground">{m.text}</div>}
    </Notice>
  );
}

/** Language choice under the card. */
function LangSwitch() {
  return (
    <div className="mt-8 flex items-center justify-center gap-2 text-[13px] text-muted-foreground" role="group" aria-label={t('Language')}>
      <Globe className="size-3.5" />
      {LANGS.map((l, i) => (
        <span key={l.key} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden>·</span>}
          {l.key === lang
            ? <span lang={l.key} aria-current="true" className="font-medium text-foreground">{l.label}</span>
            : <button type="button" lang={l.key} className="hover:text-foreground hover:underline underline-offset-4" onClick={() => setLang(l.key)}>{l.label}</button>}
        </span>
      ))}
    </div>
  );
}
