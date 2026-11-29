// Helpers shared by the clients area: data hooks, the Clients / Groups tabs, the client avatar and
// the per-client action menu (list rows, client page).

import type { ReactNode } from 'react';
import {
  Ban, Boxes, Download, FileText, Gauge, KeyRound, Link2, Pencil, Power, QrCode, Trash2, Users,
} from 'lucide-react';
import { t } from '@/i18n';
import { del, post } from '@/lib/api';
import { invalidate, useApiQuery } from '@/lib/query';
import { notify, notifyResult } from '@/lib/notify';
import type { Client, Group } from '@/lib/types';
import { cn } from '@/lib/utils';
import { confirm } from '@/components/dialogs';
import { InitialsAvatar } from '@/components/common';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { openClientForm } from './client-form';
import { openConnect } from './connect-dialog';

export const GB = 1024 ** 3;

/** One WireGuard interface as /api/interfaces returns it (public settings). */
export interface Iface {
  id: number;
  iface: string;
  network: string;
  network6?: string;
  port: number;
  mtu?: number | null;
  dns?: string;
  keepalive?: number;
  allowedIps?: string;
  [k: string]: any;
}

export interface GroupInfo extends Group {
  kind: string;
  clients: number;
  enabled: number;
  online: number;
  usage30d: number;
}

export interface GroupsData {
  groups: GroupInfo[];
  kinds: string[];
  colors: string[];
  ungrouped: number;
}

export const useInterfaces = () => useApiQuery<Iface[]>('/api/interfaces');
export const useGroups = (opts: { refetchInterval?: number | false } = {}) => useApiQuery<GroupsData>('/api/groups', opts);

/** Something about clients changed: reload every view that shows them. */
export function clientsChanged() {
  for (const p of ['/api/clients', '/api/groups', '/api/interfaces', '/api/status', '/api/events', '/api/sessions', '/api/summary', '/api/live']) invalidate(p);
}

/** Address without the /32 prefix. */
export const ip = (cidr?: string | null) => (cidr ? String(cidr).split('/')[0] : '');

// ------------------------------------------------------------------ tabs between Clients and Groups

export function ClientsNav({ active, clients, groups }: { active: 'clients' | 'groups'; clients?: number | null; groups?: number | null }) {
  const items = [
    { key: 'clients', href: '#/clients', label: t('All clients'), icon: Users, count: clients },
    { key: 'groups', href: '#/groups', label: t('Groups'), icon: Boxes, count: groups },
  ];
  return (
    <nav aria-label={t('Clients sections')} className="-mt-2 flex gap-1 overflow-x-auto border-b scroll-thin">
      {items.map((i) => {
        const on = i.key === active;
        return (
          <a
            key={i.key}
            href={i.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              '-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium outline-none transition-colors focus-visible:text-foreground',
              on ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <i.icon className="size-4" />
            {i.label}
            {i.count !== null && i.count !== undefined && (
              <span className={cn('rounded-full px-1.5 py-px text-xs tabular-nums', on ? 'bg-brand-soft text-brand-text' : 'bg-muted text-muted-foreground')}>{i.count}</span>
            )}
          </a>
        );
      })}
    </nav>
  );
}

// ------------------------------------------------------------------ avatar

export function ClientAvatar({ client: c, className }: { client: Client; className?: string }) {
  const problem = !c.enabled && !!c.disabledReason && c.disabledReason !== 'manual';
  return <InitialsAvatar name={c.name} online={c.online} problem={problem} className={className} />;
}

// ------------------------------------------------------------------ actions

export async function toggleClient(c: Client, enabled: boolean) {
  const res = await post(`/api/clients/${c.id}/${enabled ? 'enable' : 'disable'}`);
  notifyResult(res, enabled ? t('"{name}" enabled', { name: c.name }) : t('"{name}" disabled', { name: c.name }));
  clientsChanged();
  return res.client as Client;
}

export async function rotateKeys(c: Client, onChange?: (c: Client | null) => void) {
  const device = c.keyMode === 'device';
  const ok = await confirm({
    title: device ? t('Generate keys for {name} on the server?', { name: c.name }) : t('Rotate keys for {name}?', { name: c.name }),
    message: device
      ? t('The server creates a new key pair and you get a QR code and full config. The key the device uses now stops working.')
      : t('New keys are generated and the current config stops working immediately. The device has to scan the new QR code.'),
    confirmLabel: device ? t('Generate keys') : t('Rotate keys'),
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await post(`/api/clients/${c.id}/rotate-keys`);
    notifyResult(res, device ? t('New keys generated. Set up the device with the new config') : t('Keys rotated. Reconnect the device with the new config'));
    clientsChanged();
    onChange?.(res.client || null);
  } catch (err) {
    notify.error(err);
  }
}

export async function deleteClient(c: Client, onDeleted?: () => void) {
  const ok = await confirm({
    title: t('Delete {name}?', { name: c.name }),
    message: t('The device loses VPN access immediately and its address {address} is freed. Traffic history stays in analytics. This cannot be undone.', { address: ip(c.address) }),
    confirmLabel: t('Delete client'),
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await del(`/api/clients/${c.id}`);
    notifyResult(res, t('"{name}" deleted', { name: c.name }));
    onDeleted?.();
    clientsChanged();
  } catch (err) {
    notify.error(err);
  }
}

/**
 * Items of a client's "more" menu, to put inside a <DropdownMenuContent>.
 * onChange(client | null) runs after a successful action, onDeleted after a delete.
 */
export function ClientMenuItems({ client: c, onChange, onDeleted, includeEdit = true, includeConnect = true }: {
  client: Client;
  onChange?: (c: Client | null) => void;
  onDeleted?: () => void;
  includeEdit?: boolean;
  includeConnect?: boolean;
}) {
  const device = c.keyMode === 'device';
  const run = async (fn: () => Promise<any>, okMsg: string) => {
    try {
      const res = await fn();
      notifyResult(res, okMsg);
      clientsChanged();
      onChange?.(res.client || null);
    } catch (err) {
      notify.error(err);
    }
  };
  const items: ReactNode[] = [];
  if (includeConnect) {
    if (device) {
      items.push(<DropdownMenuItem key="tpl" data-menu="template" onSelect={() => openConnect(c)}><FileText />{t('Config template')}</DropdownMenuItem>);
    } else {
      items.push(<DropdownMenuItem key="connect" data-menu="connect" onSelect={() => openConnect(c)}><QrCode />{t('Connect device')}</DropdownMenuItem>);
      items.push(<DropdownMenuItem key="share" data-menu="share" onSelect={() => openConnect(c, { focusShare: true })}><Link2 />{t('Share link')}</DropdownMenuItem>);
    }
  }
  items.push(
    <DropdownMenuItem key="dl" asChild>
      <a href={`/api/clients/${c.id}/config`} download><Download />{device ? t('Download template') : t('Download config')}</a>
    </DropdownMenuItem>,
  );
  if (includeEdit) {
    items.push(<DropdownMenuItem key="edit" data-menu="edit" onSelect={() => openClientForm(c, { onSaved: (x) => onChange?.(x) })}><Pencil />{t('Edit')}</DropdownMenuItem>);
  }
  items.push(c.enabled
    ? <DropdownMenuItem key="toggle" data-menu="disable" onSelect={() => run(() => post(`/api/clients/${c.id}/disable`), t('"{name}" disabled', { name: c.name }))}><Ban />{t('Disable')}</DropdownMenuItem>
    : <DropdownMenuItem key="toggle" data-menu="enable" onSelect={() => run(() => post(`/api/clients/${c.id}/enable`), t('"{name}" enabled', { name: c.name }))}><Power />{t('Enable')}</DropdownMenuItem>);
  if (c.quotaBytes) {
    items.push(<DropdownMenuItem key="reset" data-menu="reset-usage" onSelect={() => run(() => post(`/api/clients/${c.id}/reset-usage`), t('Data usage reset'))}><Gauge />{t('Reset data usage')}</DropdownMenuItem>);
  }
  items.push(<DropdownMenuSeparator key="sep" />);
  items.push(<DropdownMenuItem key="keys" data-menu="rotate" onSelect={() => rotateKeys(c, onChange)}><KeyRound />{device ? t('Generate keys on server') : t('Rotate keys')}</DropdownMenuItem>);
  items.push(<DropdownMenuItem key="del" data-menu="delete" variant="destructive" onSelect={() => deleteClient(c, onDeleted)}><Trash2 />{t('Delete')}</DropdownMenuItem>);
  return <>{items}</>;
}
