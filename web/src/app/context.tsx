// App-wide state for signed-in pages: the user, the server status (polled every 15 s) and a few
// actions any page can start. Use it with `const app = useApp()`.

import { createContext, useContext } from 'react';
import type { Status, User } from '@/lib/types';

export interface AppState {
  user: User;
  /** The server runs with --demo (sample data, nothing is changed on the machine). */
  demo: boolean;
  /** Still using the generated admin password (shows a banner until changed). */
  initialPassword: boolean;
  setInitialPassword: (v: boolean) => void;
  /** Latest /api/status, undefined until the first answer. */
  status: Status | undefined;
  refreshStatus: () => Promise<void>;
  /** Data changed somewhere (e.g. a client was created from the palette): reload every view. */
  changed: () => void;
  /** Opens the New client form (shortcut n, palette, dashboard). */
  newClient: (opts?: { groupId?: number; interfaceId?: number }) => void;
  openPalette: (initial?: string) => void;
  showShortcuts: () => void;
  signOut: () => Promise<void>;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp() outside the signed-in app');
  return ctx;
}

/** Same as useApp(), but null on pages outside the signed-in app (login, share). */
export const useOptionalApp = () => useContext(AppContext);
