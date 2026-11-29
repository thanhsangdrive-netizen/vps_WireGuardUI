// Thin fetch wrapper for the JSON API. Every write sends X-Requested-With (the server's CSRF guard).

import { t, tServer } from '@/i18n';

export class ApiError extends Error {
  status: number;
  field?: string;
  data?: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
    this.field = data && data.field;
  }
}

const listeners = new Set<() => void>();
/** Called when a request answers 401 (session ended). */
export const onUnauthorized = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export async function api<T = any>(path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'wireguard-ui' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(t('Cannot reach the server. Check your connection.'), 0);
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (res.status === 401 && !path.startsWith('/api/auth/')) listeners.forEach((fn) => fn());
  if (!res.ok) {
    const msg = data && (data as any).error ? tServer((data as any).error) : t('Request failed ({status})', { status: res.status });
    throw new ApiError(msg, res.status, data);
  }
  return data as T;
}

export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, body: unknown = {}) => api<T>(p, { method: 'POST', body });
export const put = <T = any>(p: string, body: unknown = {}) => api<T>(p, { method: 'PUT', body });
export const del = <T = any>(p: string) => api<T>(p, { method: 'DELETE' });

/** Message for any thrown value. */
export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
