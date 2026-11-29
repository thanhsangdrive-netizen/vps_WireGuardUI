// One client: header with status and actions, then tabs: Overview (stats, traffic chart, when
// it's used, recent connections and activity), Connections, Activity and Details.

import { useState, type ReactNode } from 'react';
import {
  ArrowDownUp, Ban, CalendarClock, ChevronRight, Eye, FileText, Gauge, MoreHorizontal, Pencil, Plug, QrCode, Zap,
} from 'lucide-react';
import { t, th } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import { bytesParts, fmtBytes, fmtDate, fmtDateTime, fmtDuration, fmtRate, rangeLabel, timeAgo, timeUntil, tz } from '@/lib/format';
import type { Client } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { PageProps } from '@/app/routes';
import { navigate, setQuery } from '@/app/router';
import { Copyable, ErrorState, GroupChip, Page, PageHeader, PageLoading, StatCard, StatusDot } from '@/components/common';
import { ClientBadges, ClientStatus, clientStatus } from '@/components/client-bits';
import { ChartLegend, Heatmap, Meter, RangePicker, Sparkline, TimeSeriesChart } from '@/components/charts';
import { EventList, SessionTable, type AuditEvent, type ConnSession } from '@/components/activity';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardAction } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { openClientForm } from './client-form';
import { openConnect } from './connect-dialog';
import { ClientAvatar, ClientMenuItems, ip, useInterfaces } from './shared';

const TABS = ['overview', 'connections', 'activity', 'details'] as const;

export default function ClientPage({ params, query }: PageProps) {
  const id = Number(params.id);
  const clientQ = useApiQuery<Client>(`/api/clients/${id}`, { refetchInterval: () => (document.hidden ? false : 5000) });
  const ifsQ = useInterfaces();
  const tab = (TABS as readonly string[]).includes(query.tab) ? query.tab : 'overview';
  const c = clientQ.data;

  if (clientQ.error) {
    return (
      <Page>
        <PageHeader title={t('Clients')} eyebrow={<a href="#/clients" className="hover:text-foreground">{t('Clients')}</a>} />
        <ErrorState error={clientQ.error} onRetry={() => clientQ.refetch()} />
      </Page>
    );
  }
  if (!c) return <PageLoading />;

  const ifs = ifsQ.data || [];
  const iface = ifs.find((x) => x.id === c.interfaceId) || ifs[0];
  const device = c.keyMode === 'device';

  return (
    <Page>
      <PageHeader
        title={c.name}
        icon={<ClientAvatar client={c} className="size-12 text-sm" />}
        eyebrow={(
          <span className="flex flex-wrap items-center gap-1.5">
            <a href="#/clients" className="hover:text-foreground">{t('Clients')}</a>
            {c.groupName && (
              <>
                <ChevronRight className="size-3.5 text-muted-foreground/60" />
                <a href={`#/clients?group=${c.groupId}`} className="hover:text-foreground">{c.groupName}</a>
              </>
            )}
          </span>
        )}
        description={(
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <ClientStatus client={c} detail />
            <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-foreground/80">{ip(c.address)}</span>
            {ifs.length > 1 && c.interfaceName && <span className="font-mono text-[13px]">{c.interfaceName}</span>}
            <ClientBadges client={c} />
          </span>
        )}
        actions={(
          <>
            <Button onClick={() => openConnect(c)} data-a="connect">
              {device ? <FileText /> : <QrCode />}
              {device ? t('Config template') : t('Connect')}
            </Button>
            <Button variant="outline" onClick={() => openClientForm(c)} data-a="edit"><Pencil />{t('Edit')}</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('More actions')} title={t('More actions')} data-a="more"><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <ClientMenuItems client={c} includeEdit={false} includeConnect={!device} onDeleted={() => navigate('#/clients', { replace: true })} />
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      />

      <Tabs value={tab} onValueChange={(v) => setQuery({ tab: v === 'overview' ? null : v })} className="gap-6">
        <div className="-mt-2 overflow-x-auto border-b scroll-thin">
          <TabsList variant="line" className="h-auto gap-4 p-0">
            {[
              ['overview', t('Overview')],
              ['connections', t('Connections')],
              ['activity', t('Activity')],
              ['details', t('Details')],
            ].map(([k, label]) => (
              <TabsTrigger key={k} value={k} data-tab={k} onClick={() => setQuery({ tab: k === 'overview' ? null : k })} className="flex-none rounded-none px-1 pb-2.5 pt-1 group-data-[orientation=horizontal]/tabs:after:bottom-0 after:bg-primary">{label}</TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="overview" className="grid min-w-0 grid-cols-1 gap-6">
          <Overview c={c} />
        </TabsContent>
        <TabsContent value="connections" className="min-w-0">
          <ConnectionsCard c={c} limit={50} />
        </TabsContent>
        <TabsContent value="activity" className="min-w-0">
          <ActivityCard c={c} limit={50} />
        </TabsContent>
        <TabsContent value="details" className="min-w-0">
          <DetailsTab c={c} iface={iface} multi={ifs.length > 1} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

// ------------------------------------------------------------------ overview

function Overview({ c }: { c: Client }) {
  const [range, setRange] = useState('7d');
  const aQ = useApiQuery<any>(`/api/clients/${c.id}/analytics?range=${range}&tz=${tz()}`, {
    refetchInterval: () => (document.hidden ? false : 60_000),
    placeholderData: (prev: any) => prev,
  });
  const a = aQ.data;
  const st = clientStatus(c);
  const hist: number[] = (c.history || []).map((h: number[]) => (h[1] || 0) + (h[2] || 0));
  const [rateValue, rateUnit] = splitUnit(fmtRate(c.downRate + c.upRate));
  const [totalValue, totalUnit] = bytesParts(c.totalDown + c.totalUp);

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="gap-0 py-0 shadow-card" data-tile="status">
          <CardContent className="flex h-full flex-col gap-3 p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Plug className="size-4" />{t('Status')}</div>
            <div className="flex items-center gap-3">
              <StatusDot online={st.tone === 'online'} tone={st.tone === 'problem' ? 'danger' : undefined} className="size-3" />
              <div className="min-w-0">
                <div className={cn('text-2xl font-semibold tracking-tight', st.tone === 'problem' && 'text-danger')}>{st.label}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {c.online ? t('Handshake {ago}', { ago: timeAgo(c.lastHandshake) }) : st.detail || (c.enabled ? t('Not connected yet') : t('No VPN access'))}
                </div>
              </div>
            </div>
            <ClientBadges client={c} className="mt-auto" />
          </CardContent>
        </Card>
        <StatCard
          label={t('Current speed')}
          icon={Zap}
          value={rateValue}
          unit={rateUnit}
          sub={<RateKeys down={fmtRate(c.downRate)} up={fmtRate(c.upRate)} />}
        >
          <Sparkline values={hist} height={32} />
        </StatCard>
        <StatCard
          label={t('Total transfer')}
          icon={ArrowDownUp}
          value={totalValue}
          unit={totalUnit}
          sub={(
            <span className="grid gap-1">
              <RateKeys down={fmtBytes(c.totalDown)} up={fmtBytes(c.totalUp)} />
              <span>{t('since {date}', { date: fmtDate(c.createdAt) })}</span>
            </span>
          )}
        />
        <Card className="gap-0 py-0 shadow-card" data-tile="limits">
          <CardContent className="flex h-full flex-col gap-3 p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Gauge className="size-4" />{t('Limits')}</div>
            {c.quotaBytes ? (
              <div className="grid gap-1.5">
                <Meter used={c.quotaUsed} limit={c.quotaBytes} />
                <span className="text-xs text-muted-foreground">{c.quotaPeriod === 'monthly' ? t('Resets on the 1st of each month') : t('One-time data limit')}</span>
              </div>
            ) : (
              <div className="text-lg font-semibold tracking-tight">{t('No data limit')}</div>
            )}
            <div className="mt-auto flex items-start gap-1.5 text-xs text-muted-foreground">
              <CalendarClock className="mt-px size-3.5 shrink-0" />
              <span>
                {c.expiresAt
                  ? <>{c.enabled || c.disabledReason !== 'expired' ? t('Expires {when}', { when: timeUntil(c.expiresAt) }) : t('Expired')} · {fmtDateTime(c.expiresAt)}</>
                  : t('Never expires')}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="gap-4 shadow-card">
        <CardHeader className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <CardTitle className="text-base">{t('Usage')}</CardTitle>
            <CardDescription>{rangeLabel(range)}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <ChartLegend />
            <RangePicker value={range} onChange={setRange} options={['24h', '7d', '30d', '90d']} />
          </div>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground" data-range-stats>
            {a ? (
              <>
                <span>{th('Total {value}', { value: <strong className="font-semibold text-foreground tabular-nums">{fmtBytes(a.totals.down + a.totals.up)}</strong> })}</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3 rounded-full bg-chart-down" />{th('Download {value}', { value: <strong className="font-semibold text-foreground tabular-nums">{fmtBytes(a.totals.down)}</strong> })}</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3 rounded-full bg-chart-up" />{th('Upload {value}', { value: <strong className="font-semibold text-foreground tabular-nums">{fmtBytes(a.totals.up)}</strong> })}</span>
                <span>{a.sessions === 1 ? t('{n} connection', { n: a.sessions }) : t('{n} connections', { n: a.sessions })}</span>
                <span>{t('Online {duration}', { duration: fmtDuration(a.onlineMs) })}</span>
              </>
            ) : <Skeleton className="h-5 w-96 max-w-full" />}
          </div>
          {a ? (
            <TimeSeriesChart data={a.series} range={range} height={260} ariaLabel={t('Traffic for {name}', { name: c.name })} />
          ) : <Skeleton className="h-[260px] w-full rounded-lg" />}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="min-w-0 xl:col-span-3"><ConnectionsCard c={c} limit={8} compact /></div>
        <div className="min-w-0 xl:col-span-2"><ActivityCard c={c} limit={8} compact /></div>
      </div>

      <Card className="gap-4 shadow-card">
        <CardHeader>
          <CardTitle className="text-base">{t('When it\'s used')}</CardTitle>
          <CardDescription>{t('last 28 days, your local time')}</CardDescription>
        </CardHeader>
        <CardContent>
          {a ? <Heatmap cells={a.heatmap} days={28} /> : <Skeleton className="h-44 w-full rounded-lg" />}
        </CardContent>
      </Card>
    </>
  );
}

function splitUnit(s: string): [string, string] {
  const i = s.indexOf(' ');
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
}

function RateKeys({ down, up }: { down: string; up: string }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
      <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-2.5 rounded-full bg-chart-down" />{down}</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-2.5 rounded-full bg-chart-up" />{up}</span>
    </span>
  );
}

// ------------------------------------------------------------------ connections / activity

function ConnectionsCard({ c, limit, compact }: { c: Client; limit: number; compact?: boolean }) {
  const q = useApiQuery<ConnSession[]>(`/api/sessions?client=${c.id}&limit=${limit}`, { refetchInterval: () => (document.hidden ? false : 60_000) });
  return (
    <Card className="h-full gap-0 overflow-hidden py-0 shadow-card" data-card="connections">
      <CardHeader className="border-b px-5 py-4 [.border-b]:pb-4">
        <CardTitle className="text-base">{t('Connections')}</CardTitle>
        <CardDescription>{t('most recent')}</CardDescription>
        <CardAction className="flex flex-wrap justify-end gap-1">
          {compact ? (
            <Button variant="ghost" size="sm" onClick={() => setQuery({ tab: 'connections' })}>{t('View all')}<ChevronRight /></Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" asChild><a href={`#/monitor?tab=block&client=${c.id}`}><Ban />{t('Blocking')}</a></Button>
              <Button variant="ghost" size="sm" asChild><a href={`#/monitor?tab=timeline&client=${c.id}&range=30d`}><Eye />{t('Full history')}</a></Button>
            </>
          )}
        </CardAction>
      </CardHeader>
      <div className="min-w-0 overflow-x-auto [&_td:first-child]:pl-5 [&_th:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:last-child]:pr-5">
        {q.data ? <SessionTable sessions={q.data} showClient={false} /> : <ListRows />}
      </div>
    </Card>
  );
}

function ActivityCard({ c, limit, compact }: { c: Client; limit: number; compact?: boolean }) {
  const q = useApiQuery<AuditEvent[]>(`/api/events?client=${c.id}&limit=${limit}`, { refetchInterval: () => (document.hidden ? false : 60_000) });
  return (
    <Card className="h-full gap-0 overflow-hidden py-0 shadow-card" data-card="activity">
      <CardHeader className="border-b px-5 py-4 [.border-b]:pb-4">
        <CardTitle className="text-base">{t('Activity')}</CardTitle>
        <CardAction>
          {compact
            ? <Button variant="ghost" size="sm" onClick={() => setQuery({ tab: 'activity' })}>{t('View all')}<ChevronRight /></Button>
            : <Button variant="ghost" size="sm" asChild><a href={`#/monitor?tab=log&client=${c.id}`}><Eye />{t('Full log')}</a></Button>}
        </CardAction>
      </CardHeader>
      <div className="px-5">
        {q.data ? <EventList events={q.data} /> : <ListRows />}
      </div>
    </Card>
  );
}

function ListRows() {
  return (
    <div className="grid gap-3 p-5" aria-busy="true">
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8 w-full" />)}
    </div>
  );
}

// ------------------------------------------------------------------ details

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function Default() {
  return <span className="ml-2 rounded border bg-muted/60 px-1.5 py-px text-[11px] text-muted-foreground">{t('default')}</span>;
}

function Mono({ children }: { children: ReactNode }) {
  return <code className="break-all font-mono text-[13px]">{children}</code>;
}

function exitState(c: Client) {
  if (!c.enabled) return t('Off: this client is disabled');
  if (c.exit.online) return t('Working');
  return c.lastHandshake ? t('Offline') : t('Not set up yet: run the Linux command from Connect on that server');
}

function DetailsTab({ c, iface, multi }: { c: Client; iface?: any; multi: boolean }) {
  const s = iface || {};
  const keepalive = c.keepalive ?? s.keepalive;
  const mtu = c.mtu || s.mtu;
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <Card className="gap-0 py-0 shadow-card" data-card="connection">
        <CardHeader className="border-b px-5 py-4 [.border-b]:pb-4"><CardTitle className="text-base">{t('Connection')}</CardTitle></CardHeader>
        <CardContent className="px-5">
          <dl className="divide-y">
            <Row label={t('Status')}><ClientStatus client={c} detail /></Row>
            <Row label={t('Group')}>
              {c.groupName
                ? <a href={`#/clients?group=${c.groupId}`} className="inline-flex"><GroupChip name={c.groupName} color={c.groupColor} /></a>
                : <span className="text-muted-foreground">{t('No group')}</span>}
            </Row>
            {multi && iface && (
              <Row label={t('Network')}>
                <a href={`#/networks/${iface.id}`} className="font-mono text-[13px] hover:underline underline-offset-4">{iface.iface}</a>
                <span className="ml-2 text-xs text-muted-foreground">{t('port {port}', { port: iface.port })}</span>
              </Row>
            )}
            <Row label={t('VPN address')}><Copyable value={ip(c.address)} /></Row>
            {c.address6 && <Row label="IPv6"><Copyable value={ip(c.address6)} /></Row>}
            {c.routedIps && <Row label={t('Networks behind')}><Mono>{c.routedIps}</Mono></Row>}
            {c.exit && (
              <Row label={t('Internet exit')}>
                <div className="grid gap-0.5">
                  <span className="inline-flex items-center gap-2"><StatusDot online={c.enabled && !!c.exit.online} pulse={false} />{exitState(c)}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('{n} devices go out through it', { n: c.exit.users })} ({c.exit.for === 'all' ? t('every device on this network') : t('chosen groups and devices')})
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {c.exit.fallback ? t('If it goes offline: its devices go out directly from this server') : t('If it goes offline: its devices have no internet')}
                  </span>
                </div>
              </Row>
            )}
            {c.exitVia && (
              <Row label={t('Goes out through')}>
                <div className="grid gap-0.5">
                  <a href={`#/clients/${c.exitVia.id}`} className="w-fit font-medium hover:underline underline-offset-4">{c.exitVia.name}</a>
                  {!c.exitVia.online && (
                    <span className="text-xs text-muted-foreground">
                      {c.exitVia.fallback ? t('(offline: goes out directly from this server for now)') : t('(offline: no internet until it is back)')}
                    </span>
                  )}
                </div>
              </Row>
            )}
            <Row label={t('Access')}>
              {c.firewall ? th('Only {rules}', { rules: <Mono>{c.firewall}</Mono> }) : t('Everything the network allows')}
            </Row>
            <Row label={t('Last endpoint')}>
              {c.endpoint ? <Copyable value={c.endpoint} /> : <span className="text-muted-foreground">{t('Unknown')}</span>}
            </Row>
            {c.note && <Row label={t('Note')}><span className="whitespace-pre-wrap">{c.note}</span></Row>}
            <Row label={t('Created')}>{fmtDateTime(c.createdAt)}</Row>
            <Row label={t('Share links')}>{c.shareLinks ? t('{n} active', { n: c.shareLinks }) : t('None')}</Row>
          </dl>
        </CardContent>
      </Card>

      <div className="grid content-start gap-6">
        <Card className="gap-0 py-0 shadow-card" data-card="keys">
          <CardHeader className="border-b px-5 py-4 [.border-b]:pb-4"><CardTitle className="text-base">{t('Keys')}</CardTitle></CardHeader>
          <CardContent className="px-5">
            <dl className="divide-y">
              <Row label={t('Public key')}><Copyable value={c.publicKey} /></Row>
              <Row label={t('Private key')}>{c.keyMode === 'device' ? t('Kept on the device') : t('Generated on the server')}</Row>
              <Row label={t('Preshared key')}>{c.hasPresharedKey ? t('Yes') : t('No')}</Row>
            </dl>
          </CardContent>
        </Card>
        <Card className="gap-0 py-0 shadow-card" data-card="config">
          <CardHeader className="border-b px-5 py-4 [.border-b]:pb-4"><CardTitle className="text-base">{t('Configuration')}</CardTitle></CardHeader>
          <CardContent className="px-5">
            <dl className="divide-y">
              <Row label="Allowed IPs"><Mono>{c.allowedIps || s.allowedIps}</Mono>{!c.allowedIps && <Default />}</Row>
              <Row label="DNS"><Mono>{c.dns || s.dns || t('None')}</Mono>{!c.dns && <Default />}</Row>
              <Row label="Keepalive">{keepalive ? `${keepalive}s` : t('Off')}{(c.keepalive === null || c.keepalive === undefined) && <Default />}</Row>
              <Row label="MTU">{mtu || t('Automatic')}{!c.mtu && <Default />}</Row>
              {c.peerEndpoint && <Row label={t('Server connects to')}><Mono>{c.peerEndpoint}</Mono></Row>}
              {c.peerKeepalive ? <Row label={t('Server keepalive')}>{c.peerKeepalive}s</Row> : null}
            </dl>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
