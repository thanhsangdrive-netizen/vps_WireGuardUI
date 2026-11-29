// Settings → Account & security: admin password, two-factor sign-in, good practice.

import { useState, type FormEvent } from 'react';
import { Check, Lock } from 'lucide-react';
import { t, th } from '@/i18n';
import { post } from '@/lib/api';
import { notify } from '@/lib/notify';
import { useApp } from '@/app/context';
import { useUnsavedChanges } from '@/app/router';
import { Button } from '@/components/ui/button';
import { Field, PasswordInput } from '@/components/common';
import { SettingsCard, Code, FormAlert, fieldErr, toFormErr, type FormErr } from './settings-card';
import { TwoFactorCard } from './two-factor';

export function AccountSection() {
  return (
    <>
      <PasswordCard />
      <TwoFactorCard />
      <GoodPracticeCard />
    </>
  );
}

function PasswordCard() {
  const app = useApp();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<FormErr>(null);
  const [busy, setBusy] = useState(false);
  const dirty = !!(current || password);
  useUnsavedChanges(dirty);

  if (app.user.sso) {
    return (
      <SettingsCard
        title={t('Account')}
        description={t('Signed in as {name}', { name: app.user.username })}
      >
        <p className="text-sm text-muted-foreground">{t('This account signs in with single sign-on, so it has no password here.')}</p>
      </SettingsCard>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!current) { setErr({ field: 'current', message: t('Enter your current password.') }); return; }
    if (password.length < 8) { setErr({ field: 'password', message: t('New password must be at least 8 characters') }); return; }
    setBusy(true);
    try {
      await post('/api/auth/password', { current, password });
      setCurrent('');
      setPassword('');
      app.setInitialPassword(false);
      await app.refreshStatus();
      notify.success(t('Password changed. Other sessions were signed out'));
    } catch (ex) {
      setErr(toFormErr(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <SettingsCard
        title={t('Admin password')}
        description={t('Signed in as {name}', { name: app.user.username })}
        footerHint={t('At least 8 characters. A passphrase of 3 or 4 words is easiest. All other sessions are signed out.')}
        footer={<Button type="submit" loading={busy} disabled={!dirty}><Lock />{t('Change password')}</Button>}
      >
        <div className="grid max-w-md gap-4">
          <FormAlert err={err} fields={['current', 'password']} />
          {/* Lets password managers attach the new password to the right account */}
          <input type="text" name="username" autoComplete="username" value={app.user.username} readOnly hidden />
          <Field label={t('Current password')} htmlFor="pw-cur" error={fieldErr(err, 'current')}>
            <PasswordInput id="pw-cur" name="current" autoComplete="current-password" value={current} onChange={(e) => { setCurrent(e.target.value); setErr(null); }} aria-invalid={!!fieldErr(err, 'current') || undefined} />
          </Field>
          <Field label={t('New password')} htmlFor="pw-new" error={fieldErr(err, 'password')}>
            <PasswordInput id="pw-new" name="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => { setPassword(e.target.value); setErr(null); }} aria-invalid={!!fieldErr(err, 'password') || undefined} />
          </Field>
          <StrengthHint value={password} />
        </div>
      </SettingsCard>
    </form>
  );
}

/** A 4-segment bar under the new password: length and variety. */
function StrengthHint({ value }: { value: string }) {
  if (!value) return null;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(value)).length;
  const words = value.trim().split(/\s+/).length;
  let score = value.length < 8 ? 0 : value.length < 12 ? 1 : value.length < 16 ? 2 : 3;
  if (score && (kinds >= 3 || words >= 3)) score += 1;
  score = Math.min(score, 4);
  const label = [t('Too short'), t('Weak'), t('Fair'), t('Good'), t('Strong')][score];
  return (
    <div className="-mt-1 grid gap-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= score ? (score <= 1 ? 'bg-warning' : 'bg-primary') : 'bg-muted'}`} />
        ))}
      </div>
      <span className="text-xs text-muted-foreground">{t('Password strength: {level}', { level: label })}</span>
    </div>
  );
}

function GoodPracticeCard() {
  const items = [
    t('Turn on two-factor sign-in, so a leaked password alone is not enough.'),
    th('Serve the panel over HTTPS ({cmd}) or keep it behind a firewall.', { cmd: <Code>sudo bash /opt/wireguard-ui/install.sh --domain vpn.example.com</Code> }),
    t('Whoever signs in here controls the server. Share the password with nobody.'),
    th('Forgot it? Run {cmd} on the server.', { cmd: <Code>sudo bash /opt/wireguard-ui/install.sh --reset-password</Code> }),
  ];
  return (
    <SettingsCard title={t('Good practice')}>
      <ul className="grid gap-3 text-sm">
        {items.map((x, i) => (
          <li key={i} className="flex gap-3">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-text"><Check className="size-3" /></span>
            <span className="text-muted-foreground text-pretty">{x}</span>
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}
