// "Get started" checklist on the dashboard: the five steps of a new install, hidden once done or dismissed.

import { useState, type ReactNode } from 'react';
import { Check, Plus, QrCode, X, Zap } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import type { Client, Status } from '@/lib/types';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { openConnect } from '@/features/clients/connect-dialog';
import { openOnboarding } from '@/features/onboarding/onboarding';
import { MiniBar, readStore, writeStore } from './parts';

interface Step {
  key: string;
  done: boolean;
  title: string;
  text: string;
  action: (primary: boolean) => ReactNode;
}

export function GetStarted({ status, clients, groupCount, initialPassword, onNewClient }: {
  status: Status | undefined;
  clients: Client[];
  groupCount: number;
  initialPassword: boolean;
  onNewClient: () => void;
}) {
  const [dismissed, setDismissed] = useState(() => readStore('dismissed') === '1');
  if (!status || dismissed) return null;

  const ifaces = status.interfaces || [];
  const target = ifaces.find((i) => !i.host) || ifaces[0];
  const variant = (primary: boolean) => (primary ? 'default' : 'outline') as 'default' | 'outline';
  const steps: Step[] = [
    {
      key: 'address',
      done: ifaces.every((i) => i.host),
      title: t('Set the public address'),
      text: t('So client configs know where to connect.'),
      action: (p) => target && (
        <Button size="sm" variant={variant(p)} asChild><a href={`#/networks/${target.id}?tab=settings`}>{t('Set address')}</a></Button>
      ),
    },
    {
      key: 'client',
      done: clients.length > 0,
      title: t('Create your first client'),
      text: t('One per phone, laptop, server or router.'),
      action: (p) => <Button size="sm" variant={variant(p)} onClick={onNewClient}><Plus />{t('New client')}</Button>,
    },
    {
      key: 'connect',
      done: clients.some((c) => c.lastHandshake),
      title: t('Connect a device'),
      text: t('Scan the QR code with the WireGuard app.'),
      action: (p) => clients.length > 0 && (
        <Button size="sm" variant={variant(p)} onClick={() => openConnect(clients[0])}><QrCode />{t('Show QR code')}</Button>
      ),
    },
    {
      key: 'groups',
      done: groupCount > 0,
      title: t('Organise into groups'),
      text: t('People, machines, sites: whatever fits you.'),
      action: (p) => <Button size="sm" variant={variant(p)} asChild><a href="#/groups">{t('Set up groups')}</a></Button>,
    },
    {
      key: 'password',
      done: !initialPassword,
      title: t('Change the admin password'),
      text: t('Replace the generated one.'),
      action: (p) => <Button size="sm" variant={variant(p)} asChild><a href="#/settings?section=account">{t('Change password')}</a></Button>,
    },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done)?.key;

  const dismiss = () => {
    writeStore('dismissed', '1');
    setDismissed(true);
  };

  return (
    <Card className="relative gap-0 overflow-hidden py-0 shadow-card">
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-3 right-3 text-muted-foreground"
        aria-label={t('Hide setup checklist')}
        title={t('Hide')}
        onClick={dismiss}
      >
        <X />
      </Button>
      <div className="flex flex-col lg:flex-row">
        <div className="flex flex-col gap-4 border-b bg-muted/40 p-5 pr-12 lg:w-80 lg:shrink-0 lg:border-r lg:border-b-0 lg:p-6">
          <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand-text">
            <Zap className="size-5" />
          </span>
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{t('Get started')}</h2>
            <p className="mt-1 text-sm text-muted-foreground text-pretty">
              {t('{done} of {total} done. Finish setting up your VPN.', { done, total: steps.length })}
            </p>
          </div>
          <MiniBar value={done} max={steps.length} tone="online" label={t('Setup progress')} className="h-2" />
          <div className="mt-auto">
            <Button variant="outline" size="sm" onClick={() => openOnboarding()}><Zap />{t('Open the setup guide')}</Button>
          </div>
        </div>
        <ol className="flex-1 divide-y">
          {steps.map((s, i) => {
            const isNext = s.key === next;
            const action = s.done ? null : s.action(isNext);
            return (
              <li key={s.key} className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 sm:flex-nowrap lg:pr-14', isNext && 'bg-brand-soft/40')}>
                <span
                  className={cn(
                    'grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums',
                    s.done ? 'border-transparent bg-success text-success-foreground' : isNext ? 'border-brand/40 bg-background text-brand-text' : 'bg-background text-muted-foreground',
                  )}
                  aria-hidden
                >
                  {s.done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                </span>
                <div className="min-w-0 flex-1 basis-40">
                  <div className={cn('text-sm font-medium', s.done && 'text-muted-foreground line-through decoration-muted-foreground/40')}>{s.title}</div>
                  <div className="text-[13px] text-muted-foreground">{s.done ? t('Done') : s.text}</div>
                </div>
                {action && <div className="ml-11 shrink-0 sm:ml-0">{action}</div>}
              </li>
            );
          })}
        </ol>
      </div>
    </Card>
  );
}
