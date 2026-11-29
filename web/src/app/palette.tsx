// Command palette (Ctrl/⌘ K): pages, actions and clients.

import { useMemo, useState } from 'react';
import {
  Plus, Boxes, Waypoints, Server, Upload, Download, Lock, RefreshCw, Globe, Zap, Keyboard, LogOut, Laptop, Router,
} from 'lucide-react';
import { t, lang, LANGS, setLang } from '@/i18n';
import { setTheme } from '@/lib/theme';
import { canInstall } from '@/lib/pwa';
import { useApiQuery } from '@/lib/query';
import type { Client } from '@/lib/types';
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut,
} from '@/components/ui/command';
import { StatusDot } from '@/components/common';
import { openOnboarding } from '@/features/onboarding/onboarding';
import { navigate } from './router';
import { useApp } from './context';
import { NAV_FLAT } from './nav';
import { THEMES } from './sidebar';
import { installApp } from './install';

interface Item {
  id: string;
  label: string;
  sub?: string;
  icon: React.ComponentType<{ className?: string }>;
  hint?: string;
  keywords?: string[];
  online?: boolean;
  run: () => void;
}

export function CommandPalette({ open, onOpenChange, initial = '' }: { open: boolean; onOpenChange: (o: boolean) => void; initial?: string }) {
  const app = useApp();
  const [query, setQuery] = useState(initial);
  const { data: clients } = useApiQuery<Client[]>(open ? '/api/clients' : null);

  const go = (h: string) => () => navigate(h);
  const pages: Item[] = NAV_FLAT.map((n) => ({ id: `p-${n.key}`, label: n.label, icon: n.icon, hint: n.keys, run: go(n.href) }));
  const actions: Item[] = [
    { id: 'new-client', label: t('New client'), icon: Plus, hint: 'n', run: () => app.newClient() },
    { id: 'groups', label: t('Groups'), icon: Boxes, run: go('#/groups') },
    { id: 'map', label: t('Network map'), icon: Waypoints, run: go('#/networks/map') },
    { id: 'add-net', label: t('Add network (interface)'), icon: Server, run: go('#/networks?add=1') },
    { id: 'import', label: t('Import WireGuard config'), icon: Upload, run: go('#/networks?import=1') },
    { id: 'backup', label: t('Download backup'), icon: Download, run: () => { location.href = '/api/backup'; } },
    { id: 'password', label: t('Change password'), icon: Lock, run: go('#/settings?section=account') },
    { id: 'updates', label: t('Check for WireGuard updates'), icon: RefreshCw, run: go('#/settings?section=updates&check=1') },
    ...THEMES.map((x) => ({ id: `theme-${x.key}`, label: t('Theme: {name}', { name: x.label }), icon: x.icon, run: () => setTheme(x.key) })),
    ...LANGS.filter((l) => l.key !== lang).map((l) => ({ id: `lang-${l.key}`, label: t('Language: {name}', { name: l.label }), icon: Globe, run: () => setLang(l.key) })),
    { id: 'guide', label: t('Setup guide'), icon: Zap, run: () => openOnboarding() },
    ...(canInstall() ? [{ id: 'install', label: t('Install app'), icon: Download, run: () => { installApp(); } }] : []),
    { id: 'shortcuts', label: t('Keyboard shortcuts'), icon: Keyboard, hint: '?', run: () => app.showShortcuts() },
    { id: 'signout', label: t('Sign out'), icon: LogOut, run: () => { app.signOut(); } },
  ];
  const clientItems: Item[] = useMemo(() => (clients || []).map((c) => ({
    id: `c-${c.id}`,
    label: c.name,
    sub: `${c.address.split('/')[0]}${c.interfaceName ? ` · ${c.interfaceName}` : ''}${c.online ? ` · ${t('online')}` : ''}`,
    icon: c.routedIps ? Router : Laptop,
    keywords: [c.note || '', c.address, c.routedIps || '', c.publicKey].filter(Boolean),
    online: c.online,
    run: go(`#/clients/${c.id}`),
  })), [clients]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (it: Item) => { onOpenChange(false); setTimeout(it.run, 0); };
  const shownClients = query ? clientItems : clientItems.slice(0, 6);

  const row = (it: Item) => (
    <CommandItem key={it.id} value={`${it.label} ${it.id}`} keywords={it.keywords} onSelect={() => run(it)} className="gap-3 py-2.5">
      <span className="relative grid size-8 shrink-0 place-items-center rounded-md border bg-background text-muted-foreground">
        <it.icon className="size-4" />
        {it.online && <StatusDot online pulse={false} className="absolute -right-0.5 -bottom-0.5 size-2 ring-2 ring-popover rounded-full" />}
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium">{it.label}</span>
        {it.sub && <span className="truncate text-xs text-muted-foreground">{it.sub}</span>}
      </span>
      {it.hint && <CommandShortcut>{it.hint}</CommandShortcut>}
    </CommandItem>
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={(o) => { onOpenChange(o); if (!o) setQuery(''); }}
      title={t('Command palette')}
      description={t('Search clients, pages and actions…')}
      className="top-[14vh] translate-y-0 sm:max-w-xl"
      showCloseButton={false}
    >
      <CommandInput placeholder={t('Search clients, pages and actions…')} value={query} onValueChange={setQuery} />
      <CommandList className="max-h-[min(60vh,460px)] scroll-thin">
        <CommandEmpty>{t('No results for “{query}”', { query })}</CommandEmpty>
        {shownClients.length > 0 && (
          <CommandGroup heading={t('Clients')}>{shownClients.map(row)}</CommandGroup>
        )}
        <CommandGroup heading={t('Pages')}>{pages.map(row)}</CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t('Actions')}>{actions.map(row)}</CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
