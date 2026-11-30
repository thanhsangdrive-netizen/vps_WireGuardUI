// Clients: search, filters (status, group, network), sort, table (cards on phones), bulk actions.
// The status, group and network filters live in the URL (?filter=online&group=3&iface=2), so a
// reload or a shared link shows the same list. Only the sort order is remembered between visits.

import { useEffect, useState, type Dispatch, type MouseEvent, type SetStateAction } from 'react';
import {
  ArrowUpDown, Ban, Boxes, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, MoreHorizontal, Plus, Power,
  QrCode, Search, Settings2, Trash2, Users, X,
} from 'lucide-react';
import { t, tServer } from '@/i18n';
import { post } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { notify } from '@/lib/notify';
import { fmtBytes, fmtRate } from '@/lib/format';
import type { Client } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { PageProps } from '@/app/routes';
import { navigate, setQuery } from '@/app/router';
import { confirm } from '@/components/dialogs';
import { EmptyState, ErrorState, GroupChip, GroupDot, Page, PageHeader, SearchInput } from '@/components/common';
import { ClientBadges, ClientStatus, clientStatus } from '@/components/client-bits';
import { Meter, Sparkline } from '@/components/charts';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { openClientForm } from './client-form';
import { openConnect } from './connect-dialog';
import HoneyTunnelClientsPage from './honey-tunnel-clients-page';
import {
  ClientAvatar, ClientMenuItems, ClientsNav, clientsChanged, ip, toggleClient, useGroups, useInterfaces, type GroupsData, type Iface,
} from './shared';

const FILTERS = [
  { key: 'all', label: t('All') },
  { key: 'online', label: t('Online') },
  { key: 'offline', label: t('Offline') },
  { key: 'disabled', label: t('Disabled') },
];

const SORTS: Record<string, { label: string; fn: (a: Client, b: Client) => number }> = {
  name: { label: t('Name'), fn: (a, b) => a.name.localeCompare(b.name) },
  group: { label: t('Group'), fn: (a, b) => (a.groupName || '~').localeCompare(b.groupName || '~') || a.name.localeCompare(b.name) },
  usage: { label: t('Most traffic'), fn: (a, b) => b.totalDown + b.totalUp - (a.totalDown + a.totalUp) },
  seen: { label: t('Last seen'), fn: (a, b) => (Number(b.online) - Number(a.online)) || (b.lastHandshake || 0) - (a.lastHandshake || 0) },
  rate: { label: t('Current speed'), fn: (a, b) => b.downRate + b.upRate - (a.downRate + a.upRate) },
  created: { label: t('Newest'), fn: (a, b) => b.createdAt - a.createdAt },
};

const PAGE_SIZE = 25;
const SORT_KEY = 'wgui-clients';

function loadSort() {
  try {
    const { sort } = JSON.parse(localStorage.getItem(SORT_KEY) || '{}');
    return SORTS[sort] ? sort : 'name';
  } catch { return 'name'; }
}
function saveSort(sort: string) {
  try { localStorage.setItem(SORT_KEY, JSON.stringify({ sort })); } catch { /* ignore */ }
}

export default function ClientsPage(props: PageProps) {
  const honeyIface = String(props.query.honey || '');
  if (/^wg-honey-[a-z0-9][a-z0-9-]{0,4}$/.test(honeyIface)) return <HoneyTunnelClientsPage iface={honeyIface} />;
  return <ManagedClientsPage {...props} />;
}

function ManagedClientsPage({ query }: PageProps) {
  const clientsQ = useApiQuery<Client[]>('/api/clients', { refetchInterval: () => (document.hidden ? false : 5000) });
  const groupsQ = useGroups();
  const ifsQ = useInterfaces();
  const clients = clientsQ.data;
  const gd = groupsQ.data;
  const ifs = ifsQ.data || [];
  const multi = ifs.length > 1;

  const filter = FILTERS.some((f) => f.key === query.filter) ? query.filter : 'all';
  const group = query.group || 'all';
  const iface = multi && ifs.some((s) => String(s.id) === query.iface) ? query.iface : 'all';
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(loadSort);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());

  useEffect(() => { setPage(0); }, [filter, group, iface, q]);
  // Forget selected clients that no longer exist
  useEffect(() => {
    if (!clients || !selected.size) return;
    const ids = new Set(clients.map((c) => c.id));
    if ([...selected].some((id) => !ids.has(id))) setSelected(new Set([...selected].filter((id) => ids.has(id))));
  }, [clients]); // eslint-disable-line react-hooks/exhaustive-deps

  const newClient = () => openClientForm(null, { groupId: /^\d+$/.test(group) ? Number(group) : undefined });

  const header = (
    <PageHeader
      title={t('Clients')}
      description={t('Everyone and everything that can connect to your VPN.')}
      actions={<Button onClick={newClient} data-a="new-client"><Plus />{t('New client')}</Button>}
    />
  );

  if (clientsQ.error) return <Page>{header}<ErrorState error={clientsQ.error} onRetry={() => clientsQ.refetch()} /></Page>;

  const ql = q.trim().toLowerCase();
  const matches = (c: Client) => {
    if (iface !== 'all' && String(c.interfaceId) !== iface) return false;
    if (group === 'none' && c.groupId) return false;
    if (group !== 'all' && group !== 'none' && String(c.groupId) !== group) return false;
    if (filter === 'online' && !c.online) return false;
    if (filter === 'offline' && (c.online || !c.enabled)) return false;
    if (filter === 'disabled' && c.enabled) return false;
    if (!ql) return true;
    return [c.name, c.note, c.address, c.address6, c.endpoint, c.routedIps, c.interfaceName, c.groupName]
      .some((v) => v && String(v).toLowerCase().includes(ql));
  };

  return (
    <Page>
      {header}
      <ClientsNav active="clients" clients={clients ? clients.length : null} groups={gd ? gd.groups.length : null} />
      {!clients ? <ListSkeleton /> : !clients.length ? (
        <Card className="shadow-card">
          <EmptyState
            icon={Users}
            title={t('No clients yet')}
            description={t('Create one for each phone, laptop, server or router that should use the VPN.')}
            actions={<Button onClick={newClient} data-a="empty-new"><Plus />{t('Create your first client')}</Button>}
          />
        </Card>
      ) : (
        <ClientList
          clients={clients}
          filtered={clients.filter(matches).sort(SORTS[sort]?.fn || SORTS.name.fn)}
          gd={gd}
          ifs={ifs}
          filter={filter}
          group={group}
          iface={iface}
          q={q}
          setQ={setQ}
          sort={sort}
          setSort={(s) => { setSort(s); saveSort(s); }}
          page={page}
          setPage={setPage}
          selected={selected}
          setSelected={setSelected}
        />
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ list

function ClientList({
  clients, filtered, gd, ifs, filter, group, iface, q, setQ, sort, setSort, page, setPage, selected, setSelected,
}: {
  clients: Client[];
  filtered: Client[];
  gd?: GroupsData;
  ifs: Iface[];
  filter: string;
  group: string;
  iface: string;
  q: string;
  setQ: (v: string) => void;
  sort: string;
  setSort: (v: string) => void;
  page: number;
  setPage: (v: number) => void;
  selected: Set<number>;
  setSelected: Dispatch<SetStateAction<Set<number>>>;
}) {
  const multi = ifs.length > 1;
  const counts: Record<string, number> = {
    all: clients.length,
    online: clients.filter((c) => c.online).length,
    offline: clients.filter((c) => c.enabled && !c.online).length,
    disabled: clients.filter((c) => !c.enabled).length,
  };
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const cur = Math.min(page, pages - 1);
  const rows = filtered.slice(cur * PAGE_SIZE, (cur + 1) * PAGE_SIZE);
  const onPage = rows.filter((c) => selected.has(c.id)).length;
  const allState: boolean | 'indeterminate' = onPage === 0 ? false : onPage === rows.length ? true : 'indeterminate';

  const toggle = (id: number, on: boolean) => setSelected((prev) => {
    const s = new Set(prev);
    if (on) s.add(id); else s.delete(id);
    return s;
  });
  const toggleAll = (on: boolean) => setSelected((prev) => {
    const s = new Set(prev);
    for (const c of rows) { if (on) s.add(c.id); else s.delete(c.id); }
    return s;
  });
  const clearFilters = () => { setQ(''); setQuery({ filter: null, group: null, iface: null }); };
  const open = (e: MouseEvent, c: Client) => {
    if ((e.target as HTMLElement).closest('button, a, input, label, [role="checkbox"], [role="switch"], [role="menuitem"], [data-radix-popper-content-wrapper]')) return;
    if (window.getSelection()?.toString()) return;
    navigate(`#/clients/${c.id}`);
  };

  return (
    <>
      {/* ------------------------------------------------ toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
        <SearchInput value={q} onChange={setQ} placeholder={t('Search name, IP, note…')} className="w-full xl:w-72" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="max-w-full overflow-x-auto scroll-thin">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={filter}
              onValueChange={(v) => v && setQuery({ filter: v === 'all' ? null : v })}
              aria-label={t('Status')}
            >
              {FILTERS.map((f) => (
                <ToggleGroupItem key={f.key} value={f.key} data-filter={f.key} className="gap-1.5 px-2.5 text-xs font-medium data-[state=on]:bg-foreground data-[state=on]:text-background">
                  {f.label}
                  <span className="tabular-nums opacity-60">{counts[f.key]}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <GroupFilter clients={clients} gd={gd} group={group} />
          {multi && (
            <Select value={iface} onValueChange={(v) => setQuery({ iface: v === 'all' ? null : v })}>
              <SelectTrigger size="sm" className="w-auto max-w-56" aria-label={t('Network')} data-iface><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('All networks')}</SelectItem>
                {ifs.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    <span className="font-mono text-[13px]">{s.iface}</span>
                    <span className="text-muted-foreground">{s.network}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger size="sm" className="ml-auto w-auto" aria-label={t('Sort')} data-sort>
              <ArrowUpDown className="size-3.5" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {Object.entries(SORTS).map(([k, s]) => <SelectItem key={k} value={k}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ------------------------------------------------ list */}
      <Card className="gap-0 overflow-hidden py-0 shadow-card">
        {!filtered.length ? (
          <EmptyState
            icon={Search}
            title={t('No clients match')}
            description={t('Try another search or filter.')}
            actions={<Button variant="outline" size="sm" onClick={clearFilters} data-a="clear-filters">{t('Clear filters')}</Button>}
          />
        ) : (
          <>
            {/* Table: large screens */}
            <div className="hidden lg:block">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-10 pl-4">
                      <Checkbox checked={allState} onCheckedChange={(v) => toggleAll(!!v)} aria-label={t('Select all on this page')} data-select-all />
                    </TableHead>
                    <TableHead>{t('Client')}</TableHead>
                    <TableHead>{t('Address')}</TableHead>
                    <TableHead>{t('Status')}</TableHead>
                    <TableHead>{t('Usage')}</TableHead>
                    <TableHead className="hidden xl:table-cell">{t('Live')}</TableHead>
                    <TableHead className="w-14">{t('On')}</TableHead>
                    <TableHead className="w-28 pr-4"><span className="sr-only">{t('Actions')}</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((c) => (
                    <TableRow
                      key={c.id}
                      data-client={c.id}
                      data-state={selected.has(c.id) ? 'selected' : undefined}
                      className="cursor-pointer"
                      onClick={(e) => open(e, c)}
                    >
                      <TableCell className="pl-4">
                        <Checkbox checked={selected.has(c.id)} onCheckedChange={(v) => toggle(c.id, !!v)} aria-label={t('Select {name}', { name: c.name })} data-select={c.id} />
                      </TableCell>
                      <TableCell className="max-w-80 whitespace-normal"><NameCell c={c} /></TableCell>
                      <TableCell><AddressCell c={c} multi={multi} /></TableCell>
                      <TableCell><StatusCell c={c} /></TableCell>
                      <TableCell><UsageCell c={c} /></TableCell>
                      <TableCell className="hidden xl:table-cell"><LiveCell c={c} /></TableCell>
                      <TableCell><RowSwitch c={c} /></TableCell>
                      <TableCell className="pr-4"><RowActions c={c} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Cards: phones and tablets */}
            <div className="divide-y lg:hidden">
              <div className="flex items-center gap-3 bg-muted/40 px-4 py-2.5 text-xs font-medium text-muted-foreground">
                <Checkbox checked={allState} onCheckedChange={(v) => toggleAll(!!v)} aria-label={t('Select all on this page')} />
                {t('Select all on this page')}
              </div>
              {rows.map((c) => (
                <div
                  key={c.id}
                  data-client={c.id}
                  className={cn('grid cursor-pointer grid-cols-1 gap-3 px-4 py-3.5 transition-colors hover:bg-muted/40', selected.has(c.id) && 'bg-muted/60')}
                  onClick={(e) => open(e, c)}
                >
                  <div className="flex items-start gap-3">
                    <Checkbox className="mt-2.5" checked={selected.has(c.id)} onCheckedChange={(v) => toggle(c.id, !!v)} aria-label={t('Select {name}', { name: c.name })} />
                    <div className="min-w-0 flex-1"><NameCell c={c} /></div>
                    <div className="pt-1.5"><RowSwitch c={c} /></div>
                  </div>
                  <div className="flex items-center gap-3 pl-7">
                    <div className="min-w-0 flex-1"><StatusCell c={c} /></div>
                    <div className="text-right">
                      <div className="text-sm font-medium tabular-nums">{fmtBytes(c.totalDown + c.totalUp)}</div>
                      <div className="font-mono text-xs text-muted-foreground">{ip(c.address)}</div>
                    </div>
                    <RowActions c={c} compact />
                  </div>
                  {c.quotaBytes ? <div className="pl-7"><Meter used={c.quotaUsed} limit={c.quotaBytes} /></div> : null}
                </div>
              ))}
            </div>

            {filtered.length > PAGE_SIZE && (
              <div className="flex items-center gap-3 border-t px-4 py-3">
                <span className="text-sm text-muted-foreground">
                  {t('Showing {from}–{to} of {total}', { from: cur * PAGE_SIZE + 1, to: Math.min(filtered.length, (cur + 1) * PAGE_SIZE), total: filtered.length })}
                </span>
                <span className="flex-1" />
                <Button variant="outline" size="icon-sm" disabled={cur === 0} onClick={() => setPage(cur - 1)} aria-label={t('Previous page')} title={t('Previous page')}><ChevronLeft /></Button>
                <span className="text-sm tabular-nums">{cur + 1} / {pages}</span>
                <Button variant="outline" size="icon-sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} aria-label={t('Next page')} title={t('Next page')}><ChevronRight /></Button>
              </div>
            )}
          </>
        )}
      </Card>

      <BulkBar selected={selected} setSelected={setSelected} gd={gd} />
    </>
  );
}

// ------------------------------------------------------------------ cells

function NameCell({ c }: { c: Client }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <ClientAvatar client={c} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <a href={`#/clients/${c.id}`} className="truncate font-medium hover:underline underline-offset-4" data-name>{c.name}</a>
          <ClientBadges client={c} />
        </div>
        {(c.groupName || c.note) && (
          <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {c.groupName && <GroupChip name={c.groupName} color={c.groupColor} small />}
            {c.note && <span className="truncate" title={c.note}>{c.note}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function AddressCell({ c, multi }: { c: Client; multi: boolean }) {
  return (
    <div className="grid gap-0.5">
      {multi && <span className="w-fit rounded border bg-muted/60 px-1.5 py-px font-mono text-[11px] text-muted-foreground">{c.interfaceName}</span>}
      <code className="font-mono text-[13px]">{ip(c.address)}</code>
      {c.routedIps && <span className="max-w-44 truncate font-mono text-[11.5px] text-muted-foreground" title={c.routedIps}>+ {c.routedIps}</span>}
      {c.address6 && <code className="font-mono text-[11.5px] text-muted-foreground">{ip(c.address6)}</code>}
    </div>
  );
}

function StatusCell({ c }: { c: Client }) {
  const st = clientStatus(c);
  const detail = c.online ? (c.endpoint ? String(c.endpoint).replace(/:\d+$/, '') : '') : st.detail || (c.enabled ? t('Waiting for first handshake') : '');
  return (
    <div className="grid min-w-44 gap-0.5">
      <ClientStatus client={c} />
      {detail && <span className={cn('truncate whitespace-nowrap pl-4 text-xs text-muted-foreground', c.online && 'font-mono')} title={detail}>{detail}</span>}
    </div>
  );
}

function UsageCell({ c }: { c: Client }) {
  return (
    <div className="grid min-w-32 gap-1">
      <span className="text-sm font-medium tabular-nums">{fmtBytes(c.totalDown + c.totalUp)}</span>
      {c.quotaBytes ? (
        <>
          <Meter used={c.quotaUsed} limit={c.quotaBytes} label={false} />
          <span className="text-xs text-muted-foreground tabular-nums">
            {c.quotaPeriod === 'monthly'
              ? t('{used} / {total} monthly', { used: fmtBytes(c.quotaUsed), total: fmtBytes(c.quotaBytes) })
              : `${fmtBytes(c.quotaUsed)} / ${fmtBytes(c.quotaBytes)}`}
          </span>
        </>
      ) : (
        <span className="text-xs text-muted-foreground tabular-nums">↓ {fmtBytes(c.totalDown)} · ↑ {fmtBytes(c.totalUp)}</span>
      )}
    </div>
  );
}

function LiveCell({ c }: { c: Client }) {
  const hist: number[] = (c.history || []).map((h: number[]) => (h[1] || 0) + (h[2] || 0));
  return (
    <div className="flex items-center gap-3">
      <div className="w-20"><Sparkline values={hist} height={28} color={c.online ? 'var(--chart-down)' : 'var(--chart-axis)'} /></div>
      <div className="grid gap-0.5 text-xs tabular-nums text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><span className="h-0.5 w-2.5 rounded-full bg-chart-down" />{fmtRate(c.downRate)}</span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><span className="h-0.5 w-2.5 rounded-full bg-chart-up" />{fmtRate(c.upRate)}</span>
      </div>
    </div>
  );
}

function RowSwitch({ c }: { c: Client }) {
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setOptimistic(null); }, [c.enabled]);
  return (
    <Switch
      checked={optimistic ?? c.enabled}
      disabled={busy}
      data-toggle={c.id}
      aria-label={t('Enable {name}', { name: c.name })}
      title={c.enabled ? t('Enabled') : t('Disabled')}
      onCheckedChange={async (v) => {
        setBusy(true);
        setOptimistic(v);
        try {
          await toggleClient(c, v);
        } catch (err) {
          setOptimistic(null);
          notify.error(err);
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function RowActions({ c, compact }: { c: Client; compact?: boolean }) {
  const device = c.keyMode === 'device';
  return (
    <div className="flex items-center justify-end gap-0.5">
      {!compact && (
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            data-act="qr"
            aria-label={device ? t('Config template for {name}', { name: c.name }) : t('Show QR code for {name}', { name: c.name })}
            title={device ? t('Config template (device keeps its own key)') : t('Connect device (QR code)')}
            onClick={() => openConnect(c)}
          >
            {device ? <FileText /> : <QrCode />}
          </Button>
          <Button variant="ghost" size="icon-sm" asChild>
            <a href={`/api/clients/${c.id}/config`} download aria-label={t('Download config for {name}', { name: c.name })} title={t('Download config')}><Download /></a>
          </Button>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" data-act="more" aria-label={t('More actions for {name}', { name: c.name })} title={t('More actions')}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <ClientMenuItems client={c} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// ------------------------------------------------------------------ group filter

function GroupFilter({ clients, gd, group }: { clients: Client[]; gd?: GroupsData; group: string }) {
  const groups = gd?.groups || [];
  const count = (fn: (c: Client) => boolean) => clients.filter(fn).length;
  const current = groups.find((g) => String(g.id) === group);
  const label = group === 'none' ? t('No group') : current ? current.name : t('All groups');
  const active = group !== 'all';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={cn('max-w-56 font-normal', active && 'border-foreground/30')} aria-label={t('Filter by group')} data-group-filter>
          {current ? <GroupDot color={current.color} /> : <Boxes className="text-muted-foreground" />}
          <span className="truncate">{label}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t('Filter by group')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={group} onValueChange={(v) => setQuery({ group: v === 'all' ? null : v })}>
          <DropdownMenuRadioItem value="all" data-group="all">
            <span className="flex-1">{t('All groups')}</span><span className="text-xs tabular-nums text-muted-foreground">{clients.length}</span>
          </DropdownMenuRadioItem>
          {groups.map((g) => (
            <DropdownMenuRadioItem key={g.id} value={String(g.id)} data-group={g.id}>
              <GroupDot color={g.color} />
              <span className="flex-1 truncate">{g.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{count((c) => c.groupId === g.id)}</span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value="none" data-group="none">
            <span className="flex-1">{t('No group')}</span><span className="text-xs tabular-nums text-muted-foreground">{count((c) => !c.groupId)}</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('#/groups')}><Settings2 />{t('Manage groups')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ------------------------------------------------------------------ bulk actions

function BulkBar({ selected, setSelected, gd }: { selected: Set<number>; setSelected: Dispatch<SetStateAction<Set<number>>>; gd?: GroupsData }) {
  const [busy, setBusy] = useState<string | null>(null);
  const n = selected.size;
  const groups = gd?.groups || [];

  const run = async (action: 'enable' | 'disable' | 'delete' | 'group', extra: Record<string, unknown> = {}) => {
    const ids = [...selected];
    setBusy(action);
    try {
      const res = await post('/api/clients/bulk', { ids, action, ...extra });
      const v = { n: res.done } as Record<string, string | number>;
      if (res.skipped.length) {
        Object.assign(v, { skipped: res.skipped.length, reason: tServer(res.skipped[0].reason) });
        notify.warning({
          enable: t('{n} enabled, {skipped} skipped: {reason}', v),
          disable: t('{n} disabled, {skipped} skipped: {reason}', v),
          delete: t('{n} deleted, {skipped} skipped: {reason}', v),
          group: t('{n} moved, {skipped} skipped: {reason}', v),
        }[action]);
      } else if (res.warning) {
        notify.warning(tServer(res.warning));
      } else {
        const one = res.done === 1;
        notify.success({
          enable: one ? t('{n} client enabled', v) : t('{n} clients enabled', v),
          disable: one ? t('{n} client disabled', v) : t('{n} clients disabled', v),
          delete: one ? t('{n} client deleted', v) : t('{n} clients deleted', v),
          group: one ? t('{n} client moved', v) : t('{n} clients moved', v),
        }[action]);
      }
      setSelected(new Set());
      clientsChanged();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: n === 1 ? t('Delete {n} client?', { n }) : t('Delete {n} clients?', { n }),
      message: t('These devices lose VPN access immediately. Traffic history stays in analytics. This cannot be undone.'),
      confirmLabel: t('Delete {n}', { n }),
      danger: true,
      typeToConfirm: n > 1 ? 'delete' : null,
    });
    if (ok) run('delete');
  };

  if (!n) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center sm:inset-x-6 md:bottom-5" data-bulk>
      <div role="toolbar" aria-label={t('{n} selected', { n })} className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border bg-popover p-1.5 pl-3.5 text-popover-foreground shadow-lg scroll-thin animate-in fade-in-0 slide-in-from-bottom-2">
        <strong className="mr-1.5 whitespace-nowrap text-sm font-semibold tabular-nums">{t('{n} selected', { n })}</strong>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" loading={busy === 'group'} data-bulk-act="group" title={t('Move to group')}>
              <Boxes /><span className="max-sm:sr-only">{t('Move to group')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top" className="w-56">
            <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t('Move to group')}</DropdownMenuLabel>
            {groups.map((g) => (
              <DropdownMenuItem key={g.id} onSelect={() => run('group', { groupId: g.id })}>
                <GroupDot color={g.color} /><span className="truncate">{g.name}</span>
              </DropdownMenuItem>
            ))}
            {groups.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => run('group', { groupId: null })}><X />{t('No group')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="sm" loading={busy === 'enable'} onClick={() => run('enable')} data-bulk-act="enable" title={t('Enable')}>
          <Power /><span className="max-sm:sr-only">{t('Enable')}</span>
        </Button>
        <Button variant="ghost" size="sm" loading={busy === 'disable'} onClick={() => run('disable')} data-bulk-act="disable" title={t('Disable')}>
          <Ban /><span className="max-sm:sr-only">{t('Disable')}</span>
        </Button>
        <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft hover:text-danger" loading={busy === 'delete'} onClick={remove} data-bulk-act="delete" title={t('Delete')}>
          <Trash2 /><span className="max-sm:sr-only">{t('Delete')}</span>
        </Button>
        <span className="mx-0.5 h-5 w-px shrink-0 bg-border" />
        <Button variant="ghost" size="icon-sm" onClick={() => setSelected(new Set())} aria-label={t('Clear selection')} title={t('Clear selection')} data-bulk-act="clear">
          <X />
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ loading

function ListSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label={t('Loading…')}>
      <div className="flex flex-wrap gap-2"><Skeleton className="h-9 w-72" /><Skeleton className="h-8 w-64" /><Skeleton className="h-8 w-32" /></div>
      <Card className="gap-0 overflow-hidden py-0 shadow-card">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-b px-4 py-3.5 last:border-0">
            <Skeleton className="size-4 rounded" />
            <Skeleton className="size-9 rounded-full" />
            <div className="grid flex-1 gap-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-24" /></div>
            <Skeleton className="hidden h-4 w-24 md:block" />
            <Skeleton className="hidden h-4 w-20 md:block" />
            <Skeleton className="h-5 w-9 rounded-full" />
          </div>
        ))}
      </Card>
    </div>
  );
}
