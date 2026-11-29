// Settings → Account & security: two-factor sign-in (authenticator app codes).

import { useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Copy, Download, KeyRound, RefreshCw, ShieldCheck, ExternalLink } from 'lucide-react';
import { t, th } from '@/i18n';
import { post } from '@/lib/api';
import { useApiQuery, invalidate } from '@/lib/query';
import { notify, copyText } from '@/lib/notify';
import { downloadBlob } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useApp } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, PasswordInput, CopyButton } from '@/components/common';
import { openDialog, useClosable } from '@/components/dialogs';
import { Steps } from '@/components/setup-command';
import { SettingsCard, OnOffBadge, CardSkeleton, FormAlert, fieldErr, toFormErr, type FormErr } from './settings-card';

interface TwoFactorState { enabled: boolean; recoveryCodesLeft: number; available: boolean }

export function TwoFactorCard() {
  const app = useApp();
  const { data: state, isLoading } = useApiQuery<TwoFactorState>('/api/auth/2fa');
  if (isLoading) return <CardSkeleton lines={1} />;

  if (!state || !state.available) {
    return (
      <SettingsCard
        title={t('Two-factor sign-in')}
        description={t('This account signs in with single sign-on. Turn on two-factor sign-in at your identity provider.')}
      />
    );
  }

  const n = state.recoveryCodesLeft;
  const low = state.enabled && n <= 3;
  const setUser = (on: boolean) => { app.user.twoFactor = on; };

  return (
    <SettingsCard
      title={t('Two-factor sign-in')}
      description={state.enabled
        ? t('Signing in needs your password and a 6-digit code from your authenticator app.')
        : t('Protect the admin account with a second step: after the password, a 6-digit code from an app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden, Aegis…).')}
      action={<OnOffBadge on={state.enabled} />}
      footerHint={state.enabled ? (
        <span className={cn('flex items-center gap-1.5', low && 'font-medium text-warning')}>
          {low ? <AlertTriangle className="size-3.5 shrink-0" /> : <KeyRound className="size-3.5 shrink-0" />}
          {n === 1 ? t('{n} recovery code left.', { n }) : t('{n} recovery codes left.', { n })}
          {low && ` ${t('Create new ones soon.')}`}
        </span>
      ) : null}
      footer={state.enabled ? (
        <>
          <Button variant="ghost" className="text-danger hover:bg-danger-soft hover:text-danger" onClick={() => openDialog((close) => <TurnOffDialog close={close} onDone={() => setUser(false)} />)}>
            {t('Turn off')}
          </Button>
          <Button variant="outline" onClick={() => openDialog((close) => <NewCodesDialog close={close} />)}>
            <RefreshCw />{t('New recovery codes')}
          </Button>
        </>
      ) : (
        <Button onClick={() => openDialog((close) => <TurnOnDialog close={close} onDone={() => setUser(true)} />)}>
          <ShieldCheck />{t('Turn on two-factor sign-in')}
        </Button>
      )}
    />
  );
}

// ------------------------------------------------------------------ pieces

/** Large centred input for a 6-digit code; submits its form once 6 digits are typed or pasted. */
function CodeInput({ id, value, onChange, invalid, autoSubmit = true }: { id: string; value: string; onChange: (v: string) => void; invalid?: boolean; autoSubmit?: boolean }) {
  return (
    <Input
      id={id}
      name="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={7}
      placeholder="123456"
      autoFocus
      aria-invalid={invalid || undefined}
      className="h-11 text-center font-mono text-lg tracking-[0.4em]"
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
        if (autoSubmit && /^\d{6}$/.test(e.target.value.replace(/\s/g, ''))) {
          const form = e.target.form;
          setTimeout(() => form?.requestSubmit(), 0);
        }
      }}
    />
  );
}

/** Thin 3-step progress bar for the setup dialog. */
function StepBar({ step }: { step: number }) {
  return (
    <div className="flex gap-1.5" aria-hidden>
      {[1, 2, 3].map((i) => <span key={i} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-primary' : 'bg-muted')} />)}
    </div>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const text = `${t('WireGuard UI recovery codes ({host})', { host: location.host })}\n${t('Each code works once.')}\n\n${codes.join('\n')}\n`;
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t('If you lose your phone, each of these codes lets you sign in once instead of the app code. Keep them somewhere safe, like a password manager. They are shown only now.')}</p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-muted/40 px-5 py-4 font-mono text-sm tracking-wide">
        {codes.map((c) => <span key={c} className="text-center">{c}</span>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => copyText(text, t('Recovery codes copied'))}><Copy />{t('Copy')}</Button>
        <Button variant="outline" size="sm" onClick={() => downloadBlob('wireguard-ui-recovery-codes.txt', new Blob([text], { type: 'text/plain' }))}><Download />{t('Download .txt')}</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ turn on

function TurnOnDialog({ close, onDone }: { close: () => void; onDone: () => void }) {
  const d = useClosable(close);
  const [step, setStep] = useState(1);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [err, setErr] = useState<FormErr>(null);
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLDivElement>(null);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      setSetup(await post('/api/auth/2fa/setup', { password }));
      setStep(2);
    } catch (ex) {
      setErr(toFormErr(ex));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await post('/api/auth/2fa/enable', { code });
      setCodes(res.recoveryCodes);
      setStep(3);
      invalidate('/api/auth/2fa');
      onDone();
    } catch (ex) {
      setErr(toFormErr(ex));
      codeRef.current?.querySelector('input')?.select();
    } finally {
      setBusy(false);
    }
  }

  const sub = step === 1 ? t('Step 1 of 3: confirm it is you.') : step === 2 ? t('Step 2 of 3: add WireGuard UI to your authenticator app.') : t('Step 3 of 3: save your recovery codes.');

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className={cn('max-h-[calc(100svh-2rem)] overflow-y-auto', step === 2 ? 'sm:max-w-2xl' : 'sm:max-w-md')} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{step === 3 ? t('Two-factor sign-in is on') : t('Turn on two-factor sign-in')}</DialogTitle>
          <DialogDescription>{sub}</DialogDescription>
        </DialogHeader>
        <StepBar step={step} />

        {step === 1 && (
          <form id="tf-pw" onSubmit={submitPassword} noValidate className="grid gap-4">
            <FormAlert err={err} fields={['password']} />
            <Field label={t('Your password')} htmlFor="tf-pass" error={fieldErr(err, 'password')}>
              <PasswordInput id="tf-pass" name="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!fieldErr(err, 'password') || undefined} />
            </Field>
          </form>
        )}

        {step === 2 && setup && (
          <form id="tf-scan" onSubmit={submitCode} noValidate className="grid gap-6 sm:grid-cols-[200px_minmax(0,1fr)]">
            <div className="mx-auto w-full max-w-[200px] self-start rounded-xl border bg-white p-2.5 shadow-card">
              <img src={setup.qr} alt={t('QR code for your authenticator app')} className="block aspect-square w-full" />
            </div>
            <div className="grid min-w-0 gap-4">
              <Steps>
                {[
                  th('Open your authenticator app and choose {add} → {scan}.', { add: <strong>{t('Add account')}</strong>, scan: <strong>{t('Scan a QR code')}</strong> }),
                  <span key="k" className="grid gap-1.5">
                    {t("Can't scan? Enter this key by hand:")}
                    <span className="flex min-w-0 items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2.5 pr-0.5">
                      <code className="min-w-0 flex-1 font-mono text-[12.5px] tracking-wider [overflow-wrap:anywhere]">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
                      <CopyButton value={setup.secret} toast={t('Key copied')} className="shrink-0" />
                    </span>
                  </span>,
                  t('Type the 6-digit code the app shows.'),
                ]}
              </Steps>
              <FormAlert err={err} fields={['code']} />
              <div ref={codeRef}>
                <Field label={t('Code')} htmlFor="tf-code" error={fieldErr(err, 'code')}>
                  <CodeInput id="tf-code" value={code} onChange={setCode} invalid={!!fieldErr(err, 'code')} />
                </Field>
              </div>
              <a className="inline-flex w-fit items-center gap-1.5 text-sm text-brand-text underline-offset-4 hover:underline" href={setup.uri}>
                <ExternalLink className="size-3.5" />{t('Open in an authenticator app on this device')}
              </a>
            </div>
          </form>
        )}

        {step === 3 && <RecoveryCodes codes={codes} />}

        <DialogFooter>
          {step < 3 && <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>}
          {step === 1 && <Button type="submit" form="tf-pw" loading={busy}>{t('Continue')}</Button>}
          {step === 2 && <Button type="submit" form="tf-scan" loading={busy}>{t('Verify and turn on')}</Button>}
          {step === 3 && <Button onClick={d.dismiss}>{t('I saved them')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ new recovery codes

function NewCodesDialog({ close }: { close: () => void }) {
  const d = useClosable(close);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState<FormErr>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await post('/api/auth/2fa/recovery-codes', { code });
      setCodes(res.recoveryCodes);
      invalidate('/api/auth/2fa');
    } catch (ex) {
      setErr(toFormErr(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => { if (codes) e.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{codes ? t('New recovery codes') : t('Create new recovery codes?')}</DialogTitle>
          <DialogDescription>{codes ? t('Your old recovery codes no longer work.') : t('The current codes stop working.')}</DialogDescription>
        </DialogHeader>
        {codes ? <RecoveryCodes codes={codes} /> : (
          <form id="tf-new" onSubmit={submit} noValidate className="grid gap-4">
            <FormAlert err={err} fields={['code']} />
            <Field label={t('Code from your authenticator app')} htmlFor="tf-new-code" error={fieldErr(err, 'code')}>
              <CodeInput id="tf-new-code" value={code} onChange={setCode} invalid={!!fieldErr(err, 'code')} />
            </Field>
          </form>
        )}
        <DialogFooter>
          {codes ? <Button onClick={d.dismiss}>{t('I saved them')}</Button> : (
            <>
              <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
              <Button type="submit" form="tf-new" loading={busy}>{t('Create codes')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ turn off

function TurnOffDialog({ close, onDone }: { close: () => void; onDone: () => void }) {
  const d = useClosable(close);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<FormErr>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await post('/api/auth/2fa/disable', { password, code });
      invalidate('/api/auth/2fa');
      onDone();
      notify.success(t('Two-factor sign-in turned off'));
      d.dismiss();
    } catch (ex) {
      setErr(toFormErr(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-danger-soft text-danger"><AlertTriangle className="size-4.5" /></span>
            <div className="grid gap-1.5 text-left">
              <DialogTitle>{t('Turn off two-factor sign-in?')}</DialogTitle>
              <DialogDescription>{t('Signing in will need only the password again.')}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <form id="tf-off" onSubmit={submit} noValidate className="grid gap-4">
          <FormAlert err={err} fields={['password', 'code']} />
          <Field label={t('Password')} htmlFor="tf-off-pass" error={fieldErr(err, 'password')}>
            <PasswordInput id="tf-off-pass" name="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!fieldErr(err, 'password') || undefined} />
          </Field>
          <Field label={t('App code or recovery code')} htmlFor="tf-off-code" error={fieldErr(err, 'code')}>
            <Input id="tf-off-code" name="code" autoComplete="one-time-code" placeholder="123456" className="font-mono" value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={!!fieldErr(err, 'code') || undefined} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
          <Button type="submit" form="tf-off" variant="destructive" loading={busy}>{t('Turn off')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
