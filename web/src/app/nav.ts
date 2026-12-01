// Sidebar entries and their keyboard shortcuts ("g" then a letter).

import {
  LayoutDashboard, Users, Network, ChartNoAxesColumn, Radar, Settings, Boxes, Waypoints, Route, ShieldCheck, Container, type LucideIcon,
} from 'lucide-react';
import { t } from '@/i18n';

export interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  href: string;
  keys?: string;
  children?: NavItem[];
}

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: t('Manage'),
    items: [
      { key: 'dashboard', label: t('Dashboard'), icon: LayoutDashboard, href: '#/dashboard', keys: 'g d' },
      {
        key: 'clients', label: t('Clients'), icon: Users, href: '#/clients', keys: 'g c',
        children: [{ key: 'groups', label: t('Groups'), icon: Boxes, href: '#/groups' }],
      },
      {
        key: 'networks', label: t('Networks'), icon: Network, href: '#/networks', keys: 'g n',
        children: [{ key: 'map', label: t('Network map'), icon: Waypoints, href: '#/networks/map', keys: 'g m' }],
      },
    ],
  },
  {
    label: t('Insights'),
    items: [
      { key: 'analytics', label: t('Analytics'), icon: ChartNoAxesColumn, href: '#/analytics', keys: 'g a' },
      { key: 'monitor', label: t('Monitoring'), icon: Radar, href: '#/monitor', keys: 'g l' },
      { key: 'watchdog', label: t('VPS Watchdog'), icon: ShieldCheck, href: '#/watchdog', keys: 'g w' },
    ],
  },
  {
    label: t('Administration'),
    items: [
      { key: 'routing', label: t('Docker Routing'), icon: Route, href: '#/routing', keys: 'g r' },
      { key: 'docker', label: t('Docker'), icon: Container, href: '#/docker', keys: 'g x' },
      { key: 'settings', label: t('Settings'), icon: Settings, href: '#/settings', keys: 'g s' },
    ],
  },
];

/** Every entry, children included, flat. */
export const NAV_FLAT: NavItem[] = NAV_GROUPS.flatMap((g) => g.items.flatMap((i) => [i, ...(i.children || [])]));

/** The top-level entry a nav key belongs to (groups → clients). */
export const navParent = (key?: string) => NAV_GROUPS.flatMap((g) => g.items).find((i) => i.key === key || i.children?.some((c) => c.key === key));

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl';
