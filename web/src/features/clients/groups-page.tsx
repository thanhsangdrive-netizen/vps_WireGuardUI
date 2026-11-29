// Groups: one card per group (clients, online, usage over 30 days) plus "No group"; starter groups
// when there are none yet.

import { useState } from 'react';
import { Boxes, CheckCircle2, MoreHorizontal, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { t } from '@/i18n';
import { del, post } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { notify } from '@/lib/notify';
import { bytesParts } from '@/lib/format';
import type { Client } from '@/lib/types';
import type { PageProps } from '@/app/routes';
import { navigate } from '@/app/router';
import { confirm } from '@/components/dialogs';
import { EmptyState, ErrorState, Page, PageHeader, StatusDot, groupColor } from '@/components/common';
import { KIND_META } from '@/components/client-bits';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { openClientForm } from './client-form';
import { openGroupForm } from './group-form';
import { ClientsNav, clientsChanged, useGroups, type GroupInfo } from './shared';

const STARTERS = [
  { name: t('People'), kind: 'people', color: 'red', description: t('Phones and laptops of your team') },
  { name: t('Machines'), kind: 'machines', color: 'stone', description: t('Servers, NAS and other always-on devices') },
  { name: t('Sites'), kind: 'sites', color: 'ink', description: t('Routers that connect office or home LANs') },
  { name: t('Guests'), kind: 'guests', color: 'amber', description: t('Temporary access for visitors and contractors') },
];

/** Soft background in a group's colour (icon tiles). */
const tint = (color?: string | null) => ({
  background: `color-mix(in oklab, ${groupColor(color)} 14%, transparent)`,
  color: groupColor(color),
});

export default function GroupsPage(_props: PageProps) {
  const q = useGroups({ refetchInterval: 30_000 });
  const clientsQ = useApiQuery<Client[]>('/api/clients');
  const data = q.data;
  const totalClients = clientsQ.data ? clientsQ.data.length : data ? data.groups.reduce((a, g) => a + g.clients, 0) + data.ungrouped : null;

  const header = (
    <PageHeader
      title={t('Groups')}
      description={t('Sort clients by who or what uses them: people, machines, sites or any team.')}
      actions={<Button onClick={() => openGroupForm(null)} data-a="new-group"><Plus />{t('New group')}</Button>}
    />
  );

  return (
    <Page>
      {header}
      <ClientsNav active="groups" clients={totalClients} groups={data ? data.groups.length : null} />
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : !data ? <GroupsSkeleton />
          : data.groups.length ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.groups.map((g) => <GroupCard key={g.id} g={g} />)}
              <UngroupedCard n={data.ungrouped} />
            </div>
          ) : <Starters />}
    </Page>
  );
}

function GroupCard({ g }: { g: GroupInfo }) {
  const meta = KIND_META[g.kind] || KIND_META.other;
  const [usage, unit] = bytesParts(g.usage30d || 0);
  const remove = async () => {
    const ok = await confirm({
      title: t('Delete group "{name}"?', { name: g.name }),
      message: g.clients
        ? (g.clients === 1
          ? t('Its {n} client keep working and simply become ungrouped.', { n: g.clients })
          : t('Its {n} clients keep working and simply become ungrouped.', { n: g.clients }))
        : t('The group is empty. Nothing else changes.'),
      confirmLabel: t('Delete group'),
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/api/groups/${g.id}`);
      notify.success(t('Group "{name}" deleted', { name: g.name }));
      clientsChanged();
    } catch (err) {
      notify.error(err);
    }
  };

  return (
    <Card className="group/card gap-0 overflow-hidden py-0 shadow-card transition-colors hover:border-foreground/20" data-group-card={g.id}>
      <div className="h-1" style={{ background: groupColor(g.color) }} aria-hidden />
      <CardContent className="flex flex-1 flex-col gap-5 p-5">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg" style={tint(g.color)}><meta.icon className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold tracking-tight">
              <a href={`#/clients?group=${g.id}`} className="outline-none hover:underline underline-offset-4 focus-visible:underline">{g.name}</a>
            </h2>
            <p className="line-clamp-2 text-sm text-muted-foreground">
              {[meta.label !== g.name ? meta.label : '', g.description].filter(Boolean).join(' · ')}
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="-mr-1.5 -mt-1" aria-label={t('Actions for {name}', { name: g.name })} data-menu={g.id}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={() => openGroupForm(g)} data-menu-act="edit"><Pencil />{t('Edit group')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate(`#/clients?group=${g.id}`)}><Users />{t('View clients')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openClientForm(null, { groupId: g.id })}><Plus />{t('Add client')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={remove} data-menu-act="delete"><Trash2 />{t('Delete group')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <dl className="grid grid-cols-3 divide-x rounded-lg border bg-muted/30">
          <Stat value={g.clients} label={g.clients === 1 ? t('client') : t('clients')} />
          <Stat value={<span className="inline-flex items-center gap-2"><StatusDot online={g.online > 0} />{g.online}</span>} label={t('online')} />
          <Stat value={<>{usage}<span className="ml-1 text-xs font-medium text-muted-foreground">{unit}</span></>} label={t('last 30 days')} />
        </dl>

        <div className="mt-auto flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild><a href={`#/clients?group=${g.id}`}><Users />{t('View clients')}</a></Button>
          <Button variant="ghost" size="sm" onClick={() => openClientForm(null, { groupId: g.id })} data-add={g.id}><Plus />{t('Add client')}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Stat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className="grid min-w-0 gap-0.5 px-3 py-2.5">
      <dd className="truncate text-lg font-semibold tabular-nums tracking-tight">{value}</dd>
      <dt className="order-first truncate text-xs text-muted-foreground">{label}</dt>
    </div>
  );
}

function UngroupedCard({ n }: { n: number }) {
  return (
    <Card className="gap-0 border-dashed bg-transparent py-0 shadow-none" data-group-card="none">
      <CardContent className="flex flex-1 flex-col gap-5 p-5 pt-6">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Users className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold tracking-tight"><a href="#/clients?group=none" className="hover:underline underline-offset-4">{t('No group')}</a></h2>
            <p className="text-sm text-muted-foreground">{t('Clients not sorted yet')}</p>
          </div>
        </div>
        <dl className="grid grid-cols-3 rounded-lg border bg-muted/30">
          <Stat value={n} label={n === 1 ? t('client') : t('clients')} />
        </dl>
        <div className="mt-auto">
          {n
            ? <Button variant="outline" size="sm" asChild><a href="#/clients?group=none"><Users />{t('Sort them')}</a></Button>
            : <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><CheckCircle2 className="size-4" />{t('Every client has a group')}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

function Starters() {
  const [busy, setBusy] = useState<string | null>(null);
  const createOne = async (i: number) => {
    setBusy(String(i));
    try {
      await post('/api/groups', STARTERS[i]);
      clientsChanged();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(null);
    }
  };
  const createAll = async () => {
    setBusy('all');
    for (const s of STARTERS) await post('/api/groups', s).catch(() => {});
    notify.success(t('Groups created. Now move clients into them'));
    clientsChanged();
    setBusy(null);
  };
  return (
    <Card className="shadow-card">
      <EmptyState
        icon={Boxes}
        title={t('Organise clients into groups')}
        description={t('Group by who uses the VPN (people), what uses it (machines, sites) or by team. Groups make filtering, bulk actions and usage reports much easier.')}
      />
      <CardContent className="-mt-6 grid gap-6 pb-2">
        <div className="mx-auto grid w-full max-w-3xl grid-cols-2 gap-3 lg:grid-cols-4">
          {STARTERS.map((s, i) => {
            const meta = KIND_META[s.kind];
            return (
              <button
                key={s.kind}
                type="button"
                data-starter={i}
                disabled={!!busy}
                onClick={() => createOne(i)}
                className="group/st flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-card outline-none transition-colors hover:border-foreground/25 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60"
              >
                <span className="grid size-9 place-items-center rounded-lg" style={tint(s.color)}><meta.icon className="size-4.5" /></span>
                <span className="font-medium">{s.name}</span>
                <span className="text-xs leading-snug text-muted-foreground">{s.description}</span>
                <span className="mt-auto inline-flex items-center gap-1 pt-1 text-xs font-medium text-brand-text">
                  <Plus className="size-3" />{busy === String(i) ? t('Creating…') : t('Create group')}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button loading={busy === 'all'} disabled={!!busy && busy !== 'all'} onClick={createAll} data-a="all-starters"><Plus />{t('Create all four')}</Button>
          <Button variant="outline" onClick={() => openGroupForm(null)} data-a="custom-group">{t('Create a custom group')}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function GroupsSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label={t('Loading…')}>
      {[0, 1, 2].map((i) => <Skeleton key={i} className="h-56 rounded-xl" />)}
    </div>
  );
}
