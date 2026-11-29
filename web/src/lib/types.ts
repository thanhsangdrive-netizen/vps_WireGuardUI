// Shapes of the main API answers. Only the fields the shell and shared components rely on are
// typed; the index signature keeps the rest available while a view is ported.

export interface User {
  id: number;
  username: string;
  [k: string]: any;
}

export interface InterfaceStatus {
  id: number;
  name: string;
  up: boolean;
  host?: string;
  port: number;
  address?: string;
  lastError?: string | null;
  [k: string]: any;
}

export interface Status {
  version: string;
  /** The git commit the server runs from and its date; nulls when unknown. */
  build?: { commit: string | null; date: string | null };
  mock: boolean;
  demo?: boolean;
  interfaces: InterfaceStatus[];
  clients: { total: number; online: number; enabled?: number; [k: string]: any };
  updates?: { available?: boolean; rebootRequired?: boolean; [k: string]: any };
  system?: { hostname: string; platform: string; uptime: number; load: number[]; cpus: number; memTotal: number; memFree: number };
  [k: string]: any;
}

export interface Group {
  id: number;
  name: string;
  kind?: string;
  color: string;
  description?: string;
  [k: string]: any;
}

export interface Client {
  id: number;
  name: string;
  enabled: boolean;
  online: boolean;
  address: string;
  publicKey: string;
  note?: string;
  routedIps?: string;
  interfaceId?: number;
  interfaceName?: string;
  groupId?: number | null;
  disabledReason?: string | null;
  [k: string]: any;
}

export type ThemeKey = 'system' | 'light' | 'dark';
