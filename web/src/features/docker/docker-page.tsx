import { useState } from 'react';
import type { PageProps } from '@/app/routes';
import { Container, Play, Square, RotateCw, Trash2, RefreshCw, Server, AlertTriangle } from 'lucide-react';
import { t } from '@/i18n';
import { useApiQuery, refreshAll } from '@/lib/query';
import { post } from '@/lib/api';
import { notify } from '@/lib/notify';
import { Page, PageHeader, ErrorState } from '@/components/common';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

type DockerContainer = {
  id: string; name: string; image: string; command: string; created: string;
  status: string; state: string; ports: string;
};
type DockerData = { version: string; containers: DockerContainer[]; truncated?: boolean };

export default function DockerPage(_props: PageProps) {
  const data = useApiQuery<DockerData>('/api/docker/containers', { refetchInterval: 15000 });
  const [busy, setBusy] = useState<string | null>(null);

  const action = async (container: DockerContainer, verb: 'start' | 'stop' | 'restart' | 'remove') => {
    if (verb === 'remove') {
      const confirmed = window.confirm(
        t('Remove Docker container "{name}"? The container will be force-removed. Its named volumes and bind-mounted host files are not deleted, but data stored only in the container writable layer will be lost.', { name: container.name })
      );
      if (!confirmed) return;
    }
    setBusy(container.id + ':' + verb);
    try {
      await post('/api/docker/containers/' + encodeURIComponent(container.id) + '/action', { action: verb });
      await data.refetch();
      await refreshAll();
      notify.success(t('Docker container {name}: {action}', { name: container.name, action: verb }));
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  if (data.error) return <Page><ErrorState error={data.error} onRetry={() => data.refetch()} /></Page>;

  const containers = data.data?.containers || [];
  return (
    <Page>
      <PageHeader
        title={t('Docker')}
        description={t('Inspect and control Docker containers on this VPS. Container removal does not delete Docker volumes.')}
      />
      <Card className="gap-4 p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg border bg-muted/50"><Container className="size-5" /></span>
            <div>
              <h2 className="font-semibold">{t('Docker containers')}</h2>
              <p className="text-sm text-muted-foreground">{data.data ? t('Docker Engine {version} · {count} containers', { version: data.data.version, count: containers.length }) : t('Loading Docker inventory…')}</p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => data.refetch()} loading={data.isFetching}>
            <RefreshCw className="size-3.5" />{t('Refresh')}
          </Button>
        </div>
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          <div className="flex items-start gap-2 font-medium"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{t('Before removing containers')}</div>
          <p className="mt-1 text-muted-foreground">{t('Removing a container is permanent. Data in its writable layer is lost. Docker volumes and host bind mounts are retained. This page does not delete images, networks or volumes.')}</p>
        </div>
        {!data.data ? (
          <p className="text-sm text-muted-foreground">{t('Loading Docker containers…')}</p>
        ) : containers.length === 0 ? (
          <div className="grid justify-items-center gap-2 py-10 text-center">
            <Server className="size-8 text-muted-foreground" />
            <p className="font-medium">{t('No Docker containers found')}</p>
            <p className="text-sm text-muted-foreground">{t('Docker is available, but there are no containers on this VPS.')}</p>
          </div>
        ) : (
          <div className="grid gap-3">
            {containers.map((c) => {
              const running = c.state === 'running';
              const busyAction = (verb: string) => busy === c.id + ':' + verb;
              return (
                <div key={c.id} className="grid gap-3 rounded-lg border p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold break-all">{c.name || c.id.slice(0, 12)}</h3>
                        <Badge variant={running ? 'default' : 'secondary'}>{c.state || t('Unknown')}</Badge>
                      </div>
                      <p className="mt-1 break-all text-sm text-muted-foreground">{c.image}</p>
                      <p className="mt-1 font-mono text-xs text-muted-foreground">{c.id}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{c.status}{c.ports ? ' · ' + c.ports : ''}</p>
                      {c.created && <p className="mt-1 text-xs text-muted-foreground">{t('Created')}: {c.created}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {running ? (
                        <>
                          <Button size="sm" variant="outline" disabled={!!busy} loading={busyAction('stop')} onClick={() => action(c, 'stop')}><Square className="size-3.5" />{t('Stop')}</Button>
                          <Button size="sm" variant="outline" disabled={!!busy} loading={busyAction('restart')} onClick={() => action(c, 'restart')}><RotateCw className="size-3.5" />{t('Restart')}</Button>
                        </>
                      ) : (
                        <Button size="sm" variant="outline" disabled={!!busy} loading={busyAction('start')} onClick={() => action(c, 'start')}><Play className="size-3.5" />{t('Start')}</Button>
                      )}
                      <Button size="sm" variant="destructive" disabled={!!busy} loading={busyAction('remove')} onClick={() => action(c, 'remove')}><Trash2 className="size-3.5" />{t('Remove')}</Button>
                    </div>
                  </div>
                  {c.command && <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">{t('Command')}</summary><pre className="mt-2 overflow-auto rounded bg-muted p-2">{c.command}</pre></details>}
                </div>
              );
            })}
          </div>
        )}
        {data.data?.truncated && <p className="text-xs text-muted-foreground">{t('Only the first 500 containers are shown.')}</p>}
      </Card>
    </Page>
  );
}
