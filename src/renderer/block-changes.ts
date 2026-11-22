import type { BlockMode } from '../shared/types'

/** What the block dialog changes on one calendar. `null` is no block: `from` null adds one, `to` null removes it. */
export interface BlockChange {
  sourceId: string
  from: BlockMode | null
  to: BlockMode | null
}

/** The calendars whose block the dialog changes: `blocked` holds the blocks there are, `picked` the checked calendars. */
export function blockChanges(
  blocked: ReadonlyMap<string, BlockMode>,
  picked: ReadonlyMap<string, BlockMode>,
): BlockChange[] {
  return [...new Set([...blocked.keys(), ...picked.keys()])]
    .map((sourceId) => ({ sourceId, from: blocked.get(sourceId) ?? null, to: picked.get(sourceId) ?? null }))
    .filter((change) => change.from !== change.to)
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** The words on the dialog's button: what saving will do. */
export function blockAction(changes: BlockChange[]): string {
  const added = changes.filter((change) => change.from === null).length
  const removed = changes.filter((change) => change.to === null).length
  if (changes.length === 0) return 'Block time'
  if (added === changes.length) return `Block on ${count(added, 'calendar', 'calendars')}`
  if (removed === changes.length) return `Remove ${count(removed, 'block', 'blocks')}`
  return 'Save changes'
}
