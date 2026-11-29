// Light / dark / system theme. /theme.js applies it before first paint; this keeps it in sync.

import { useSyncExternalStore } from 'react';
import type { ThemeKey } from './types';

const KEY = 'wgui-theme';
const BAR = { light: '#f6f5f3', dark: '#0e0c0c' };
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

export function getTheme(): ThemeKey {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export const isDark = (key: ThemeKey = getTheme()) => key === 'dark' || (key === 'system' && media.matches);

function paint() {
  const dark = isDark();
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  // Browser / installed-app title bar follows the theme
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.content = getTheme() === 'system' ? (m.media.includes('dark') ? BAR.dark : BAR.light) : dark ? BAR.dark : BAR.light;
  });
  listeners.forEach((fn) => fn());
}

export function setTheme(key: ThemeKey) {
  try {
    if (key === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, key);
  } catch { /* private mode */ }
  paint();
}

media.addEventListener('change', () => { if (getTheme() === 'system') paint(); });
paint();

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** [chosen theme, whether dark is showing] */
export function useTheme(): [ThemeKey, boolean] {
  const key = useSyncExternalStore(subscribe, getTheme);
  const dark = useSyncExternalStore(subscribe, () => isDark());
  return [key, dark];
}
