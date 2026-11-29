// Server-wide notices above every page: demo mode, plain HTTP, missing endpoint, interface down,
// generated admin password.

import { useState } from 'react';
import { Info, Lock, AlertTriangle, RefreshCw } from 'lucide-react';
import { t, th, tServer } from '@/i18n';
import { post, put } from '@/lib/api';
import { notify } from '@/lib/notify';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/common';
import { confirm } from '@/components/dialogs';
import type { InterfaceStatus } from '@/lib/types';
import { useApp } from './context';

export function Banners() {
  const app = useApp();
  const s = app.status;
  const [busy, setBusy] = useState<string | null>(null);
  if (!s) return null;

  async function act(kind: 'use-host' | 'restart', iface: InterfaceStatus) {
    setBusy(`${kind}-${iface.id}`);
    try {
      if (kind === 'use-host') {
        const ok = await confirm({
          title: t('Use this address as the endpoint?'),
          message: t('Clients of {name} will connect to {address}. Make sure that address reaches this server from the internet.', { name: iface.name, address: `${location.hostname}:${iface.port}` }),
          confirmLabel: t('Use address'),
        });
        if (!ok) return;
        await put(`/api/interfaces/${iface.id}`, { host: location.hostname });
        notify.success(t('Endpoint saved'));
      } else {
        await post(`/api/interfaces/${iface.id}/restart`);
        notify.success(t('{name} restarted', { name: iface.name }));
      }
      await app.refreshStatus();
      app.changed();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  }

  const out: React.ReactNode[] = [];
  if (s.mock) {
    out.push(
      <Notice key="mock" tone="info" icon={Info} className="demo-banner">
        {s.demo
          ? t('Demo mode: WireGuard is simulated and sample traffic is generated. Nothing on this machine is changed.')
          : t('Mock mode: WireGuard tools are not available on this system, so changes are not applied. Run the installer on a Linux server.')}
      </Notice>,
    );
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (location.protocol === 'http:' && !local && !s.mock) {
    out.push(
      <Notice key="http" tone="danger" icon={Lock} title={t('This connection is not encrypted.')}>
        {th('Your password and client keys travel in plain text. Re-run the installer without {insecure}, or with {domain} for a trusted certificate.', {
          insecure: <code className="font-mono text-xs">--insecure-http</code>,
          domain: <code className="font-mono text-xs">--domain</code>,
        })}
      </Notice>,
    );
  }
  const multi = s.interfaces.length > 1;
  for (const i of s.interfaces) {
    if (!i.host) {
      out.push(
        <Notice
          key={`host-${i.id}`}
          tone="warning"
          title={multi ? t("Set your server's public address for {name}.", { name: i.name }) : t("Set your server's public address.")}
          actions={(
            <>
              <Button size="sm" variant="outline" className="bg-background" loading={busy === `use-host-${i.id}`} onClick={() => act('use-host', i)}>
                {t('Use {host}', { host: location.hostname })}
              </Button>
              <Button size="sm" variant="ghost" asChild><a href={`#/networks/${i.id}?tab=settings`}>{t('Open {name}', { name: i.name })}</a></Button>
            </>
          )}
        >
          {t('Client configs need it to connect.')}
        </Notice>,
      );
    }
    if (!s.mock && !i.up) {
      out.push(
        <Notice
          key={`down-${i.id}`}
          tone="danger"
          icon={AlertTriangle}
          title={t('The WireGuard interface {name} is down.', { name: i.name })}
          actions={<Button size="sm" variant="outline" className="bg-background" loading={busy === `restart-${i.id}`} onClick={() => act('restart', i)}><RefreshCw />{t('Restart')}</Button>}
        >
          {i.lastError ? tServer(i.lastError) : null}
        </Notice>,
      );
    } else if (i.lastError) {
      out.push(
        <Notice
          key={`err-${i.id}`}
          tone="danger"
          title={t('{name} reported an error:', { name: i.name })}
          actions={<Button size="sm" variant="outline" className="bg-background" loading={busy === `restart-${i.id}`} onClick={() => act('restart', i)}><RefreshCw />{t('Retry')}</Button>}
        >
          {tServer(i.lastError)}
        </Notice>,
      );
    }
  }
  if (app.initialPassword && !s.demo) {
    out.push(
      <Notice key="pw" tone="warning" icon={Lock} actions={<Button size="sm" variant="outline" className="bg-background" asChild><a href="#/settings?section=account">{t('Change password')}</a></Button>}>
        {t('You are still using the generated admin password.')}
      </Notice>,
    );
  }
  if (!out.length) return null;
  return <div className="flex flex-col gap-2.5">{out}</div>;
}
