/** More deletes than this in one check, or in 24 hours, are held for the user. */
const MAX_DELETES = 10
/** More than this share of the blocks MyCal follows, in one check, is held too… */
const MAX_SHARE = 0.25
/** …once the check has this many deletes, so a user with few blocks is not asked about each cancel. */
const SHARE_FROM = 3
export const DAY_MS = 24 * 60 * 60 * 1000

export interface GuardCount {
  /** The check's deletes, by block key; deletes the user made in MyCal are not among them. */
  deletes: ReadonlySet<string>
  /** Deletes sent, or maybe sent, in the last 24 hours, and those that wait for the user; none the user made in MyCal. */
  recent: ReadonlySet<string>
  /** How many deletes are already waiting for the user; while any wait, new ones join them. */
  held?: number
  /** The blocks MyCal follows. */
  followed: number
}

/** Whether the check's deletes wait for the user. Each block counts once. */
export function holds({ deletes, recent, held = 0, followed }: GuardCount): boolean {
  const day = new Set([...deletes, ...recent])
  return (
    held > 0 ||
    deletes.size > MAX_DELETES ||
    (day.size >= SHARE_FROM && day.size > followed * MAX_SHARE) ||
    day.size > MAX_DELETES
  )
}
