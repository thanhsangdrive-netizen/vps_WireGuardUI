// Sign-in: password, then the two-factor code (or a recovery code) when it is turned on.
// Single sign-on buttons show when providers are set up.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronLeft, Globe, KeyRound, User as UserIcon, ShieldCheck, Activity, Smartphone, AlertTriangle } from 'lucide-react';
import { t, th, tServer, lang, LANGS, setLang } from '@/i18n';
import { get, post, ApiError } from '@/lib/api';
import type { User } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, PasswordInput } from '@/components/common';

const PROVIDER_ICONS: Record<string, typeof Globe> = { google: Globe, github: UserIcon, oidc: KeyRound };

export default function LoginPage({ demo, onSuccess }: { demo: boolean; onSuccess: (user: User) => void }) {
  const [ticket, setTicket] = useState<string | null>(null);
  const [message, setMessage] = useState(() => {
    // Coming back from a single sign-on provider with an error
    const ssoError = new URLSearchParams(location.search).get('sso_error');
    if (ssoError) history.replaceState(null, '', location.pathname + location.hash);
    return ssoError ? tServer(ssoError) : '';
  });

  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <BrandPanel />
      <div className="flex flex-col items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          {ticket
            ? <CodeStep ticket={ticket} onSuccess={onSuccess} onRestart={(msg) => { setTicket(null); setMessage(msg || ''); }} />
            : <PasswordStep demo={demo} message={message} onTicket={setTicket} onSuccess={onSuccess} />}
          <LangSwitch />
        </div>
      </div>
    </div>
  );
}

function BrandPanel() {
  const points = [
    { icon: Smartphone, text: t('Add phones and computers with a QR code or one command') },
    { icon: Activity, text: t('See who is online and how much traffic each device uses') },
    { icon: ShieldCheck, text: t('Two-factor sign-in, blocking rules and an audit log') },
  ];
  return (
    <div className="relative hidden overflow-hidden bg-[#1a0a0b] text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_80%_at_0%_0%,#88171a_0%,transparent_55%),radial-gradient(90%_70%_at_100%_100%,#5c0f12_0%,transparent_60%)] opacity-90" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:32px_32px]" />
      <div className="relative flex items-center gap-3">
        <img src="/logo.svg" alt="" width={40} height={40} className="size-10 rounded-xl shadow-lg" />
        <span className="text-lg font-semibold tracking-tight">WireGuard UI</span>
      </div>
      <div className="relative max-w-md">
        <h2 className="text-3xl font-semibold leading-tight tracking-tight text-balance">{t('Your own VPN server, managed from one place.')}</h2>
        <ul className="mt-8 grid gap-4">
          {points.map((p) => (
            <li key={p.text} className="flex items-start gap-3 text-[15px] text-white/80">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 ring-1 ring-white/15"><p.icon className="size-4" /></span>
              <span className="pt-1">{p.text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="relative text-xs text-white/50">WireGuard® is a registered trademark of Jason A. Donenfeld.</div>
    </div>
  );
}

function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-7 flex flex-col gap-4">
      <img src="/logo.svg" alt="" width={44} height={44} className="size-11 rounded-xl shadow-sm lg:hidden" />
      <div>
        <h1 id="login-title" className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{sub}</p>
      </div>
    </div>
  );
}

function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft px-3 py-2.5 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
      <span>{children}</span>
    </div>
  );
}

function PasswordStep({ demo, message, onTicket, onSuccess }: { demo: boolean; message: string; onTicket: (t: string) => void; onSuccess: (u: User) => void }) {
  const [username, setUsername] = useState(demo ? 'admin' : '');
  const [password, setPassword] = useState(demo ? 'admin' : '');
  const [error, setError] = useState(message);
  const [busy, setBusy] = useState(false);
  const [sso, setSso] = useState<{ id: number; label: string; type: string }[]>([]);
  const pwRef = useRef<HTMLInputElement>(null);

  useEffect(() => { get('/api/auth/sso').then((p) => setSso(Array.isArray(p) ? p : [])).catch(() => {}); }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) { setError(t('Enter your username and password.')); return; }
    setBusy(true);
    try {
      const res = await post('/api/auth/login', { username, password });
      if (res.twoFactor) onTicket(res.ticket);
      else onSuccess(res.user);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
      pwRef.current?.select();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-labelledby="login-title" className="grid gap-5">
      <Heading title={t('Welcome back')} sub={t('Sign in to manage your VPN server')} />
      <FormError>{error}</FormError>
      <Field label={t('Username')} htmlFor="u">
        <Input id="u" name="username" autoComplete="username" autoFocus={!demo} value={username} onChange={(e) => setUsername(e.target.value)} className="h-10" required />
      </Field>
      <Field label={t('Password')} htmlFor="p">
        <PasswordInput ref={pwRef} id="p" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-10" required />
      </Field>
      <Button type="submit" size="lg" className="w-full" loading={busy} autoFocus={demo}>{t('Sign in')}</Button>
      {sso.length > 0 && (
        <>
          <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-muted-foreground">
            <span className="h-px flex-1 bg-border" />{t('or')}<span className="h-px flex-1 bg-border" />
          </div>
          <div className="grid gap-2">
            {sso.map((p) => {
              const Icon = PROVIDER_ICONS[p.type] || KeyRound;
              return (
                <Button key={p.id} variant="outline" size="lg" className="w-full" asChild>
                  <a href={`/api/auth/sso/${p.id}/start`}><Icon />{t('Continue with {provider}', { provider: p.label })}</a>
                </Button>
              );
            })}
          </div>
        </>
      )}
      <p className="text-center text-[13px] text-muted-foreground">
        {demo
          ? th('Demo login: {user} / {password}', { user: <code className="font-mono">admin</code>, password: <code className="font-mono">admin</code> })
          : th('Forgot it? Run {command} on the server.', { command: <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">sudo bash /opt/wireguard-ui/install.sh --reset-password</code> })}
      </p>
    </form>
  );
}

function CodeStep({ ticket, onSuccess, onRestart }: { ticket: string; onSuccess: (u: User) => void; onRestart: (msg?: string) => void }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setCode(''); setError(''); inputRef.current?.focus(); }, [recovery]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    setError('');
    if (!code.trim()) { setError(recovery ? t('Enter a recovery code.') : t('Enter the 6-digit code.')); return; }
    setBusy(true);
    try {
      const res = await post('/api/auth/login/2fa', { ticket, code });
      onSuccess(res.user);
    } catch (ex) {
      if (ex instanceof ApiError && ex.data?.restart) { onRestart(ex.message); return; }
      setError(ex instanceof Error ? ex.message : String(ex));
      inputRef.current?.select();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate aria-labelledby="login-title" className="grid gap-5">
      <Heading title={t('Two-factor sign-in')} sub={recovery ? t('One of the codes you saved when you turned on two-factor sign-in. Each code works once.') : t('Open Google Authenticator, Microsoft Authenticator, 1Password or a similar app and enter the 6-digit code for WireGuard UI.')} />
      <FormError>{error}</FormError>
      {recovery ? (
        <Field label={t('Recovery code')} htmlFor="code">
          <Input ref={inputRef} id="code" autoComplete="off" spellCheck={false} placeholder="xxxx-xxxx" className="h-10 font-mono" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
      ) : (
        <Field label={t('Code from your authenticator app')} htmlFor="code">
          <Input
            ref={inputRef}
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={7}
            placeholder="123456"
            className="h-12 text-center font-mono text-xl tracking-[0.5em]"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              // Submit as soon as 6 digits are typed or pasted
              if (/^\d{6}$/.test(e.target.value.replace(/\s/g, ''))) setTimeout(() => formRef.current?.requestSubmit(), 0);
            }}
          />
        </Field>
      )}
      <Button type="submit" size="lg" className="w-full" loading={busy}>{t('Verify')}</Button>
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => onRestart()}><ChevronLeft />{t('Back')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setRecovery((r) => !r)}>{recovery ? t('Use the app code') : t('Use a recovery code')}</Button>
      </div>
    </form>
  );
}

/** Language choice under the form: the current language is plain text, the others are buttons. */
function LangSwitch() {
  return (
    <div className="mt-10 flex items-center justify-center gap-2 text-[13px] text-muted-foreground" role="group" aria-label={t('Language')}>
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
