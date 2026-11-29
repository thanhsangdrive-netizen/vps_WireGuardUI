// First-run setup guide: welcome → admin password → server address → first device →
// connect it (QR code or one-line command, waiting until it really connects) → done.
//
//   openOnboarding()                 // from the user menu, the palette or the dashboard
//   openOnboarding({ auto: true })   // opened by itself on a fresh install (/api/onboarding autoOpen)
//
// Closing a guide that opened by itself means "not now": it does not open on its own again.

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Check, ChevronLeft, LayoutGrid, Laptop, Loader2, Monitor, Network, Plus, ShieldCheck, Smartphone, Terminal, Info,
  type LucideIcon,
} from 'lucide-react';
import { t, th, lang, LANGS, setLang } from '@/i18n';
import { get, post, put, errorMessage, ApiError } from '@/lib/api';
import { useApiQuery, refreshAll, invalidate } from '@/lib/query';
import { notify, notifyResult } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { useOptionalApp } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Notice, PasswordInput } from '@/components/common';
import { openDialog, useClosable } from '@/components/dialogs';
import { CommandPanel, Steps, type ComputerOs } from '@/components/setup-command';
import { openClientForm } from '@/features/clients/client-form';

type StepKey = 'welcome' | 'password' | 'address' | 'device' | 'connect' | 'done';
type DeviceKey = 'phone' | ComputerOs;

const STEP_LABELS: Record<StepKey, () => string> = {
  welcome: () => t('Welcome'),
  password: () => t('Password'),
  address: () => t('Server address'),
  device: () => t('First device'),
  connect: () => t('Connect'),
  done: () => t('Done'),
};

const DEVICES: { key: DeviceKey; icon: LucideIcon; label: () => string }[] = [
  { key: 'phone', icon: Smartphone, label: () => t('Phone or tablet') },
  { key: 'windows', icon: Monitor, label: () => 'Windows' },
  { key: 'macos', icon: Laptop, label: () => 'macOS' },
  { key: 'linux', icon: Terminal, label: () => 'Linux' },
];

let isOpen = false;

/** Open the setup guide (once: a second call while it is open does nothing). */
export function openOnboarding(opts: { auto?: boolean } = {}): void {
  if (isOpen) return;
  isOpen = true;
  openDialog((close) => <Onboarding auto={!!opts.auto} close={() => { isOpen = false; close(); }} />);
}

function Onboarding({ auto, close }: { auto: boolean; close: () => void }) {
  const app = useOptionalApp();
  const finished = useRef(false);
  const d = useClosable(() => {
    // Closing the guide that opened by itself means "not now": don't open it again on its own
    if (!finished.current && auto) put('/api/onboarding', { dismissed: true }).catch(() => {});
    refreshAll();
    close();
  });
  const me = useApiQuery<any>('/api/auth/me', { staleTime: 0 });
  const ifacesQ = useApiQuery<any[]>('/api/interfaces', { staleTime: 0 });

  // The steps are fixed when the guide opens (changing the password must not shift them)
  const [steps, setSteps] = useState<StepKey[] | null>(null);
  const [iface, setIface] = useState<any>(null);
  useEffect(() => {
    if (steps || !me.data || !ifacesQ.data) return;
    const withPassword = !!me.data.initialPassword && !me.data.user?.sso;
    setSteps(['welcome', ...(withPassword ? ['password' as const] : []), 'address', 'device', 'connect', 'done']);
    setIface(ifacesQ.data[0] || null);
  }, [me.data, ifacesQ.data, steps]);

  const loadError = me.error || ifacesQ.error;
  useEffect(() => {
    if (loadError) { notify.error(loadError); d.dismiss(); }
  }, [loadError]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        onInteractOutside={(e) => e.preventDefault()}
      >
        {steps && iface ? (
          <Guide steps={steps} iface={iface} setIface={setIface} finished={finished} app={app} dismiss={d.dismiss} ifaceCount={ifacesQ.data?.length || 1} />
        ) : (
          <>
            <DialogHeader className="border-b px-6 py-4">
              <DialogTitle>{t('Quick setup')}</DialogTitle>
              <DialogDescription className="sr-only">{t('Setup guide')}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 p-6" aria-busy="true">
              <Skeleton className="mx-auto size-14 rounded-2xl" />
              <Skeleton className="mx-auto h-6 w-64" />
              <Skeleton className="mx-auto h-4 w-80 max-w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Guide({ steps, iface, setIface, finished, app, dismiss, ifaceCount }: {
  steps: StepKey[];
  iface: any;
  setIface: (s: any) => void;
  finished: React.RefObject<boolean>;
  app: ReturnType<typeof useOptionalApp>;
  dismiss: () => void;
  ifaceCount: number;
}) {
  const [i, setI] = useState(0);
  const step = steps[i];
  const [client, setClient] = useState<any>(null);
  const [device, setDevice] = useState<DeviceKey>('phone');
  const [cmd, setCmd] = useState<any>(null);
  const [cmdError, setCmdError] = useState('');
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);

  // Form values
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [host, setHost] = useState(() => iface.host || location.hostname);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DeviceKey>('phone');

  const go = (n: number) => {
    setErrors({});
    setGeneral('');
    setI(Math.max(0, Math.min(steps.length - 1, n)));
  };
  const next = () => go(i + 1);
  const back = () => go(i - 1);
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [i]);

  // Reaching the end marks the guide as done
  useEffect(() => {
    if (step === 'done' && !finished.current) {
      finished.current = true;
      put('/api/onboarding', { done: true }).catch(() => {});
    }
  }, [step, finished]);

  // Computers: a one-time setup command (made once, reused when switching systems)
  useEffect(() => {
    if (step !== 'connect' || device === 'phone' || cmd || !client) return;
    let gone = false;
    setCmdError('');
    post(`/api/clients/${client.id}/connect-command`)
      .then((c) => { if (!gone) setCmd(c); })
      .catch((err) => { if (!gone) setCmdError(errorMessage(err)); });
    return () => { gone = true; };
  }, [step, device, cmd, client]);

  // Wait until the device really connects
  useEffect(() => {
    if (step !== 'connect' || connected || !client) return;
    const timer = setInterval(async () => {
      try {
        const c = await get(`/api/clients/${client.id}`);
        if (c.online || c.lastHandshake) {
          setConnected(true);
          notify.success(t('{name} is connected', { name: client.name }));
        }
      } catch { /* try again */ }
    }, 2500);
    return () => clearInterval(timer);
  }, [step, connected, client]);

  const fail = (err: unknown, fields: string[]) => {
    const field = err instanceof ApiError ? err.field : (err as any)?.field;
    if (field && fields.includes(field)) {
      setErrors({ [field]: errorMessage(err) });
      setGeneral('');
      setTimeout(() => document.getElementById(`ob-${field}`)?.focus(), 0);
    } else {
      setErrors({});
      setGeneral(errorMessage(err));
    }
  };

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    try {
      if (step === 'password') {
        await post('/api/auth/password', { current, password });
        app?.setInitialPassword(false);
        invalidate('/api/auth/me');
        app?.refreshStatus();
        notify.success(t('Password changed. Other sessions were signed out'));
      } else if (step === 'address') {
        const h = host.trim();
        if (!h) throw Object.assign(new Error(t('Enter the domain name or IP address of this server')), { field: 'host' });
        if (h !== iface.host) {
          const res = await put(`/api/interfaces/${iface.id}`, { host: h });
          setIface({ ...iface, host: h });
          notifyResult(res, t('Address saved'));
          invalidate('/api/interfaces');
          invalidate('/api/status');
        }
      } else if (step === 'device') {
        const n = name.trim();
        if (!n) throw Object.assign(new Error(t('Give the device a name')), { field: 'name' });
        setDevice(kind);
        if (!client) {
          const res = await post('/api/clients', { name: n, interfaceId: iface.id });
          notifyResult(res);
          setClient(res.client);
        } else if (n !== client.name) {
          const res = await put(`/api/clients/${client.id}`, { name: n });
          setClient(res.client);
        }
      }
      next();
    } catch (err) {
      fail(err, ['current', 'password', 'host', 'name']);
    } finally {
      setBusy(false);
    }
  }

  const finishTo = (where: 'client' | '2fa' | 'groups' | 'map') => {
    dismiss();
    if (where === 'client') {
      if (app) app.newClient();
      else openClientForm(null, { onSaved: () => refreshAll() });
    } else {
      location.hash = { '2fa': '#/settings?section=account', groups: '#/groups', map: '#/networks/map' }[where];
    }
  };

  // ---------------------------------------------------------------- steps
  let body: ReactNode = null;
  let foot: ReactNode = null;
  const backBtn = <Button variant="ghost" onClick={back}><ChevronLeft />{t('Back')}</Button>;

  if (step === 'welcome') {
    body = (
      <div className="flex flex-col items-center text-center">
        <img src="/logo.svg" alt="" width={56} height={56} className="size-14 rounded-2xl shadow-card" />
        <h2 className="mt-5 text-xl font-semibold tracking-tight text-balance">{t('Welcome! Let’s set up your VPN')}</h2>
        <p className="mt-2 max-w-md text-sm text-muted-foreground text-pretty">{t('It takes about two minutes: check the server address, add your first device and connect it.')}</p>
        <ul className="mt-6 grid w-full max-w-md gap-2 text-left">
          {steps.slice(1, -1).map((s, n) => (
            <li key={s} className="flex items-center gap-3 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-sm">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand-text">{n + 1}</span>
              {STEP_LABELS[s]()}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-1 text-sm text-muted-foreground" role="group" aria-label={t('Language')}>
          <span className="mr-1">{t('Language')}:</span>
          {LANGS.map((l) => (l.key === lang ? (
            <span key={l.key} className="rounded-md bg-muted px-2 py-0.5 font-medium text-foreground">{l.label}</span>
          ) : (
            <button key={l.key} type="button" className="rounded-md px-2 py-0.5 font-medium text-brand-text hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => setLang(l.key)}>{l.label}</button>
          )))}
        </div>
      </div>
    );
    foot = (
      <>
        <Button variant="ghost" onClick={dismiss}>{t('Later')}</Button>
        <span className="flex-1" />
        <Button onClick={next} autoFocus>{t('Start')}</Button>
      </>
    );
  } else if (step === 'password') {
    body = (
      <form id="ob-form" className="grid gap-5" onSubmit={submit} noValidate>
        <StepHeading title={t('Change the admin password')} text={t('You signed in with the password the installer generated. Choose your own so only you know it.')} />
        {general && <Notice tone="danger">{general}</Notice>}
        <Field label={t('Current password')} htmlFor="ob-current" hint={t('The one you just signed in with.')} error={errors.current}>
          <PasswordInput id="ob-current" name="current" autoComplete="current-password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} aria-invalid={!!errors.current} />
        </Field>
        <Field label={t('New password')} htmlFor="ob-password" hint={t('At least 8 characters. A passphrase of 3 or 4 words is easiest.')} error={errors.password}>
          <PasswordInput id="ob-password" name="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} />
        </Field>
      </form>
    );
    foot = (
      <>
        {backBtn}
        <span className="flex-1" />
        <Button variant="outline" onClick={next}>{t('Skip')}</Button>
        <Button type="submit" form="ob-form" loading={busy}>{t('Change password')}</Button>
      </>
    );
  } else if (step === 'address') {
    body = (
      <form id="ob-form" className="grid gap-5" onSubmit={submit} noValidate>
        <StepHeading title={t('Where can devices reach this server?')} text={t('Devices connect to this address. Use the server’s domain name or public IP address.')} />
        {general && <Notice tone="danger">{general}</Notice>}
        <Field label={t('Public address (endpoint)')} htmlFor="ob-host" error={errors.host}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input id="ob-host" name="host" className="font-mono" value={host} placeholder="vpn.example.com" autoFocus onChange={(e) => { setHost(e.target.value); setErrors({}); }} aria-invalid={!!errors.host} />
            {iface.host !== location.hostname && (
              <Button variant="outline" className="shrink-0" onClick={() => { setHost(location.hostname); document.getElementById('ob-host')?.focus(); }}>
                {t('Use {host}', { host: location.hostname })}
              </Button>
            )}
          </div>
        </Field>
        <Notice tone="info" icon={Info}>
          {th('Open {port} in your cloud provider’s firewall (AWS, Google Cloud, Azure, Vultr, DigitalOcean…). Without it devices cannot connect.', { port: <strong>UDP {iface.port}</strong> })}
        </Notice>
        {(ifaceCount > 1 || iface.clients > 0) && (
          <div className="grid gap-1.5 text-sm text-muted-foreground">
            {ifaceCount > 1 && <p>{t('This sets {iface}. Other networks are under Networks.', { iface: iface.iface })}</p>}
            {iface.clients > 0 && <p>{t('Devices already set up must import their config again if you change the address.')}</p>}
          </div>
        )}
      </form>
    );
    foot = (
      <>
        {backBtn}
        <span className="flex-1" />
        <Button type="submit" form="ob-form" loading={busy}>{t('Save and continue')}</Button>
      </>
    );
  } else if (step === 'device') {
    body = (
      <form id="ob-form" className="grid gap-5" onSubmit={submit} noValidate>
        <StepHeading title={t('Add your first device')} text={t('Each phone, computer or router gets its own entry, so you can see it and switch it off separately.')} />
        {general && <Notice tone="danger">{general}</Notice>}
        <Field label={t('Name')} htmlFor="ob-name" error={errors.name}>
          <Input id="ob-name" name="name" maxLength={64} value={name} placeholder={t('e.g. Lan’s iPhone')} autoFocus onChange={(e) => { setName(e.target.value); setErrors({}); }} aria-invalid={!!errors.name} />
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{t('What kind of device?')}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t('Device')}>
            {DEVICES.map((dv) => (
              <label key={dv.key} className="relative">
                <input type="radio" name="device" value={dv.key} checked={kind === dv.key} onChange={() => setKind(dv.key)} className="peer sr-only" />
                <span className="flex h-full cursor-pointer flex-col items-center gap-2 rounded-lg border bg-background px-3 py-4 text-center text-sm font-medium transition-colors hover:bg-muted/50 peer-checked:border-primary peer-checked:bg-brand-soft peer-checked:text-brand-text peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50">
                  <dv.icon className="size-5" />
                  {dv.label()}
                </span>
                {kind === dv.key && <Check className="absolute right-2 top-2 size-3.5 text-brand-text" aria-hidden />}
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    );
    foot = (
      <>
        {backBtn}
        <span className="flex-1" />
        <Button type="submit" form="ob-form" loading={busy}>{client ? t('Continue') : t('Create and continue')}</Button>
      </>
    );
  } else if (step === 'connect' && client) {
    body = (
      <div className="grid gap-5">
        <h3 className="text-lg font-semibold tracking-tight">{t('Connect {name}', { name: client.name })}</h3>
        {device === 'phone' ? (
          <PhoneSetup client={client} />
        ) : cmdError ? (
          <Notice tone="danger">{cmdError}</Notice>
        ) : cmd ? (
          <CommandPanel
            os={device}
            cmd={cmd}
            hint={t('Works once, on one computer, within {hours} hours.', { hours: Math.max(1, Math.round((cmd.expiresAt - Date.now()) / 3600000)) })}
          />
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{t('Creating a one-time command…')}</div>
        )}
        <div
          aria-live="polite"
          className={cn('flex items-center gap-3 rounded-lg border px-4 py-3 text-sm', connected ? 'border-brand-soft-strong bg-brand-soft' : 'bg-muted/40')}
        >
          {connected ? (
            <>
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-3.5" /></span>
              <span><strong className="font-semibold">{t('Connected!')}</strong> <span className="text-muted-foreground">{t('{name} is using the VPN.', { name: client.name })}</span></span>
            </>
          ) : (
            <>
              <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
              <span className="text-muted-foreground">{t('Waiting for {name} to connect…', { name: client.name })}</span>
            </>
          )}
        </div>
        <div className="text-sm text-muted-foreground">
          {th('Other device? {list}', {
            list: (
              <span className="inline-flex flex-wrap gap-x-1">
                {DEVICES.filter((dv) => dv.key !== device).map((dv, n) => (
                  <span key={dv.key}>
                    {n > 0 && <span aria-hidden> · </span>}
                    <button type="button" className="font-medium text-brand-text hover:underline underline-offset-4" onClick={() => setDevice(dv.key)}>{dv.label()}</button>
                  </span>
                ))}
              </span>
            ),
          })}
        </div>
      </div>
    );
    foot = (
      <>
        <span className="flex-1" />
        {connected
          ? <Button onClick={next}>{t('Continue')}</Button>
          : <Button variant="outline" onClick={next}>{t('Skip, connect later')}</Button>}
      </>
    );
  } else if (step === 'done') {
    const nextCards: { key: 'client' | '2fa' | 'groups' | 'map'; icon: LucideIcon; title: string; text: string }[] = [
      { key: 'client', icon: Plus, title: t('Add another device'), text: t('Phones, laptops, servers, routers') },
      { key: '2fa', icon: ShieldCheck, title: t('Turn on two-factor sign-in'), text: t('A code from your phone at sign-in') },
      { key: 'groups', icon: LayoutGrid, title: t('Organise into groups'), text: t('People, machines, sites') },
      { key: 'map', icon: Network, title: t('See the network map'), text: t('Who is connected, live') },
    ];
    body = (
      <div className="flex flex-col items-center text-center">
        <span className="grid size-14 place-items-center rounded-full bg-brand-soft text-brand-text ring-8 ring-brand-soft/50"><Check className="size-7" /></span>
        <h2 className="mt-5 text-xl font-semibold tracking-tight">{t('Your VPN is ready')}</h2>
        <p className="mt-2 max-w-md text-sm text-muted-foreground text-pretty">
          {connected
            ? t('{name} is connected. Here is what you can do next.', { name: client?.name })
            : t('Connect {name} whenever you like from Clients. Here is what you can do next.', { name: client ? client.name : t('your device') })}
        </p>
        <div className="mt-6 grid w-full gap-2.5 text-left sm:grid-cols-2">
          {nextCards.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => finishTo(c.key)}
              className="group flex items-start gap-3 rounded-lg border bg-background p-3.5 text-left transition-colors hover:border-foreground/20 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-muted/60 text-muted-foreground transition-colors group-hover:text-brand-text"><c.icon className="size-4" /></span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{c.title}</span>
                <span className="block text-[13px] text-muted-foreground">{c.text}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
    foot = (
      <>
        <span className="flex-1" />
        <Button onClick={() => { dismiss(); location.hash = '#/dashboard'; }}>{t('Go to the dashboard')}</Button>
      </>
    );
  }

  return (
    <>
      <DialogHeader className="gap-3 border-b px-6 pb-4 pt-5 text-left">
        <DialogTitle>{t('Quick setup')}</DialogTitle>
        <DialogDescription className="sr-only">{STEP_LABELS[step]()}</DialogDescription>
        <Stepper steps={steps} current={i} />
      </DialogHeader>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-6 scroll-thin" data-step={step}>{body}</div>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 px-6 py-3.5">{foot}</div>
    </>
  );
}

function StepHeading({ title, text }: { title: string; text: string }) {
  return (
    <div className="grid gap-1.5">
      <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
      <p className="text-sm text-muted-foreground text-pretty">{text}</p>
    </div>
  );
}

function Stepper({ steps, current }: { steps: StepKey[]; current: number }) {
  return (
    <ol className="flex items-center gap-1.5" aria-label={t('Setup steps')}>
      {steps.map((s, n) => {
        const done = n < current;
        const now = n === current;
        return (
          <Fragment key={s}>
            <li className="flex min-w-0 shrink items-center gap-1.5" aria-current={now ? 'step' : undefined} title={STEP_LABELS[s]()}>
              <span
                className={cn(
                  'grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold transition-colors',
                  done ? 'bg-primary text-primary-foreground' : now ? 'bg-brand-soft text-brand-text ring-2 ring-primary' : 'bg-muted text-muted-foreground',
                )}
              >
                {done ? <Check className="size-3.5" /> : n + 1}
              </span>
              <span className={cn('truncate text-xs font-medium', now ? 'text-foreground' : 'sr-only')}>{STEP_LABELS[s]()}</span>
            </li>
            {n < steps.length - 1 && <li role="presentation" aria-hidden className={cn('h-px min-w-2 flex-1', done ? 'bg-primary' : 'bg-border')} />}
          </Fragment>
        );
      })}
    </ol>
  );
}

function PhoneSetup({ client }: { client: any }) {
  const src = useMemo(() => `/api/clients/${client.id}/qr.svg?v=${Date.now()}`, [client.id]);
  return (
    <div className="grid items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
      <div className="mx-auto rounded-xl border bg-white p-3 shadow-card">
        <img src={src} alt={t('QR code containing the WireGuard configuration for {name}', { name: client.name })} width={200} height={200} className="size-[200px]" />
      </div>
      <Steps>
        {[
          th('Install {app} from the App Store or Google Play.', { app: <strong>WireGuard</strong> }),
          th('Open it, tap {plus} → {scan} and point the camera at this code.', { plus: <strong>+</strong>, scan: <strong>{t('Scan from QR code')}</strong> }),
          t('Turn the tunnel on. It shows up as online here within a few seconds.'),
        ]}
      </Steps>
    </div>
  );
}
