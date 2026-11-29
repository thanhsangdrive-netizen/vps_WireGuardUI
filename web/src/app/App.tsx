// Root: providers, sign-in gate and the signed-in shell (sidebar, top bar, banners, page).

import { Suspense, useCallback, useEffect, useMemo, useState, Component, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Search, Plus, Menu } from 'lucide-react';
import { t } from '@/i18n';
import { get, post, onUnauthorized } from '@/lib/api';
import { queryClient, refreshAll, invalidate, useApiQuery } from '@/lib/query';
import { notify } from '@/lib/notify';
import { initPwa } from '@/lib/pwa';
import type { Status, User } from '@/lib/types';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogHost, closeAllDialogs } from '@/components/dialogs';
import { EmptyState, ErrorState, Kbd, PageLoading } from '@/components/common';
import LoginPage from '@/features/auth/login-page';
import { openOnboarding } from '@/features/onboarding/onboarding';
import { openClientForm } from '@/features/clients/client-form';
import { AppContext, useApp, type AppState } from './context';
import { AppSidebar, UserMenu } from './sidebar';
import { Banners } from './banners';
import { CommandPalette } from './palette';
import { showShortcuts, useShortcuts } from './shortcuts';
import { matchRoute } from './routes';
import { navigate, useLocation } from './router';
import { navParent, MOD, NAV_FLAT } from './nav';
import { cn } from '@/lib/utils';

initPwa();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <Gate />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

type Boot = { state: 'loading' } | { state: 'error'; error: unknown } | { state: 'out'; demo: boolean } | { state: 'in'; user: User; demo: boolean; initialPassword: boolean };

function Gate() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });

  const load = useCallback(async () => {
    try {
      const me = await get('/api/auth/me');
      if (me.user) setBoot({ state: 'in', user: me.user, demo: !!me.demo, initialPassword: !!me.initialPassword });
      else setBoot({ state: 'out', demo: !!me.demo });
    } catch (error) {
      setBoot({ state: 'error', error });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => onUnauthorized(() => {
    setBoot((b) => {
      if (b.state !== 'in') return b;
      notify.warning(t('Your session ended. Please sign in again.'));
      closeAllDialogs();
      queryClient.clear();
      return { state: 'out', demo: b.demo };
    });
  }), []);

  if (boot.state === 'loading') return <div className="min-h-svh bg-sidebar" aria-busy="true" />;
  if (boot.state === 'error') {
    return (
      <div className="grid min-h-svh place-items-center bg-sidebar p-4">
        <Card className="w-full max-w-md shadow-card">
          <EmptyState
            icon={AlertTriangle}
            title={t('Cannot reach WireGuard UI')}
            description={boot.error instanceof Error ? boot.error.message : String(boot.error)}
            actions={<Button onClick={() => location.reload()}><RefreshCw />{t('Try again')}</Button>}
          />
        </Card>
      </div>
    );
  }
  if (boot.state === 'out') {
    document.title = `${t('Sign in')} · WireGuard UI`;
    return <LoginPage demo={boot.demo} onSuccess={() => { setBoot({ state: 'loading' }); load(); }} />;
  }
  return (
    <SignedIn
      key={boot.user.id}
      user={boot.user}
      demo={boot.demo}
      initialPassword={boot.initialPassword}
      onSignedOut={() => { closeAllDialogs(); queryClient.clear(); setBoot({ state: 'out', demo: boot.demo }); }}
    />
  );
}

const SIDEBAR_KEY = 'wgui-sidebar';

function SignedIn({ user, demo, initialPassword: initialPw, onSignedOut }: { user: User; demo: boolean; initialPassword: boolean; onSignedOut: () => void }) {
  const [initialPassword, setInitialPassword] = useState(initialPw);
  const [palette, setPalette] = useState<{ open: boolean; initial: string }>({ open: false, initial: '' });
  const [sidebarOpen, setSidebarOpen] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) !== '0'; } catch { return true; } });
  const statusQuery = useApiQuery<Status>('/api/status', { refetchInterval: () => (document.hidden ? false : 15_000) });

  const openPalette = useCallback((initial = '') => setPalette({ open: true, initial }), []);
  const newClient = useCallback((opts?: { groupId?: number; interfaceId?: number }) => {
    openClientForm(null, { ...opts, onSaved: () => refreshAll() });
  }, []);
  useShortcuts({ openPalette, newClient });

  const app: AppState = useMemo(() => ({
    user,
    demo,
    initialPassword,
    setInitialPassword,
    status: statusQuery.data,
    refreshStatus: () => invalidate('/api/status'),
    changed: () => { refreshAll(); },
    newClient,
    openPalette,
    showShortcuts,
    signOut: async () => {
      await post('/api/auth/logout').catch(() => {});
      onSignedOut();
    },
  }), [user, demo, initialPassword, statusQuery.data, newClient, openPalette, onSignedOut]);

  // Fresh install: the setup guide opens by itself
  useEffect(() => {
    get('/api/onboarding').then((o) => { if (o.autoOpen) openOnboarding({ auto: true }); }).catch(() => {});
  }, []);

  return (
    <AppContext.Provider value={app}>
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={(o) => { setSidebarOpen(o); try { localStorage.setItem(SIDEBAR_KEY, o ? '1' : '0'); } catch { /* ignore */ } }}
      >
        <Shell />
      </SidebarProvider>
      {/* Inside the provider: dialogs opened from anywhere can use useApp() */}
      <DialogHost />
      <CommandPalette open={palette.open} initial={palette.initial} onOpenChange={(o) => setPalette((p) => ({ ...p, open: o }))} />
    </AppContext.Provider>
  );
}

function Shell() {
  const loc = useLocation();
  const match = matchRoute(loc.path, loc.query);
  useEffect(() => {
    if (!match) navigate('#/dashboard', { replace: true });
    else if ('redirect' in match && match.redirect) navigate(match.redirect, { replace: true });
  }, [match]);
  useEffect(() => { window.scrollTo(0, 0); document.getElementById('view')?.focus({ preventScroll: true }); }, [loc.path]);

  const route = match && 'route' in match ? match.route : null;
  const params = match && 'params' in match ? match.params! : {};
  const Page = route?.page;
  const section = navParent(route?.nav);

  return (
    <>
      <a href="#view" onClick={(e) => { e.preventDefault(); document.getElementById('view')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        {t('Skip to content')}
      </a>
      <AppSidebar active={route?.nav} />
      <SidebarInset className="min-w-0 md:peer-data-[variant=inset]:border md:peer-data-[variant=inset]:border-sidebar-border md:peer-data-[variant=inset]:shadow-card">
        <Topbar section={section?.label} sectionHref={section?.href} />
        <main id="view" tabIndex={-1} className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-4 pt-6 pb-24 outline-none md:px-6 md:pb-6 lg:px-8 lg:py-8">
          <Banners />
          {Page && (
            <PageBoundary key={loc.path}>
              <Suspense fallback={<PageLoading />}>
                <Page params={params} query={loc.query} />
              </Suspense>
            </PageBoundary>
          )}
        </main>
        <MobileNav active={section?.key} />
      </SidebarInset>
    </>
  );
}

/** Bottom tab bar on phones: the main pages, and More opens the full sidebar. */
function MobileNav({ active }: { active?: string }) {
  const { setOpenMobile } = useSidebar();
  const app = useApp();
  const online = app.status?.clients.online || 0;
  const tabs = NAV_FLAT.filter((n) => ['dashboard', 'clients', 'networks', 'monitor'].includes(n.key));
  return (
    <nav aria-label={t('Main')} className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {tabs.map((n) => (
        <a
          key={n.key}
          href={n.href}
          aria-current={active === n.key ? 'page' : undefined}
          className={cn('relative flex flex-col items-center gap-1 py-2 text-[11px] font-medium', active === n.key ? 'text-brand-text' : 'text-muted-foreground')}
        >
          {active === n.key && <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-brand" />}
          <span className="relative">
            <n.icon className="size-5" />
            {n.key === 'clients' && online > 0 && <span className="absolute -right-2 -top-1 rounded-full bg-success px-1 text-[9px] leading-[14px] text-success-foreground tabular-nums">{online}</span>}
          </span>
          <span className="max-w-full truncate px-1">{n.label}</span>
        </a>
      ))}
      <button type="button" onClick={() => setOpenMobile(true)} className="flex flex-col items-center gap-1 py-2 text-[11px] font-medium text-muted-foreground">
        <Menu className="size-5" />
        <span>{t('More pages')}</span>
      </button>
    </nav>
  );
}

function Topbar({ section, sectionHref }: { section?: string; sectionHref?: string }) {
  const app = useApp();
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70 md:rounded-t-xl md:px-4">
      <SidebarTrigger className="-ml-1 text-muted-foreground" aria-label={t('Toggle sidebar')} />
      <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
      <nav aria-label={t('Breadcrumb')} className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm">
        <span className="hidden text-muted-foreground lg:inline">WireGuard UI</span>
        {section && (
          <>
            <span className="hidden text-muted-foreground/50 lg:inline">/</span>
            <a href={sectionHref} className="truncate font-medium hover:underline underline-offset-4">{section}</a>
          </>
        )}
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="outline" size="sm" className="hidden h-8 w-44 justify-start gap-2 text-muted-foreground shadow-none md:flex lg:w-56" onClick={() => app.openPalette()}>
          <Search />
          <span className="flex-1 text-left font-normal">{t('Search…')}</span>
          <Kbd>{MOD} K</Kbd>
        </Button>
        <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label={t('Search')} onClick={() => app.openPalette()}><Search /></Button>
        <Button size="sm" className="h-8" onClick={() => app.newClient()}><Plus /><span className="max-sm:hidden">{t('New client')}</span></Button>
        <div className="md:hidden"><UserMenu compact /></div>
      </div>
    </header>
  );
}

/** A page that throws shows an error card instead of a blank screen. */
class PageBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (this.state.error) return <ErrorState error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}
