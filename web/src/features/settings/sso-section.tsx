// Settings → Single sign-on: Google, GitHub and OpenID Connect providers, the redirect URL and
// the accounts created through them.

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Globe, KeyRound, MoreHorizontal, Pencil, Plus, Trash2, User as UserIcon, Users } from 'lucide-react';
import { t, th } from '@/i18n';
import { post, put, del } from '@/lib/api';
import { useApiQuery, invalidate, queryClient } from '@/lib/query';
import { notify } from '@/lib/notify';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useApp } from '@/app/context';
import { useUnsavedChanges } from '@/app/router';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { EmptyState, ErrorState, Field, InitialsAvatar, PasswordInput } from '@/components/common';
import { confirm, openDialog, useClosable } from '@/components/dialogs';
import { Steps } from '@/components/setup-command';
import { SettingsCard, CardSkeleton, CopyField, FormAlert, fieldErr, toFormErr, type FormErr } from './settings-card';

type ProviderType = 'google' | 'github' | 'oidc';
interface Provider { id: string; type: ProviderType; label: string; clientId: string; issuer: string; allowed: string[]; enabled: boolean; hasSecret: boolean }
interface SsoUser { id: number; username: string; provider: string; createdAt: number }
interface SsoData { providers: Provider[]; users: SsoUser[]; callbackUrl: string; publicUrl: string }

const KEY = '/api/sso';

const TYPE_META: Record<ProviderType, { label: string; icon: typeof Globe }> = {
  google: { label: 'Google', icon: Globe },
  github: { label: 'GitHub', icon: UserIcon },
  oidc: { label: 'OpenID Connect', icon: KeyRound },
};

const B = ({ children }: { children: ReactNode }) => <strong className="font-medium text-foreground">{children}</strong>;
const C = ({ children }: { children: ReactNode }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground [overflow-wrap:anywhere] box-decoration-clone">{children}</code>;

// Menu and field names of the provider's own console stay in English, as they appear there
function helpSteps(type: ProviderType, cb: string): ReactNode[] {
  if (type === 'google') {
    return [
      th('Open {console} → {apis} → {credentials}.', { console: <B>console.cloud.google.com</B>, apis: <B>APIs &amp; Services</B>, credentials: <B>Credentials</B> }),
      th('{create} → {oauth} → type {web}.', { create: <B>Create credentials</B>, oauth: <B>OAuth client ID</B>, web: <B>Web application</B> }),
      th('Under {uris} add {cb}.', { uris: <B>Authorized redirect URIs</B>, cb: <C>{cb}</C> }),
      t('Copy the client ID and client secret here.'),
    ];
  }
  if (type === 'github') {
    return [
      th('On GitHub open {settings} → {dev} → {apps} → {newapp}.', { settings: <B>Settings</B>, dev: <B>Developer settings</B>, apps: <B>OAuth Apps</B>, newapp: <B>New OAuth App</B> }),
      th('Set {field} to {cb}.', { field: <B>Authorization callback URL</B>, cb: <C>{cb}</C> }),
      t('Create a client secret and copy both values here.'),
    ];
  }
  return [
    th('In Authentik, Authelia, Keycloak, Entra ID or Okta, create an {type} client (confidential, authorization code).', { type: <B>OAuth2 / OpenID Connect</B> }),
    th('Set its redirect URI to {cb} and allow the scopes {scopes}.', { cb: <C>{cb}</C>, scopes: <C>openid email profile</C> }),
    th('Copy the client ID, client secret and issuer URL here. The issuer is the address that serves {path}.', { path: <C>/.well-known/openid-configuration</C> }),
  ];
}

export function SsoSection() {
  const { data, isLoading, error, refetch } = useApiQuery<SsoData>(KEY);
  if (isLoading) return <><CardSkeleton /><CardSkeleton lines={2} /></>;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  return (
    <>
      <ProvidersCard data={data} />
      <RedirectCard data={data} />
      <UsersCard data={data} />
    </>
  );
}

const openForm = (data: SsoData, p: Provider | null = null) => openDialog((close) => <ProviderSheet close={close} data={data} provider={p} />);

// ------------------------------------------------------------------ providers

function ProvidersCard({ data }: { data: SsoData }) {
  const [toggling, setToggling] = useState<string | null>(null);

  async function toggle(p: Provider, enabled: boolean) {
    setToggling(p.id);
    try {
      await put(`/api/sso/providers/${p.id}`, { enabled });
      notify.success(enabled ? t('Shown on the sign-in page') : t('Hidden from the sign-in page'));
      await invalidate(KEY);
    } catch (err) {
      notify.error(err);
    } finally {
      setToggling(null);
    }
  }

  async function remove(p: Provider) {
    const ok = await confirm({
      title: t('Remove {name}?', { name: p.label }),
      message: t('Nobody can sign in with it any more. Accounts created through it stay listed until you remove them.'),
      confirmLabel: t('Remove provider'),
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/sso/providers/${p.id}`);
      notify.success(t('{name} removed', { name: p.label }));
      invalidate(KEY);
    } catch (err) {
      notify.error(err);
    }
  }

  const addButton = <Button size="sm" onClick={() => openForm(data)}><Plus />{t('Add provider')}</Button>;

  return (
    <SettingsCard
      title={t('Sign-in providers')}
      action={data.providers.length ? addButton : null}
      flush
    >
      {data.providers.length ? (
        <ul className="divide-y border-t">
          {data.providers.map((p) => {
            const meta = TYPE_META[p.type] || TYPE_META.oidc;
            const Icon = meta.icon;
            return (
              <li key={p.id} className="flex items-center gap-3 px-5 py-3.5 sm:gap-4 sm:px-6">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/50 text-muted-foreground"><Icon className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium">{p.label}</span>
                    {p.label !== meta.label && <span className="text-xs text-muted-foreground">{meta.label}</span>}
                    {!p.enabled && <Badge variant="outline" className="text-muted-foreground">{t('Hidden')}</Badge>}
                  </div>
                  <div className="truncate text-[13px] text-muted-foreground" title={p.allowed.join(', ')}>{t('Allowed: {list}', { list: p.allowed.join(', ') })}</div>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex items-center">
                      <Switch
                        checked={p.enabled}
                        disabled={toggling === p.id}
                        onCheckedChange={(v) => toggle(p, v)}
                        aria-label={t('Show {name} on the sign-in page', { name: p.label })}
                      />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{p.enabled ? t('Shown on the sign-in page') : t('Hidden from the sign-in page')}</TooltipContent>
                </Tooltip>
                <Button variant="outline" size="sm" className="max-sm:hidden" onClick={() => openForm(data, p)}><Pencil />{t('Edit')}</Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={t('Actions for {name}', { name: p.label })}><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => openForm(data, p)}><Pencil />{t('Edit')}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => remove(p)}><Trash2 />{t('Remove {name}', { name: p.label })}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          className="border-t"
          icon={KeyRound}
          title={t('No single sign-on yet')}
          description={t('Let people sign in with their Google, GitHub or company account (Authentik, Authelia, Keycloak, Entra ID, Okta…) instead of the admin password.')}
          actions={addButton}
        />
      )}
    </SettingsCard>
  );
}

// ------------------------------------------------------------------ redirect URL

function RedirectCard({ data }: { data: SsoData }) {
  const [value, setValue] = useState(data.publicUrl || '');
  const [err, setErr] = useState<FormErr>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setValue(data.publicUrl || ''); }, [data.publicUrl]);
  const dirty = value.trim().replace(/\/+$/, '') !== (data.publicUrl || '');
  useUnsavedChanges(dirty);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await put('/api/sso/public-url', { publicUrl: value });
      queryClient.setQueryData([KEY], (old: SsoData | undefined) => (old ? { ...old, ...res } : old));
      setValue(res.publicUrl);
      notify.success(t('Saved'));
    } catch (ex) {
      setErr(toFormErr(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <SettingsCard
        title={t('Redirect URL')}
        description={t('Register this at the provider')}
        footerHint={t('Only needed behind a reverse proxy that changes the address. Leave empty to use the address in the browser.')}
        footer={<Button type="submit" variant="outline" loading={busy} disabled={!dirty}>{t('Save')}</Button>}
      >
        <div className="grid max-w-2xl gap-5">
          <CopyField value={data.callbackUrl} />
          <FormAlert err={err} fields={['publicUrl']} />
          <Field label={<span>{t('Public address of this panel')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></span>} htmlFor="pub-url" error={fieldErr(err, 'publicUrl')}>
            <Input id="pub-url" name="publicUrl" className="font-mono" placeholder={location.origin} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={!!fieldErr(err, 'publicUrl') || undefined} />
          </Field>
        </div>
      </SettingsCard>
    </form>
  );
}

// ------------------------------------------------------------------ accounts

function UsersCard({ data }: { data: SsoData }) {
  const app = useApp();

  async function remove(u: SsoUser) {
    const ok = await confirm({
      title: t('Remove {name}?', { name: u.username }),
      message: t('Their sessions end now. If they are still on the allow-list they can sign in again, so also edit the provider\'s allow-list.'),
      confirmLabel: t('Remove account'),
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/sso/users/${u.id}`);
      notify.success(t('{name} removed', { name: u.username }));
      invalidate(KEY);
    } catch (err) {
      notify.error(err);
    }
  }

  return (
    <SettingsCard
      title={t('Accounts from single sign-on')}
      description={data.users.length ? t('Accounts appear here after their first sign-in. Each has full admin rights, like the admin account.') : undefined}
      action={<Badge variant="secondary" className="tabular-nums">{data.users.length}</Badge>}
      flush
    >
      {data.users.length ? (
        <ul className="divide-y border-t">
          {data.users.map((u) => (
            <li key={u.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
              <InitialsAvatar name={u.username} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium">{u.username}</span>
                  {u.id === app.user.id && <Badge variant="secondary">{t('You')}</Badge>}
                </div>
                <div className="text-[13px] text-muted-foreground">{u.provider} · {t('first signed in {date}', { date: fmtDate(u.createdAt) })}</div>
              </div>
              {u.id !== app.user.id && (
                <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft hover:text-danger" onClick={() => remove(u)}>{t('Remove')}</Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          compact
          className="border-t"
          icon={Users}
          description={t('Accounts appear here after their first sign-in. Each has full admin rights, like the admin account.')}
        />
      )}
    </SettingsCard>
  );
}

// ------------------------------------------------------------------ add / edit form

function ProviderSheet({ close, data, provider: p }: { close: () => void; data: SsoData; provider: Provider | null }) {
  const d = useClosable(close);
  const [type, setType] = useState<ProviderType>(p ? p.type : 'google');
  const [form, setForm] = useState({
    label: p?.label || '',
    issuer: p?.issuer || '',
    clientId: p?.clientId || '',
    clientSecret: '',
    allowed: p ? p.allowed.join(', ') : '',
    enabled: p ? p.enabled : true,
  });
  const [err, setErr] = useState<FormErr>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const placeholder = p ? p.label : { google: 'Google', github: 'GitHub', oidc: t('Company account') }[type];
  const fields = ['label', 'issuer', 'clientId', 'clientSecret', 'allowed', 'type'];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const body: Record<string, unknown> = { ...form, type, label: form.label.trim() || placeholder };
    if (!form.clientSecret) delete body.clientSecret;
    if (type !== 'oidc') delete body.issuer;
    setBusy(true);
    try {
      if (p) await put(`/api/sso/providers/${p.id}`, body);
      else await post('/api/sso/providers', body);
      notify.success(p ? t('Provider saved') : t('Provider added. Try it from a private window before signing out.'));
      invalidate(KEY);
      d.dismiss();
    } catch (ex) {
      setErr(toFormErr(ex));
    } finally {
      setBusy(false);
    }
  }

  const invalid = (k: string) => !!fieldErr(err, k) || undefined;

  return (
    <Sheet open={d.open} onOpenChange={d.onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle>{p ? t('Edit {name}', { name: p.label }) : t('Add a sign-in provider')}</SheetTitle>
          <SheetDescription>{t('Everyone on the allow-list gets full admin rights.')}</SheetDescription>
        </SheetHeader>
        <form id="sso-form" onSubmit={submit} noValidate className="flex-1 overflow-y-auto scroll-thin">
          <div className="grid gap-5 p-4">
            <FormAlert err={err} fields={fields} />
            {!p && (
              <div className="grid gap-2">
                <Label id="sso-type-label">{t('Provider type')}</Label>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={type}
                  onValueChange={(v) => { if (v) setType(v as ProviderType); }}
                  aria-labelledby="sso-type-label"
                  className="w-full"
                >
                  {(Object.keys(TYPE_META) as ProviderType[]).map((k) => {
                    const Icon = TYPE_META[k].icon;
                    return <ToggleGroupItem key={k} value={k} className="flex-1 gap-1.5 px-2 text-[13px] data-[state=on]:bg-brand-soft data-[state=on]:text-brand-text"><Icon />{TYPE_META[k].label}</ToggleGroupItem>;
                  })}
                </ToggleGroup>
              </div>
            )}
            <div className="rounded-lg border bg-muted/40 p-4">
              <Steps>{helpSteps(type, data.callbackUrl)}</Steps>
            </div>
            <Field label={t('Button label')} htmlFor="sso-label" hint={t('Shown as "Continue with …" on the sign-in page.')} error={fieldErr(err, 'label')}>
              <Input id="sso-label" maxLength={40} placeholder={placeholder} value={form.label} onChange={set('label')} aria-invalid={invalid('label')} />
            </Field>
            {type === 'oidc' && (
              <Field label={t('Issuer URL')} htmlFor="sso-issuer" error={fieldErr(err, 'issuer')}>
                <Input id="sso-issuer" className="font-mono" placeholder="https://auth.example.com/application/o/wireguard" value={form.issuer} onChange={set('issuer')} aria-invalid={invalid('issuer')} />
              </Field>
            )}
            <Field label={t('Client ID')} htmlFor="sso-id" error={fieldErr(err, 'clientId')}>
              <Input id="sso-id" className="font-mono" autoComplete="off" spellCheck={false} value={form.clientId} onChange={set('clientId')} aria-invalid={invalid('clientId')} />
            </Field>
            <Field label={t('Client secret')} htmlFor="sso-secret" error={fieldErr(err, 'clientSecret')}>
              <PasswordInput id="sso-secret" className="font-mono" autoComplete="new-password" placeholder={p?.hasSecret ? t('Unchanged') : ''} value={form.clientSecret} onChange={set('clientSecret')} aria-invalid={invalid('clientSecret')} />
            </Field>
            <Field
              label={t('Who may sign in')}
              htmlFor="sso-allowed"
              error={fieldErr(err, 'allowed')}
              hint={th('Email addresses, or {domain} to allow everyone with an address there. Only verified addresses count.', { domain: <C>@domain</C> })}
            >
              <Textarea id="sso-allowed" rows={3} className="font-mono text-[13px]" placeholder="alice@example.com, @example.com" value={form.allowed} onChange={set('allowed')} aria-invalid={invalid('allowed')} />
            </Field>
            <label className={cn('flex cursor-pointer items-center justify-between gap-4 rounded-lg border px-4 py-3')}>
              <span className="text-sm font-medium">{t('Show on the sign-in page')}</span>
              <Switch checked={form.enabled} onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))} />
            </label>
          </div>
        </form>
        <SheetFooter className="flex-col-reverse border-t sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
          <Button type="submit" form="sso-form" loading={busy}>{p ? t('Save') : t('Add provider')}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
