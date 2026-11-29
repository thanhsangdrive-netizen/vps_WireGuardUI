// Blocking tab: rules that block (or allow, as an exception) websites, addresses and ports for
// everyone, a group or one client.

import { Ban, Check, Globe, Network, Plus, Settings, Trash2, User, Users, X } from 'lucide-react';
import { t } from '@/i18n';
import { del } from '@/lib/api';
import { invalidate } from '@/lib/query';
import { notify } from '@/lib/notify';
import { fmtDateTime, fmtNum } from '@/lib/format';
import type { Client, Group } from '@/lib/types';
import { confirm } from '@/components/dialogs';
import { EmptyState, GroupChip, Notice } from '@/components/common';
import { Pill } from '@/components/client-bits';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ListError, ListHeader, ListSkeleton, type Filters } from './shared';
import type { TabProps } from './monitor-page';

/** The rules that matter for the client or group chosen at the top (all rules when none is), matching the search. */
export function visibleRules(all: any[], f: Filters, clients: Client[]) {
  let list = all;
  if (f.who.startsWith('c:')) {
    const c = clients.find((x) => x.id === Number(f.who.slice(2)));
    list = list.filter((r) => r.scope === 'all' || (r.scope === 'group' && c && r.targetId === c.groupId) || (r.scope === 'client' && c && r.targetId === c.id));
  } else if (f.who.startsWith('g:')) {
    const g = Number(f.who.slice(2));
    list = list.filter((r) => r.scope === 'all' || (r.scope === 'group' && r.targetId === g) || (r.scope === 'client' && r.targetGroupId === g));
  }
  const q = f.q.toLowerCase();
  if (q) list = list.filter((r) => [r.value, r.note, r.targetName].some((v) => String(v || '').toLowerCase().includes(q)));
  return list;
}

function Scope({ r, groups }: { r: any; groups: Group[] }) {
  if (r.scope === 'group') {
    const g = groups.find((x) => x.id === r.targetId);
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-sm">
        <span className="text-muted-foreground">{t('Group')}</span>
        <GroupChip name={r.targetName} color={g?.color} small />
      </span>
    );
  }
  if (r.scope === 'client') {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-sm">
        <User className="size-3.5 shrink-0 text-muted-foreground" />
        <a href={`#/clients/${r.targetId}`} className="truncate hover:underline underline-offset-4">{r.targetName}</a>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <Users className="size-3.5 shrink-0 text-muted-foreground" />{t('Everyone')}
    </span>
  );
}

function ActionPill({ action }: { action: string }) {
  return action === 'allow'
    ? <Pill icon={Check} tone="success">{t('Allow')}</Pill>
    : <Pill tone="danger" icon={Ban}>{t('Block')}</Pill>;
}

async function removeRule(r: any) {
  const ok = await confirm({
    title: t('Remove this rule?'),
    message: r.action === 'allow' ? t('{what} will no longer be an exception.', { what: r.value }) : t('{what} will no longer be blocked by this rule.', { what: r.value }),
    confirmLabel: t('Remove'),
    danger: true,
  });
  if (!ok) return;
  try {
    await del(`/api/blocking/rules/${r.id}`);
    notify.success(t('Rule removed'));
    invalidate('/api/blocking');
    invalidate('/api/monitor');
  } catch (err) {
    notify.error(err);
  }
}

export function BlockingTab({ f, clients, groups, filtered, blocking, openBlock, openSettings, clearFilters }: TabProps & {
  blocking: { data?: any; isPending: boolean; isError: boolean; error: unknown; refetch: () => void };
}) {
  const data = blocking.data;
  const all: any[] = data?.rules || [];
  const list = visibleRules(all, f, clients);
  const addBtn = (size: 'sm' | 'default') => <Button size={size} onClick={() => openBlock('')}><Plus />{t('Add rule')}</Button>;

  const domainRules = all.some((r) => r.kind === 'domain');
  const notices = [];
  if (data?.simulated && all.length) {
    notices.push(<Notice key="demo">{t('Demo: rules are saved but nothing is really blocked.')}</Notice>);
  } else if (domainRules && !data?.active?.dns) {
    notices.push(<Notice key="dns" tone="warning">{t('The DNS server is not running yet, so website rules do not work yet.')}</Notice>);
  }
  if (domainRules && data?.settings && !data.settings.forceDns) {
    notices.push(
      <Notice
        key="force"
        tone="warning"
        actions={<Button size="sm" variant="outline" onClick={() => openSettings({ dnsOptions: true })}><Settings />{t('Settings')}</Button>}
      >
        {t('Devices set to another DNS server (like 8.8.8.8) can still reach blocked websites. Turn on "Send every DNS query through this server".')}
      </Notice>,
    );
  }
  const top = (
    <div className="grid gap-3 border-b px-4 py-4 sm:px-5">
      {notices}
      <p className="text-[13px] text-muted-foreground text-pretty">
        {t('Blocking a website also blocks every name under it: facebook.com covers www.facebook.com and m.facebook.com. A rule for one client beats its group, a group beats everyone, and Allow makes an exception.')}
      </p>
    </div>
  );

  let body;
  if (blocking.isPending) body = <ListSkeleton rows={4} />;
  else if (blocking.isError) body = <ListError error={blocking.error} onRetry={() => blocking.refetch()} />;
  else if (!all.length) {
    body = (
      <>
        {top}
        <EmptyState
          icon={Ban}
          title={t('No blocking rules yet')}
          description={t('Block a website, an IP address or a port for every client, a group or one client. You can also block straight from the Websites and Traffic tabs.')}
          actions={addBtn('default')}
        />
      </>
    );
  } else if (!list.length) {
    body = (
      <>
        {top}
        <EmptyState
          icon={Ban}
          title={t('Nothing matches these filters')}
          description={t('Try another client, group or search.')}
          actions={filtered ? <Button variant="outline" onClick={clearFilters}><X />{t('Clear filters')}</Button> : undefined}
        />
      </>
    );
  } else {
    body = (
      <>
        {top}
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4 sm:pl-5">{t('Website, IP or port')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('Applies to')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('Action')}</TableHead>
              <TableHead className="hidden text-right lg:table-cell">{t('Blocked lookups')}</TableHead>
              <TableHead className="hidden lg:table-cell">{t('Added')}</TableHead>
              <TableHead className="w-12 pr-3"><span className="sr-only">{t('Actions')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((r) => {
              const Icon = r.kind === 'domain' ? Globe : Network;
              const label = t('Remove rule {what}', { what: r.value });
              return (
                <TableRow key={r.id}>
                  <TableCell className="max-w-0 pl-4 sm:pl-5 md:max-w-none">
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-[13px] font-medium">{r.value}</span>
                    </div>
                    {r.note && <div className="mt-0.5 truncate pl-6 text-xs text-muted-foreground">{r.note}</div>}
                    {/* Phones: action and scope under the value */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6 md:hidden">
                      <ActionPill action={r.action} />
                      <Scope r={r} groups={groups} />
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell"><Scope r={r} groups={groups} /></TableCell>
                  <TableCell className="hidden md:table-cell"><ActionPill action={r.action} /></TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">
                    {r.kind !== 'domain' ? <span className="text-xs text-muted-foreground">{t('Firewall')}</span>
                      : r.action === 'allow' ? null : (
                        <>
                          {fmtNum(r.hits)}
                          {r.lastHit && <div className="text-xs text-muted-foreground">{fmtDateTime(r.lastHit)}</div>}
                        </>
                      )}
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap lg:table-cell">
                    {fmtDateTime(r.createdAt)}
                    {r.createdBy && <div className="text-xs text-muted-foreground">{r.createdBy}</div>}
                  </TableCell>
                  <TableCell className="pr-3 text-right">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground hover:bg-danger-soft hover:text-danger" onClick={() => removeRule(r)}>
                          <Trash2 />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{label}</TooltipContent>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-card">
      <ListHeader title={t('Blocking rules')} count={blocking.isPending ? undefined : list.length}>
        {addBtn('sm')}
      </ListHeader>
      {body}
    </Card>
  );
}
