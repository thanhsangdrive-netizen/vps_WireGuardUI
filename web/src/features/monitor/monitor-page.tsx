// Monitoring: who connected from where, which sites they looked up and where their data went.
// Also the place to block websites, addresses and ports (the Blocking tab and the Block buttons).
//
// URL: #/monitor?tab=sites|traffic|connections|timeline|log|block&range=1h|24h|7d|30d|custom
//      &from=<ms>&to=<ms>&client=<id>|group=<id>&q=<search>&type=<event type>&blocked=1

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  ArrowDown, ArrowDownUp, ArrowUp, Ban, CalendarRange, Clock, Download, Eye, Globe, Network, Plug,
  ScrollText, Settings,
} from 'lucide-react';
import { t, tServer, locale } from '@/i18n';
import type { PageProps } from '@/app/routes';
import { href, setQuery } from '@/app/router';
import { get } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { notify } from '@/lib/notify';
import { bytesParts, downloadCsv, fmtBytes, fmtNum, RANGES, tz } from '@/lib/format';
import type { Client, Group } from '@/lib/types';
import { cn } from '@/lib/utils';
import { ErrorState, Notice, Page, PageHeader, PageLoading, SearchInput, StatCard } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  apiParams, DAY, filterKey, loadPrefs, RANGE_KEYS, savePrefs, TAB_KEYS, toLocalInput, windowOf, WhoPicker,
  type Filters, type Prefs, type TabKey,
} from './shared';
import { openBlockDialog } from './block-dialog';
import { openMonitorSettings, type SettingsOptions } from './settings-sheet';
import { SitesTab } from './tab-sites';
import { TrafficTab } from './tab-traffic';
import { ConnectionsTab } from './tab-connections';
import { TimelineTab } from './tab-timeline';
import { LogTab } from './tab-log';
import { BlockingTab, visibleRules } from './tab-blocking';

/** What every tab receives. */
export interface TabProps {
  f: Filters;
  mon: any;
  clients: Client[];
  groups: Group[];
  /** A client, group or search narrows the list */
  filtered: boolean;
  /** Open "Add a blocking rule", prefilled (who defaults to the client or group chosen at the top). */
  openBlock: (values: string, who?: string) => void;
  openSettings: (opts?: SettingsOptions) => void;
  turnOn: () => void;
  clearFilters: () => void;
}

const TABS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'sites', label: t('Websites'), icon: Globe },
  { key: 'traffic', label: t('Traffic'), icon: ArrowDownUp },
  { key: 'connections', label: t('Connections'), icon: Plug },
  { key: 'timeline', label: t('Timeline'), icon: Clock },
  { key: 'log', label: t('Audit log'), icon: ScrollText },
  { key: 'block', label: t('Blocking'), icon: Ban },
];

const RANGE_NAMES: Record<string, string> = { '1h': t('1 hour'), '24h': t('24 hours'), '7d': t('7 days'), '30d': t('30 days') };

export default function MonitorPage({ query }: PageProps) {
  const monQ = useApiQuery<any>('/api/monitor', { refetchInterval: () => (document.hidden ? false : 30_000) });
  const clientsQ = useApiQuery<Client[]>('/api/clients');
  const groupsQ = useApiQuery<{ groups: Group[] }>('/api/groups');
  const clients = clientsQ.data || [];
  const groups = groupsQ.data?.groups || [];

  // ------------------------------------------------------------ state (the URL is the source of truth)
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const updatePrefs = (patch: Partial<Prefs>) => setPrefs((p) => { const n = { ...p, ...patch }; savePrefs(n); return n; });
  const [defaults] = useState(() => ({ from: Date.now() - DAY, to: Date.now() }));

  const tab: TabKey = (TAB_KEYS as readonly string[]).includes(query.tab) ? (query.tab as TabKey) : 'sites';
  const range = (RANGE_KEYS as readonly string[]).includes(query.range) ? query.range : prefs.range;
  const who = /^\d+$/.test(query.client || '') ? `c:${query.client}` : /^\d+$/.test(query.group || '') ? `g:${query.group}` : '';
  const type = query.type || '';
  const blocked = query.blocked === '1';
  const f: Filters = useMemo(() => ({
    range,
    from: Number(query.from) || defaults.from,
    to: Number(query.to) || defaults.to,
    who,
    q: (query.q || '').trim(),
  }), [range, query.from, query.to, who, query.q, defaults]);

  // Search box: typed text goes to the URL after a short pause
  const [qInput, setQInput] = useState(query.q || '');
  const pushed = useRef(query.q || '');
  useEffect(() => {
    const v = query.q || '';
    if (v !== pushed.current) { pushed.current = v; setQInput(v); }
  }, [query.q]);
  useEffect(() => {
    const id = setTimeout(() => {
      const v = qInput.trim();
      if (v !== (query.q || '')) { pushed.current = v; setQuery({ q: v || null }); }
    }, 300);
    return () => clearTimeout(id);
  }, [qInput]); // eslint-disable-line react-hooks/exhaustive-deps

  const setWho = (v: string) => setQuery({ client: v.startsWith('c:') ? v.slice(2) : null, group: v.startsWith('g:') ? v.slice(2) : null });
  const clearFilters = () => { pushed.current = ''; setQInput(''); setQuery({ client: null, group: null, q: null }); };
  const pickRange = (v: string) => {
    if (v === 'custom') {
      if (range === 'custom') return;
      const w = windowOf(f);
      setQuery({ range: 'custom', from: w.from, to: w.to });
    } else {
      updatePrefs({ range: v });
      setQuery({ range: null, from: null, to: null });
    }
  };

  // On a phone the tabs scroll sideways: keep the active one in view
  const tabBar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = tabBar.current;
    const el = bar?.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
    if (bar && el && bar.scrollWidth > bar.clientWidth) bar.scrollLeft += el.getBoundingClientRect().left - bar.getBoundingClientRect().left - (bar.clientWidth - el.offsetWidth) / 2;
  }, [tab, monQ.isSuccess]);

  // ------------------------------------------------------------ data
  const summary = useQuery({
    queryKey: ['/api/monitor/summary', filterKey({ ...f, q: '' })],
    queryFn: () => get(`/api/monitor/summary?${apiParams(f, { q: '' })}`),
    enabled: tab !== 'block',
    placeholderData: keepPreviousData,
  });
  const blocking = useApiQuery<any>(tab === 'block' ? '/api/blocking' : null);

  if (monQ.isPending) return <PageLoading />;
  if (monQ.isError) return <ErrorState error={monQ.error} onRetry={() => monQ.refetch()} />;
  const mon = monQ.data;

  const openSettings = (opts?: SettingsOptions) => openMonitorSettings(mon, opts);
  const turnOn = () => openSettings({ turnOn: true });
  const openBlock = (values: string, whoArg?: string) => openBlockDialog({ values, who: whoArg ?? who, clients, groups });
  const tabProps: TabProps = { f, mon, clients, groups, filtered: !!(f.q || f.who), openBlock, openSettings, turnOn, clearFilters };

  // ------------------------------------------------------------ export
  function exportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    if (tab === 'block') {
      const list = visibleRules(blocking.data?.rules || [], f, clients);
      downloadCsv(`blocking-rules-${stamp}.csv`, [
        ['type', 'value', 'applies_to', 'target', 'action', 'note', 'blocked_lookups', 'last_blocked', 'added', 'added_by'],
        ...list.map((r: any) => [r.kind, r.value, r.scope, r.targetName || '', r.action, r.note, r.kind === 'domain' ? r.hits : '',
          r.lastHit ? new Date(r.lastHit).toLocaleString(locale) : '', new Date(r.createdAt).toLocaleString(locale), r.createdBy || '']),
      ]);
      return;
    }
    if (tab === 'timeline' && !f.who.startsWith('c:')) { notify.error(t('Choose a client first')); return; }
    const endpoint = { sites: 'domains', traffic: 'flows', connections: 'sessions', timeline: 'timeline', log: 'log' }[tab];
    const extra = tab === 'sites' ? { by: prefs.sitesBy, blocked: blocked ? '1' : '' }
      : tab === 'traffic' ? { by: prefs.trafficBy } : tab === 'log' ? { type } : {};
    const a = document.createElement('a');
    a.href = `/api/monitor/${endpoint}?${apiParams(f, { ...extra, format: 'csv', tz: String(tz()) })}`;
    a.download = '';
    document.body.append(a);
    a.click();
    a.remove();
  }

  // ------------------------------------------------------------ status notices
  const s = mon.settings;
  const notices = [];
  if (!s.enabled && tab !== 'block') {
    notices.push(
      <Notice key="off" icon={Eye} title={t('Monitoring is off.')} actions={<Button size="sm" onClick={turnOn}>{t('Turn on')}</Button>}>
        {t('Connections are still recorded. Turn it on to also log the sites people look up and the addresses they connect to.')}
      </Notice>,
    );
  } else if (!mon.simulated) {
    const errs = Object.entries(mon.dns?.errors || {});
    if (s.dns && errs.length) {
      notices.push(
        <Notice key="dns" tone="warning">
          {t('The DNS server cannot listen on {addresses}: sites are not logged there.', { addresses: errs.map(([a, why]) => `${a} (${tServer(why)})`).join(', ') })}
        </Notice>,
      );
    }
    if (s.flows && mon.flows?.error) {
      notices.push(<Notice key="flows" tone="warning">{t('Connection log: {error}', { error: tServer(mon.flows.error) })}</Notice>);
    }
    if (mon.firewallError) notices.push(<Notice key="fw" tone="danger">{tServer(mon.firewallError)}</Notice>);
  }

  const tabHref = (k: TabKey) => href('/monitor', { ...query, tab: k === 'sites' ? null : k });
  const sum = summary.data;

  return (
    <Page>
      <PageHeader
        title={t('Monitoring')}
        description={t('Who connected from where, which sites they used and where their data went.')}
        actions={(
          <>
            <Button variant="outline" onClick={exportCsv}><Download />{t('Export CSV')}</Button>
            <Button variant="outline" onClick={() => openSettings()} aria-label={t('Monitoring settings')} title={t('Monitoring settings')}>
              <Settings /><span className="hidden sm:inline">{t('Settings')}</span>
            </Button>
          </>
        )}
      />

      <Tabs value={tab} onValueChange={(v) => setQuery({ tab: v === 'sites' ? null : v })} className="-mt-1 gap-0">
        <div ref={tabBar} className="scroll-thin -mx-4 overflow-x-auto border-b px-4 md:mx-0 md:px-0">
          <TabsList variant="line" aria-label={t('Monitoring sections')} className="h-10 gap-1 p-0">
            {TABS.map(({ key, label, icon: Icon }) => (
              <TabsTrigger key={key} value={key} data-tab={key} className="h-10 flex-none px-3 group-data-[orientation=horizontal]/tabs:after:bottom-0 data-[state=active]:after:bg-brand">
                <Icon className="size-4" />{label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>

      {notices.length > 0 && <div className="-mt-2 grid gap-2.5">{notices}</div>}

      {/* Filters: time range, client or group, search */}
      <div className="-mt-2 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        {tab !== 'block' && (
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={(v) => v && pickRange(v)} aria-label={t('Time range')} className="bg-background">
              {RANGE_KEYS.filter((k) => k !== 'custom').map((k) => (
                <ToggleGroupItem key={k} value={k} aria-label={RANGE_NAMES[k]} title={RANGE_NAMES[k]} className="px-2.5 text-xs font-medium data-[state=on]:bg-foreground data-[state=on]:text-background">
                  {RANGES.find((r) => r.key === k)?.label}
                </ToggleGroupItem>
              ))}
              <ToggleGroupItem value="custom" className="gap-1.5 px-2.5 text-xs font-medium data-[state=on]:bg-foreground data-[state=on]:text-background">
                <CalendarRange className="size-3.5" />{t('Custom')}
              </ToggleGroupItem>
            </ToggleGroup>
            {range === 'custom' && <CustomRange from={f.from} to={f.to} />}
          </div>
        )}
        <div className={cn('flex flex-col gap-2 sm:flex-row', tab !== 'block' && 'lg:ml-auto')}>
          <WhoPicker
            value={who}
            onChange={setWho}
            clients={clients}
            groups={groups}
            label={t('Filter by client or group')}
            className="h-9 w-full sm:w-60"
          />
          <SearchInput
            value={qInput}
            onChange={setQInput}
            placeholder={tab === 'block' ? t('Search rules…') : t('Search a site, address or IP…')}
            className="w-full sm:w-72"
          />
        </div>
      </div>

      {tab !== 'block' && !summary.isError && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {!sum ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[126px] rounded-xl" />) : (
            <>
              <StatCard href={tabHref('connections')} label={t('Connections')} icon={Plug} value={fmtNum(sum.sessions)} sub={t('sessions in this period')} />
              <StatCard href={tabHref('sites')} label={t('Websites')} icon={Globe} value={fmtNum(sum.sites)} sub={t('{n} lookups', { n: fmtNum(sum.lookups) })} />
              <StatCard href={tabHref('traffic')} label={t('Destinations')} icon={Network} value={fmtNum(sum.destinations)} sub={t('{n} connections', { n: fmtNum(sum.connections) })} />
              <StatCard
                href={tabHref('traffic')}
                label={t('Data')}
                icon={ArrowDown}
                value={bytesParts(sum.down)[0]}
                unit={bytesParts(sum.down)[1]}
                sub={<span className="inline-flex items-center gap-1"><ArrowUp className="size-3" />{fmtBytes(sum.up)} {t('sent')}</span>}
              />
            </>
          )}
        </div>
      )}

      {tab === 'sites' && (
        <SitesTab
          {...tabProps}
          sitesBy={prefs.sitesBy}
          setSitesBy={(v) => updatePrefs({ sitesBy: v })}
          blocked={blocked}
          setBlocked={(v) => setQuery({ blocked: v ? '1' : null })}
        />
      )}
      {tab === 'traffic' && <TrafficTab {...tabProps} trafficBy={prefs.trafficBy} setTrafficBy={(v) => updatePrefs({ trafficBy: v })} />}
      {tab === 'connections' && <ConnectionsTab {...tabProps} />}
      {tab === 'timeline' && <TimelineTab {...tabProps} setWho={setWho} />}
      {tab === 'log' && <LogTab {...tabProps} type={type} setType={(v) => setQuery({ type: v || null })} />}
      {tab === 'block' && <BlockingTab {...tabProps} blocking={blocking} />}
    </Page>
  );
}

/** Start and end of a custom range. Applied as soon as both are valid. */
function CustomRange({ from, to }: { from: number; to: number }) {
  const [a, setA] = useState(toLocalInput(from));
  const [b, setB] = useState(toLocalInput(to));
  useEffect(() => { setA(toLocalInput(from)); setB(toLocalInput(to)); }, [from, to]);
  const parse = (v: string) => new Date(v).getTime();
  const apply = (na: string, nb: string) => {
    const x = parse(na);
    const y = parse(nb);
    if (Number.isFinite(x) && Number.isFinite(y) && x < y && new Date(x).getFullYear() >= 2000) setQuery({ range: 'custom', from: x, to: y });
  };
  const check = () => {
    const x = parse(a);
    const y = parse(b);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x >= y) {
      notify.error(t('The start must be before the end'));
      setA(toLocalInput(from));
      setB(toLocalInput(to));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="datetime-local" className="h-8 w-auto text-sm" aria-label={t('Start time')} value={a} onChange={(e) => { setA(e.target.value); apply(e.target.value, b); }} onBlur={check} />
      <span className="text-sm text-muted-foreground">{t('to')}</span>
      <Input type="datetime-local" className="h-8 w-auto text-sm" aria-label={t('End time')} value={b} onChange={(e) => { setB(e.target.value); apply(a, e.target.value); }} onBlur={check} />
    </div>
  );
}

