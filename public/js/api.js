// Thin fetch wrapper for the JSON API.

import { t, tServer } from './i18n.js';

const listeners = new Set();
export const onUnauthorized = (fn) => listeners.add(fn);

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'X-Requested-With': 'wireguard-ui' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw Object.assign(new Error(t('Cannot reach the server. Check your connection.')), { status: 0 });
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (res.status === 401 && !path.startsWith('/api/auth/')) listeners.forEach((fn) => fn());
  if (!res.ok) {
    const err = new Error(data && data.error ? tServer(data.error) : t('Request failed ({status})', { status: res.status }));
    err.status = res.status;
    err.field = data && data.field;
    err.data = data;
    throw err;
  }
  return data;
}

export const get = (p) => api(p);
export const post = (p, body = {}) => api(p, { method: 'POST', body });
export const put = (p, body = {}) => api(p, { method: 'PUT', body });
export const del = (p) => api(p, { method: 'DELETE' });
