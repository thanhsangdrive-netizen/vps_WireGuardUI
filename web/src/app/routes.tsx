// Route table. Each page lives in src/features/<area>/ and default-exports a component that
// receives { params, query }. Pages load on demand (code splitting).

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface PageProps {
  params: Record<string, string>;
  query: Record<string, string>;
}

type Page = LazyExoticComponent<ComponentType<PageProps>>;

export interface Route {
  re: RegExp;
  page?: Page;
  /** Sidebar entry to highlight */
  nav?: string;
  params?: string[];
  /** Return a hash to go to instead (old links), or null to show the page */
  redirect?: (q: Record<string, string>) => string | null;
}

const Dashboard = lazy(() => import('@/features/dashboard/dashboard-page'));
const Analytics = lazy(() => import('@/features/analytics/analytics-page'));
const Clients = lazy(() => import('@/features/clients/clients-page'));
const ClientDetail = lazy(() => import('@/features/clients/client-page'));
const Groups = lazy(() => import('@/features/clients/groups-page'));
const Networks = lazy(() => import('@/features/networks/networks-page'));
const NetworkMap = lazy(() => import('@/features/networks/map-page'));
const NetworkDetail = lazy(() => import('@/features/networks/network-page'));
const Monitor = lazy(() => import('@/features/monitor/monitor-page'));
const Settings = lazy(() => import('@/features/settings/settings-page'));
const HoneyRouting = lazy(() => import('@/features/routing/honey-routing-page'));
const Docker = lazy(() => import('@/features/docker/docker-page'));
const Watchdog = lazy(() => import('@/features/watchdog/watchdog-page'));

export const ROUTES: Route[] = [
  { re: /^\/dashboard$/, page: Dashboard, nav: 'dashboard' },
  { re: /^\/clients$/, page: Clients, nav: 'clients' },
  { re: /^\/clients\/(\d+)$/, page: ClientDetail, nav: 'clients', params: ['id'] },
  { re: /^\/groups$/, page: Groups, nav: 'groups' },
  { re: /^\/networks$/, page: Networks, nav: 'networks' },
  { re: /^\/networks\/map$/, page: NetworkMap, nav: 'map' },
  { re: /^\/networks\/(\d+)$/, page: NetworkDetail, nav: 'networks', params: ['id'] },
  { re: /^\/network$/, redirect: () => '#/networks/map' },
  { re: /^\/analytics$/, page: Analytics, nav: 'analytics' },
  // Activity moved into Monitoring (connections and the audit log are tabs there)
  {
    re: /^\/activity$/,
    redirect: (q) => `#/monitor?tab=${q.tab === 'log' ? 'log' : 'connections'}${q.client ? `&client=${encodeURIComponent(q.client)}` : ''}${q.type ? `&type=${encodeURIComponent(q.type)}` : ''}`,
  },
  { re: /^\/monitor$/, page: Monitor, nav: 'monitor' },
  { re: /^\/routing$/, page: HoneyRouting, nav: 'routing' },
  { re: /^\/docker$/, page: Docker, nav: 'docker' },
  { re: /^\/watchdog$/, page: Watchdog, nav: 'watchdog' },
  {
    re: /^\/settings$/, page: Settings, nav: 'settings',
    // Networks used to live under Settings → Interfaces: keep old links working
    redirect: (q) => {
      if (q.iface) return `#/networks/${encodeURIComponent(q.iface)}?tab=settings`;
      if (q.section !== 'interfaces') return null;
      return q.add === '1' ? '#/networks?add=1' : q.import === '1' ? '#/networks?import=1' : '#/networks';
    },
  },
];

export function matchRoute(path: string, query: Record<string, string>) {
  for (const r of ROUTES) {
    const m = r.re.exec(path);
    if (!m) continue;
    const to = r.redirect?.(query);
    if (to) return { redirect: to };
    const params: Record<string, string> = {};
    (r.params || []).forEach((k, i) => { params[k] = m[i + 1]; });
    return { route: r, params };
  }
  return null;
}
