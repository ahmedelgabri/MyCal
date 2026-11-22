import type { QueryClient } from '@tanstack/react-query'

/**
 * Asks for a list again. A request for it that still runs may have started before the change this one is
 * for, such as a removal; `client.query` would give back that request's answer. Refetching cancels it, and
 * its callers get the new answer too.
 */
export async function askAgain<T>(
  client: QueryClient,
  query: { queryKey: string[]; queryFn: () => Promise<T> },
): Promise<void> {
  if (client.getQueryData(query.queryKey) === undefined) await client.query({ ...query, staleTime: 0 })
  else await client.refetchQueries({ queryKey: query.queryKey, exact: true }, { throwOnError: true })
}
