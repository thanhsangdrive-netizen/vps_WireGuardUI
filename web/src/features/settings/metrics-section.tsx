// Settings → Metrics: Prometheus and JSON endpoints with a bearer token.

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { t, th } from '@/i18n';
import { post, put } from '@/lib/api';
import { useApiQuery, queryClient } from '@/lib/query';
import { notify } from '@/lib/notify';
import { fmtDateTime } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CopyButton, ErrorState, Notice } from '@/components/common';
import { confirm } from '@/components/dialogs';
import { SettingsCard, KeyValue, OnOffBadge, CardSkeleton, CopyField, Code } from './settings-card';

interface MetricsState { enabled: boolean; hasToken: boolean; tokenCreatedAt: number | null }
const KEY = '/api/metrics/settings';

function scrapeConfig(token: string | null) {
  const u = new URL(location.origin);
  return `scrape_configs:
  - job_name: wireguard
    scheme: ${u.protocol.replace(':', '')}
    metrics_path: /api/metrics/prometheus
    authorization:
      credentials: ${token || '<your-metrics-token>'}${u.protocol === 'https:' ? `
    tls_config:
      insecure_skip_verify: true   # ${t('remove when the panel has a trusted certificate')}` : ''}
    static_configs:
      - targets: ['${u.host}']`;
}

export function MetricsSection() {
  const { data: state, isLoading, error, refetch } = useApiQuery<MetricsState>(KEY);
  // Shown once, right after it is created (kept while the section is open)
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [busy, setBusy] = useState<'toggle' | 'token' | null>(null);

  if (isLoading) return <><CardSkeleton /><CardSkeleton lines={2} /></>;
  if (error || !state) return <ErrorState error={error} onRetry={refetch} />;

  const promUrl = `${location.origin}/api/metrics/prometheus`;
  const jsonUrl = `${location.origin}/api/metrics/json`;
  const curl = `curl -s${location.protocol === 'https:' ? 'k' : ''} -H "Authorization: Bearer ${freshToken || '<token>'}" ${jsonUrl}`;
  const setState = (s: MetricsState) => queryClient.setQueryData([KEY], s);

  async function createToken() {
    const res = await post('/api/metrics/token');
    setFreshToken(res.token);
    setState({ enabled: res.enabled, hasToken: res.hasToken, tokenCreatedAt: res.tokenCreatedAt });
  }

  async function toggle(enabled: boolean) {
    setBusy('toggle');
    try {
      const s = await put<MetricsState>(KEY, { enabled });
      setState(s);
      notify.success(s.enabled ? t('Metrics endpoints on') : t('Metrics endpoints off'));
      if (s.enabled && !s.hasToken) await createToken();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  }

  async function newToken() {
    if (state!.hasToken) {
      const ok = await confirm({
        title: t('Replace the metrics token?'),
        message: t('The current token stops working at once. Update Prometheus and your scripts with the new one.'),
        confirmLabel: t('Replace token'),
        danger: true,
      });
      if (!ok) return;
    }
    setBusy('token');
    try {
      await createToken();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <SettingsCard
        title={t('Metrics endpoints')}
        description={t('Let Prometheus, Grafana or your own scripts read live numbers: interfaces up, peers configured, enabled and connected, bytes sent and received per client, latest handshake, data limits. The metric names match wg-easy, so its Grafana dashboards work as they are.')}
        action={<OnOffBadge on={state.enabled} />}
        footer={(
          <Button variant={state.hasToken ? 'outline' : 'default'} loading={busy === 'token'} onClick={newToken}>
            <KeyRound />{state.hasToken ? t('Replace token') : t('Create token')}
          </Button>
        )}
      >
        <div className="grid gap-5">
          <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border px-4 py-3.5">
            <span className="text-sm font-medium leading-relaxed">
              {th('Turn on {prom} and {json}', { prom: <Code>/api/metrics/prometheus</Code>, json: <Code>/api/metrics/json</Code> })}
            </span>
            <Switch className="mt-1" checked={state.enabled} disabled={busy === 'toggle'} onCheckedChange={toggle} />
          </label>
          <KeyValue
            rows={[
              ['Prometheus', <CopyField key="p" value={promUrl} />],
              ['JSON', <CopyField key="j" value={jsonUrl} />],
              [t('Token'), state.hasToken
                ? <span key="t">{t('Created {date}', { date: fmtDateTime(state.tokenCreatedAt!) })}</span>
                : <span key="t" className="font-medium text-warning">{t('None yet')}</span>],
            ]}
          />
          {freshToken && (
            <Notice tone="brand" icon={KeyRound} title={t('Your new token. Copy it now: it is not shown again.')}>
              <div className="mt-2"><CopyField value={freshToken} /></div>
            </Notice>
          )}
        </div>
      </SettingsCard>

      <SettingsCard
        title={t('Prometheus scrape config')}
        action={<CopyButton value={scrapeConfig(freshToken)} toast={t('Scrape config copied')} variant="outline" size="sm" showLabel label={t('Copy')} />}
      >
        <div className="grid gap-4">
          <pre className="code-block overflow-x-auto whitespace-pre! break-normal! scroll-thin">{scrapeConfig(freshToken)}</pre>
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">{t('Try the JSON endpoint from a terminal:')}</span>
              <CopyButton value={curl} className="text-muted-foreground" />
            </div>
            <pre className="code-block">{curl}</pre>
          </div>
        </div>
      </SettingsCard>
    </>
  );
}
