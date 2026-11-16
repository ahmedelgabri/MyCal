export type Settled<T, R> = { item: T; ok: true; value: R } | { item: T; ok: false; error: unknown }

/** Like Promise.allSettled, but each outcome keeps the item it came from, so no index lookups are needed. */
export async function settle<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<Settled<T, R>[]> {
  return Promise.all(
    items.map(async (item): Promise<Settled<T, R>> => {
      try {
        return { item, ok: true, value: await run(item) }
      } catch (error) {
        return { item, ok: false, error }
      }
    }),
  )
}

/** The message of a thrown value, whatever was thrown. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
