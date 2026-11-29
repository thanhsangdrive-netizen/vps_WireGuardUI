// Left sidebar: brand, search, navigation, server status and the account menu.

import {
  ChevronsUpDown, Search, Lock, Zap, Download, Keyboard, Command as CommandIcon, Sun, Moon, Monitor, Globe, LogOut, Check,
} from 'lucide-react';
import { t, lang, LANGS, setLang } from '@/i18n';
import { useTheme, setTheme } from '@/lib/theme';
import { canInstall } from '@/lib/pwa';
import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
  SidebarRail, useSidebar,
} from '@/components/ui/sidebar';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut,
  DropdownMenuTrigger, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuGroup,
} from '@/components/ui/dropdown-menu';
import { Kbd, StatusDot } from '@/components/common';
import { openOnboarding } from '@/features/onboarding/onboarding';
import { useApp } from './context';
import { NAV_GROUPS, MOD } from './nav';
import { installApp } from './install';

export const THEMES = [
  { key: 'system', label: t('System'), icon: Monitor },
  { key: 'light', label: t('Light'), icon: Sun },
  { key: 'dark', label: t('Dark'), icon: Moon },
] as const;

export function Brand({ className }: { className?: string }) {
  return (
    <a href="#/dashboard" className={cn('flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring', className)} aria-label={t('WireGuard UI home')}>
      <img src="/logo.svg" alt="" width={32} height={32} className="size-8 shrink-0 rounded-[9px] shadow-sm" />
      <span className="grid min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-[15px] font-semibold tracking-tight text-foreground">WireGuard UI</span>
        <span className="truncate text-xs text-muted-foreground">{t('VPN server manager')}</span>
      </span>
    </a>
  );
}

export function AppSidebar({ active }: { active?: string }) {
  const app = useApp();
  const { isMobile, setOpenMobile } = useSidebar();
  const s = app.status;
  const online = s?.clients.online || 0;
  const updates = s?.updates || {};
  const closeMobile = () => { if (isMobile) setOpenMobile(false); };

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader className="gap-3 px-2 pt-3">
        <Brand className="px-1" />
        <button
          type="button"
          onClick={() => { closeMobile(); app.openPalette(); }}
          className="flex h-9 items-center gap-2 rounded-lg border bg-background px-2.5 text-sm text-muted-foreground shadow-card transition-colors hover:text-foreground group-data-[collapsible=icon]:hidden"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">{t('Search…')}</span>
          <Kbd>{MOD} K</Kbd>
        </button>
      </SidebarHeader>

      <SidebarContent>
        {NAV_GROUPS.map((g) => (
          <SidebarGroup key={g.label}>
            <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {g.items.map((item) => {
                  const isActive = active === item.key;
                  const childActive = item.children?.some((c) => c.key === active);
                  return (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton asChild isActive={isActive || childActive} tooltip={item.label} className="data-[active=true]:bg-background data-[active=true]:shadow-card data-[active=true]:ring-1 data-[active=true]:ring-sidebar-border">
                        <a href={item.href} onClick={closeMobile} aria-current={isActive ? 'page' : undefined}>
                          <item.icon className={cn((isActive || childActive) && 'text-brand-text')} />
                          <span>{item.label}</span>
                        </a>
                      </SidebarMenuButton>
                      {item.key === 'clients' && online > 0 && (
                        <SidebarMenuBadge className="gap-1.5 text-muted-foreground" title={t('{n} online', { n: online })}>
                          <StatusDot online pulse={false} className="size-1.5" />
                          {online}
                        </SidebarMenuBadge>
                      )}
                      {item.key === 'settings' && (updates.available || updates.rebootRequired) && (
                        <SidebarMenuBadge title={updates.available ? t('A WireGuard update is available') : t('The server needs a restart to finish updates')}>
                          <span className="size-2 rounded-full bg-warning" />
                          <span className="sr-only">{updates.available ? t('WireGuard update available') : t('Restart required')}</span>
                        </SidebarMenuBadge>
                      )}
                      {item.children && (isActive || childActive) && (
                        <SidebarMenuSub>
                          {item.children.map((c) => (
                            <SidebarMenuSubItem key={c.key}>
                              <SidebarMenuSubButton asChild isActive={active === c.key}>
                                <a href={c.href} onClick={closeMobile}>{c.label}</a>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="gap-1 pb-3">
        <ServerPill />
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function ServerPill() {
  const { status: s } = useApp();
  if (!s) return null;
  const ifs = s.interfaces;
  const up = ifs.filter((i) => i.up).length;
  const allUp = up === ifs.length;
  const label = ifs.length === 1
    ? t(allUp ? '{name} running' : '{name} down', { name: ifs[0].name })
    : t('{count} networks up', { count: `${up}/${ifs.length}` });
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild size="sm" tooltip={label} className="text-muted-foreground">
          <a href="#/networks">
            <StatusDot online={allUp} tone={allUp ? undefined : 'danger'} />
            <span className="flex-1 truncate">{label}{s.mock ? ` · ${t('demo')}` : ''}</span>
            <span className="text-[11px] tabular-nums opacity-70 group-data-[collapsible=icon]:hidden" title={s.build?.commit ? t('build {commit}', { commit: s.build.commit }) : undefined}>v{s.version}</span>
          </a>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** The account menu: account, setup guide, theme, language, sign out. */
export function UserMenu({ compact }: { compact?: boolean }) {
  const app = useApp();
  const [theme] = useTheme();
  const { isMobile } = useSidebar();
  const name = app.user.username;
  const avatar = (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand-text ring-1 ring-brand-soft-strong">
      {initials(name)}
    </span>
  );
  const items = (
    <DropdownMenuContent className="w-64" side={compact || isMobile ? 'bottom' : 'right'} align="end" sideOffset={8}>
      <DropdownMenuLabel className="flex items-center gap-2.5 py-2 font-normal">
        {avatar}
        <span className="grid min-w-0 leading-tight">
          <span className="truncate font-medium">{name}</span>
          <span className="truncate text-xs text-muted-foreground">{t('Signed in as {name}', { name })}</span>
        </span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem asChild><a href="#/settings?section=account"><Lock />{t('Account & security')}</a></DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openOnboarding()}><Zap />{t('Setup guide')}</DropdownMenuItem>
        {canInstall() && <DropdownMenuItem onSelect={() => installApp()}><Download />{t('Install app')}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => app.showShortcuts()}><Keyboard />{t('Keyboard shortcuts')}<DropdownMenuShortcut>?</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem onSelect={() => app.openPalette()}><CommandIcon />{t('Command palette')}<DropdownMenuShortcut>{MOD} K</DropdownMenuShortcut></DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className="gap-2"><Sun className="size-4 text-muted-foreground" />{t('Theme')}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {THEMES.map((x) => (
            <DropdownMenuItem key={x.key} onSelect={() => setTheme(x.key)}>
              <x.icon />{x.label}{theme === x.key && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className="gap-2"><Globe className="size-4 text-muted-foreground" />{t('Language')}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {LANGS.map((l) => (
            <DropdownMenuItem key={l.key} onSelect={() => setLang(l.key)}>
              {l.label}{lang === l.key && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => app.signOut()}><LogOut />{t('Sign out')}</DropdownMenuItem>
    </DropdownMenuContent>
  );

  if (compact) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger className="rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" aria-label={t('Account menu')}>{avatar}</DropdownMenuTrigger>
        {items}
      </DropdownMenu>
    );
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" aria-label={t('Account menu')} className="data-[state=open]:bg-sidebar-accent">
              {avatar}
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{name}</span>
                <span className="truncate text-xs text-muted-foreground">{t('Administrator')}</span>
              </span>
              <ChevronsUpDown className="ml-auto size-4 text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          {items}
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
