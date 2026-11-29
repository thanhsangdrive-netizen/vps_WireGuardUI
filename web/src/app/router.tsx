// Hash router: #/clients/7?tab=keys. Hash URLs keep every old link and bookmark working and need
// nothing from the server. Pages are plain components that receive { params, query }.
//
//   const { path, query } = useLocation();
//   navigate('#/clients/7');                  // or a plain <a href="#/clients/7">
//   setQuery({ tab: 'keys' }, { replace: true });
//   useUnsavedChanges(dirty);                 // asks before leaving the page while dirty

import { useEffect, useSyncExternalStore } from 'react';
import { t } from '@/i18n';
import { confirm } from '@/components/dialogs';

export interface Location {
  path: string;
  query: Record<string, string>;
  hash: string;
}

function parse(hash: string): Location {
  const h = hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = h.split('?');
  return { path: path || '/dashboard', query: Object.fromEntries(new URLSearchParams(qs || '')), hash: `#${h}` };
}

let current = parse(location.hash);
const listeners = new Set<() => void>();
const emit = () => { current = parse(location.hash); listeners.forEach((fn) => fn()); };

// ---------------------------------------------------------------- unsaved changes guard
let dirty: (() => boolean) | null = null;
let settledHash = location.hash;
let guarding = false;

async function onHashChange() {
  if (guarding) return;
  if (dirty && dirty() && location.hash !== settledHash) {
    const target = location.hash;
    guarding = true;
    history.replaceState(null, '', settledHash || '#/dashboard');
    guarding = false;
    const leave = await confirm({
      title: t('Discard unsaved changes?'),
      message: t('You changed settings on this page without saving them.'),
      confirmLabel: t('Discard changes'),
      danger: true,
    });
    if (!leave) return;
    dirty = null;
    history.replaceState(null, '', target);
  }
  settledHash = location.hash;
  emit();
}
window.addEventListener('hashchange', onHashChange);
window.addEventListener('beforeunload', (e) => {
  if (dirty && dirty()) { e.preventDefault(); e.returnValue = ''; }
});

/** While `isDirty` is true, leaving the page (link, back button, closing the tab) asks first. */
export function useUnsavedChanges(isDirty: boolean) {
  useEffect(() => {
    if (!isDirty) return;
    const fn = () => true;
    dirty = fn;
    return () => { if (dirty === fn) dirty = null; };
  }, [isDirty]);
}

// ---------------------------------------------------------------- navigation
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useLocation(): Location {
  return useSyncExternalStore(subscribe, () => current);
}

/** Go to a hash URL ('#/clients/7' or '/clients/7'). */
export function navigate(to: string, { replace = false } = {}) {
  const hash = to.startsWith('#') ? to : `#${to}`;
  if (replace) {
    history.replaceState(null, '', hash);
    settledHash = location.hash;
    emit();
  } else if (location.hash === hash) {
    emit();
  } else {
    location.hash = hash;
  }
}

/** Change query parameters of the current page (null / '' removes one). */
export function setQuery(patch: Record<string, string | number | null | undefined>, { replace = true } = {}) {
  const q = { ...current.query };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '') delete q[k];
    else q[k] = String(v);
  }
  const qs = new URLSearchParams(q).toString();
  navigate(`#${current.path}${qs ? `?${qs}` : ''}`, { replace });
}

/** Build a hash link with query parameters. */
export function href(path: string, query: Record<string, string | number | null | undefined> = {}) {
  const q = Object.entries(query).filter(([, v]) => v !== null && v !== undefined && v !== '');
  const qs = new URLSearchParams(q.map(([k, v]) => [k, String(v)])).toString();
  return `#${path}${qs ? `?${qs}` : ''}`;
}
