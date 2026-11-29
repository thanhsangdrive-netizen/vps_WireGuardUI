// Settings: a left section nav (a menu on phones and tablets) and the cards of one section.
// The section is in the URL: #/settings?section=account (updates&check=1 starts an update check).
// Networks (WireGuard interfaces) have their own page: #/networks.

import type { ReactNode } from 'react';
import { Database, Gauge, Info, KeyRound, Lock, RefreshCw, type LucideIcon } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import type { PageProps } from '@/app/routes';
import { useApp } from '@/app/context';
import { href, setQuery } from '@/app/router';
import { Page, PageHeader } from '@/components/common';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AccountSection } from './account-section';
import { SsoSection } from './sso-section';
import { BackupSection } from './backup-section';
import { MetricsSection } from './metrics-section';
import { UpdatesSection, useUpdates } from './updates-section';
import { AboutSection } from './about-section';

interface Section { key: string; label: string; icon: LucideIcon; desc: string }

const SECTIONS: Section[] = [
  { key: 'account', label: t('Account & security'), icon: Lock, desc: t('Your admin password and sessions.') },
  { key: 'sso', label: t('Single sign-on'), icon: KeyRound, desc: t('Sign in with Google, GitHub or your company account.') },
  { key: 'backup', label: t('Backup & restore'), icon: Database, desc: t('Download everything as one file, or restore from one.') },
  { key: 'metrics', label: t('Metrics'), icon: Gauge, desc: t('Prometheus and JSON endpoints for monitoring.') },
  { key: 'updates', label: t('Updates'), icon: RefreshCw, desc: t('Keep WireGuard up to date: versions, new releases and restarts.') },
  { key: 'about', label: t('About'), icon: Info, desc: t('Version and system information.') },
];

// A history entry per section (the back button works), and the unsaved-changes guard applies
const go = (key: string) => setQuery({ section: key, check: null }, { replace: false });

export default function SettingsPage({ query }: PageProps) {
  const app = useApp();
  const section = SECTIONS.find((x) => x.key === query.section) || SECTIONS[0];
  const upd = useUpdates(section.key === 'updates');

  // On the Updates section its own (fresher) data wins over the 15-second status poll
  const u = upd.data
    ? { available: !!upd.data.lastCheck?.available, rebootRequired: !!upd.data.versions?.reboot?.required }
    : (app.status?.updates || {});
  const updatesFlag = u.available ? t('Update available') : u.rebootRequired ? t('Restart required') : '';

  let body: ReactNode;
  if (section.key === 'sso') body = <SsoSection />;
  else if (section.key === 'backup') body = <BackupSection />;
  else if (section.key === 'metrics') body = <MetricsSection />;
  else if (section.key === 'updates') body = <UpdatesSection autoCheck={query.check === '1'} />;
  else if (section.key === 'about') body = <AboutSection />;
  else body = <AccountSection />;

  return (
    <Page>
      <PageHeader title={t('Settings')} description={section.desc} />
      <div className="grid gap-6 xl:grid-cols-[13.5rem_minmax(0,1fr)] xl:gap-10">
        <SectionNav current={section.key} updatesFlag={updatesFlag} />
        <div key={section.key} className="flex min-w-0 max-w-4xl flex-col gap-6">{body}</div>
      </div>
    </Page>
  );
}

function FlagDot({ label }: { label: string }) {
  return (
    <span className="ml-auto inline-flex size-2 shrink-0 rounded-full bg-warning" title={label}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function SectionNav({ current, updatesFlag }: { current: string; updatesFlag: string }) {
  return (
    <>
      {/* Phones and tablets: a menu */}
      <div className="xl:hidden">
        <Select value={current} onValueChange={go}>
          <SelectTrigger className="h-10 w-full bg-background sm:w-80" aria-label={t('Settings sections')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="w-[var(--radix-select-trigger-width)]">
            {SECTIONS.map((x) => (
              <SelectItem key={x.key} value={x.key}>
                <x.icon />
                {x.label}
                {x.key === 'updates' && updatesFlag && <span className="text-xs text-warning">· {updatesFlag}</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Desktop: a vertical list that stays in view */}
      <nav aria-label={t('Settings sections')} className="max-xl:hidden">
        <ul className="sticky top-20 grid gap-0.5">
          {SECTIONS.map((x) => {
            const active = x.key === current;
            return (
              <li key={x.key}>
                <a
                  href={href('/settings', { section: x.key })}
                  onClick={(e) => { e.preventDefault(); if (!active) go(x.key); }}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    active ? 'bg-background text-foreground shadow-card ring-1 ring-border' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {active && <span className="absolute inset-y-2 -left-px w-0.5 rounded-full bg-primary" aria-hidden />}
                  <x.icon className={cn('size-4 shrink-0', active && 'text-brand-text')} />
                  <span className="truncate">{x.label}</span>
                  {x.key === 'updates' && updatesFlag && <FlagDot label={updatesFlag} />}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
