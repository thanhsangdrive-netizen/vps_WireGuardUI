// Client status, badges and group helpers used on many pages (clients, dashboard, networks, analytics).

import type { ReactNode } from 'react';
import { Clock, Gauge, Globe, KeyRound, Shield, EyeOff, User, Server, Router, Users } from 'lucide-react';
import { t } from '@/i18n';
import { timeAgo, timeUntil } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Client } from '@/lib/types';
import { StatusDot } from '@/components/common';

/** Human status for a client. tone: online | offline | disabled | problem */
export function clientStatus(c: Client): { tone: 'online' | 'offline' | 'disabled' | 'problem'; label: string; detail?: string } {
  if (!c.enabled) {
    if (c.disabledReason === 'expired') return { tone: 'problem', label: t('Expired') };
    if (c.disabledReason === 'quota') return { tone: 'problem', label: t('Data limit reached') };
    return { tone: 'disabled', label: t('Disabled') };
  }
  if (c.online) return { tone: 'online', label: t('Online') };
  if (c.lastHandshake) return { tone: 'offline', label: t('Offline'), detail: t('Seen {ago}', { ago: timeAgo(c.lastHandshake) }) };
  return { tone: 'offline', label: t('Never connected') };
}

/** Dot + status label (+ "Seen 5 min ago" when `detail`). */
export function ClientStatus({ client, detail, className }: { client: Client; detail?: boolean; className?: string }) {
  const s = clientStatus(client);
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2 text-sm', s.tone === 'online' ? 'text-foreground' : s.tone === 'problem' ? 'text-danger' : 'text-muted-foreground', className)}>
      <StatusDot online={s.tone === 'online'} tone={s.tone === 'problem' ? 'danger' : undefined} />
      <span className="truncate">{s.label}{detail && s.detail ? <span className="text-muted-foreground"> · {s.detail}</span> : null}</span>
    </span>
  );
}

/** Small pill: tone neutral (default), warning or brand. */
export function Pill({ children, tone = 'neutral', icon: Icon, title, className }: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'brand' | 'danger';
  icon?: React.ComponentType<{ className?: string }>;
  title?: string;
  className?: string;
}) {
  const tones = {
    neutral: 'border-border bg-muted/60 text-foreground/80',
    success: 'border-success-border bg-success-soft text-success',
    warning: 'border-warning-border bg-warning-soft text-warning',
    brand: 'border-brand-soft-strong bg-brand-soft text-brand-text',
    danger: 'border-danger-border bg-danger-soft text-danger',
  };
  return (
    <span title={title} className={cn('inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11.5px] font-medium', tones[tone], className)}>
      {Icon && <Icon className="size-3 shrink-0" />}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Badges: expiring soon, near data limit, site-to-site, exit, own key, restricted, not monitored. */
export function ClientBadges({ client: c, info = true, className }: { client: Client; info?: boolean; className?: string }) {
  const out: ReactNode[] = [];
  if (c.enabled && c.expiresAt && c.expiresAt - Date.now() < 3 * 86400000) {
    out.push(<Pill key="exp" tone="warning" icon={Clock}>{t('Expires {when}', { when: timeUntil(c.expiresAt) })}</Pill>);
  }
  if (c.enabled && c.quotaBytes && c.quotaUsed / c.quotaBytes >= 0.9) {
    out.push(<Pill key="quota" tone="warning" icon={Gauge}>{t('{pct}% of limit', { pct: Math.round((c.quotaUsed / c.quotaBytes) * 100) })}</Pill>);
  }
  if (info && c.routedIps) out.push(<Pill key="site" tone="brand" icon={Router} title={t('Routes {ips}', { ips: c.routedIps })}>{t('Site')}</Pill>);
  if (info && c.exit) out.push(<Pill key="exit" tone="brand" icon={Globe} title={t('Internet exit: {n} devices go out through it', { n: c.exit.users })}>{t('Exit')}</Pill>);
  if (info && c.exitVia) out.push(<Pill key="via" icon={Globe} title={t('Goes out to the internet through {name}', { name: c.exitVia.name })}>{t('Via {name}', { name: c.exitVia.name })}</Pill>);
  if (info && c.keyMode === 'device') out.push(<Pill key="key" icon={KeyRound} title={t('The private key stays on the device')}>{t('Own key')}</Pill>);
  if (info && c.firewall) out.push(<Pill key="fw" icon={Shield} title={t('Only allowed: {rules}', { rules: c.firewall })}>{t('Restricted')}</Pill>);
  if (info && c.monitor === false) out.push(<Pill key="mon" icon={EyeOff} title={t('Left out of monitoring: its sites and traffic are not logged')}>{t('Not monitored')}</Pill>);
  if (!out.length) return null;
  return <span className={cn('flex flex-wrap items-center gap-1.5', className)}>{out}</span>;
}

/** Group kinds: label, icon, hint. */
export const KIND_META: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; hint: string }> = {
  people: { label: t('People'), icon: User, hint: t('Phones and laptops used by a person') },
  machines: { label: t('Machines'), icon: Server, hint: t('Servers, NAS, IoT: always-on devices') },
  sites: { label: t('Sites'), icon: Router, hint: t('Routers that connect a whole LAN') },
  guests: { label: t('Guests'), icon: Clock, hint: t('Temporary or external access') },
  other: { label: t('Other'), icon: Users, hint: t('Anything else') },
};
