/** What takes part of a row of days: a bar over one or more columns, or a line in one. */
export interface Bar<T> {
  item: T
  /** The first column, and the one after the last. */
  from: number
  to: number
  height: number
}

/** A bar, or a part of one, where the row draws it. */
export interface PlacedBar<T> {
  item: T
  from: number
  to: number
  top: number
}

export interface FittedRow<T> {
  bars: PlacedBar<T>[]
  /** The items a column has no room for, behind its “N more”. */
  hidden: Map<number, T[]>
  /** How far down each column with bars is filled. */
  filled: Map<number, number>
}

interface Room {
  /** How high the bars may stack in a column. */
  height: number
  /** What a column with hidden items keeps free of this height, for its “N more”. */
  more: number
}

interface Taken {
  top: number
  bottom: number
}

/** Adds a value to the list a map has for a key. */
export function addTo<T>(map: Map<number, T[]>, key: number, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** The highest place where a bar fits between the ones there are. */
function freeTop(taken: readonly Taken[], height: number): number {
  let top = 0
  for (const other of taken.toSorted((a, b) => a.top - b.top)) {
    if (other.top >= top + height) break
    top = Math.max(top, other.bottom)
  }
  return top
}

/** Places every bar once, with the columns in `full` keeping room for their “N more”. */
function place<T>(bars: readonly Bar<T>[], room: Room, full: ReadonlySet<number>): FittedRow<T> {
  const taken = new Map<number, Taken[]>()
  const fitted: FittedRow<T> = { bars: [], hidden: new Map(), filled: new Map() }
  const limit = (column: number): number => (full.has(column) ? room.height - room.more : room.height)

  const put = ({ item, height }: Bar<T>, from: number, to: number): boolean => {
    const columns = Array.from({ length: to - from }, (_column, i) => from + i)
    const top = freeTop(
      columns.flatMap((column) => taken.get(column) ?? []),
      height,
    )
    const bottom = top + height
    if (columns.some((column) => bottom > limit(column))) return false
    for (const column of columns) {
      addTo(taken, column, { top, bottom })
      fitted.filled.set(column, Math.max(fitted.filled.get(column) ?? 0, bottom))
    }
    fitted.bars.push({ item, from, to, top })
    return true
  }

  /** Draws a bar in the longest parts that fit. */
  const putParts = (bar: Bar<T>, from: number): void => {
    if (from >= bar.to) return
    let to = bar.to
    while (to > from && !put(bar, from, to)) to -= 1
    if (to === from) addTo(fitted.hidden, from, bar.item)
    putParts(bar, Math.max(to, from + 1))
  }

  // One full day must not hide a long event from its other days, but the parts of such an event come after
  // every event that fits as a whole.
  for (const bar of bars.filter((whole) => !put(whole, whole.from, whole.to))) putParts(bar, bar.from)
  return fitted
}

/**
 * Stacks bars in a row of days, in the order given, each at the highest free place. What does not fit is
 * behind its day's “N more”.
 */
export function fitRow<T>(bars: readonly Bar<T>[], room: Room): FittedRow<T> {
  const full = new Set<number>()
  let fitted = place(bars, room, full)
  // “N more” takes room itself, so a column that needs it is stacked again with less.
  while (room.more > 0 && [...fitted.hidden.keys()].some((column) => !full.has(column))) {
    for (const column of fitted.hidden.keys()) full.add(column)
    fitted = place(bars, room, full)
  }
  return fitted
}
