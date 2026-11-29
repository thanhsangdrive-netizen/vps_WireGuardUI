// Server data: TanStack Query. Convention: the query key is the API path (plus any params).
//   const { data } = useApiQuery<Client[]>('/api/clients');
//   const { data } = useApiQuery('/api/analytics?range=7d', { refetchInterval: 30_000 });
// After a change, call refreshAll() (or invalidate a key) so every view showing that data reloads.

import { QueryClient, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { get, ApiError } from './api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && [401, 403, 404].includes(err.status)) && count < 1,
    },
  },
});

export function useApiQuery<T = any>(
  path: string | null,
  opts: Omit<UseQueryOptions<T, Error, T, (string | null)[]>, 'queryKey' | 'queryFn'> = {},
) {
  return useQuery<T, Error, T, (string | null)[]>({
    queryKey: [path],
    queryFn: () => get<T>(path!),
    enabled: !!path && (opts.enabled ?? true),
    ...opts,
  });
}

/** Reload every query (data changed somewhere). */
export const refreshAll = () => queryClient.invalidateQueries();

/** Reload queries whose path starts with the prefix, e.g. invalidate('/api/clients'). */
export const invalidate = (prefix: string) =>
  queryClient.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith(prefix) });
