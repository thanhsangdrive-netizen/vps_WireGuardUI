// Audit-log entries and connection sessions, shared by the dashboard, client and monitoring pages.

import {
  Boxes, Plus, Trash2, Power, Ban, Pencil, KeyRound, Gauge, Link2, Globe, User, Lock, ShieldCheck, Settings, Server,
  RefreshCw, Database, Eye, Download, Check, Info, Activity, Plug, type LucideIcon,
} from 'lucide-react';
import { t, tServer } from '@/i18n';
import { fmtBytes, fmtDateTime, fmtDuration, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { EmptyState, OnlineStatus } from '@/components/common';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export type EventTone = 'brand' | 'danger' | 'warning' | 'good' | '';

const EVENT_STYLE: Record<string, [LucideIcon, EventTone]> = {
  group: [Boxes, 'brand'],
  'client.create': [Plus, 'brand'],
  'client.delete': [Trash2, 'danger'],
  'client.enable': [Power, 'good'],
  'client.disable': [Ban, 'warning'],
  'client.update': [Pencil, ''],
  'client.keys': [KeyRound, 'warning'],
  'client.quota': [Gauge, ''],
  'client.share': [Link2, 'brand'],
  'client.exit': [Globe, 'warning'],
  'auth.login': [User, ''],
  'auth.fail': [Lock, 'danger'],
  'auth.password': [Lock, ''],
  'auth.2fa': [ShieldCheck, 'brand'],
  'auth.sso': [KeyRound, 'brand'],
  auth: [User, ''],
  settings: [Settings, 'brand'],
  server: [Server, ''],
  'server.update': [RefreshCw, 'brand'],
  'backup.export': [Database, ''],
  'backup.restore': [Database, 'warning'],
  'monitor.settings': [Eye, 'brand'],
  'monitor.export': [Download, ''],
  'block.add': [Ban, 'warning'],
  'block.allow': [Check, 'good'],
  'block.remove': [Trash2, ''],
  block: [Ban, ''],
};

/** [icon, tone] for an audit log entry type. */
export const eventStyle = (type: string): [LucideIcon, EventTone] =>
  EVENT_STYLE[type] || EVENT_STYLE[String(type).split('.')[0]] || [Info, ''];

const TONE_CLASS: Record<EventTone, string> = {
  brand: 'bg-brand-soft text-brand-text',
  danger: 'bg-danger-soft text-danger',
  warning: 'bg-warning-soft text-warning',
  // No green: "good" events use the neutral foreground
  good: 'bg-foreground/[0.06] text-foreground',
  '': 'bg-muted text-muted-foreground',
};

/** Round icon in the tone of an event. */
export function EventIcon({ type, tone, className }: { type: string; tone?: EventTone; className?: string }) {
  const [Icon, base] = eventStyle(type);
  return (
    <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', TONE_CLASS[tone ?? base], className)}>
      <Icon className="size-4" />
    </span>
  );
}

export interface AuditEvent {
  id?: number;
  ts: number;
  type: string;
  message: string;
  actor?: string;
  clientId?: number | null;
  [k: string]: any;
}

export function EventItem({ e, link = true }: { e: AuditEvent; link?: boolean }) {
  const systemDisable = e.type === 'client.disable' && e.actor === 'system';
  const text = tServer(e.message);
  return (
    <div className="flex items-start gap-3 py-2.5">
      <EventIcon type={e.type} tone={systemDisable ? 'danger' : undefined} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm" title={text}>
          {link && e.clientId && !e.type.endsWith('delete')
            ? <a href={`#/clients/${e.clientId}`} className="hover:underline underline-offset-4">{text}</a>
            : text}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {timeAgo(e.ts)}{e.actor ? ` · ${e.actor === 'system' ? t('automatic') : e.actor}` : ''}
        </div>
      </div>
    </div>
  );
}

export function EventList({ events, empty = t('No activity yet'), className }: { events: AuditEvent[]; empty?: string; className?: string }) {
  if (!events.length) return <EmptyState compact icon={Activity} description={empty} />;
  return <div className={cn('divide-y', className)}>{events.map((e, i) => <EventItem key={e.id ?? i} e={e} />)}</div>;
}

export interface ConnSession {
  id?: number;
  clientId?: number;
  clientName?: string | null;
  startedAt: number;
  endedAt?: number | null;
  lastSeen?: number;
  endpoint?: string | null;
  down: number;
  up: number;
  [k: string]: any;
}

/** Connection sessions: client, start, duration (or "Connected"), from, download, upload. */
export function SessionTable({ sessions, showClient = true, empty = t('No connections recorded yet') }: { sessions: ConnSession[]; showClient?: boolean; empty?: string }) {
  if (!sessions.length) return <EmptyState compact icon={Plug} description={empty} />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {showClient && <TableHead>{t('Client')}</TableHead>}
          <TableHead>{t('Connected')}</TableHead>
          <TableHead>{t('Duration')}</TableHead>
          <TableHead className="hidden md:table-cell">{t('From')}</TableHead>
          <TableHead className="text-right">{t('Download')}</TableHead>
          <TableHead className="text-right">{t('Upload')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sessions.map((s, i) => {
          const end = s.endedAt || s.lastSeen || s.startedAt;
          const live = !s.endedAt;
          return (
            <TableRow key={s.id ?? i}>
              {showClient && (
                <TableCell className="font-medium">
                  {s.clientName ? <a href={`#/clients/${s.clientId}`} className="hover:underline underline-offset-4">{s.clientName}</a> : <span className="text-muted-foreground">{t('Deleted client')}</span>}
                </TableCell>
              )}
              <TableCell className="whitespace-nowrap">{fmtDateTime(s.startedAt)}</TableCell>
              <TableCell className="whitespace-nowrap">{live ? <OnlineStatus online label={t('Connected')} /> : fmtDuration(end - s.startedAt)}</TableCell>
              <TableCell className="hidden md:table-cell"><code className="font-mono text-xs text-muted-foreground">{s.endpoint ? s.endpoint.replace(/:\d+$/, '') : t('Unknown')}</code></TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">{fmtBytes(s.down)}</TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">{fmtBytes(s.up)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
