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

/** Keeps each column's occupied intervals sorted by `top` so `freeTop` scans without copying or sorting. */
function insertTaken(taken: Map<number, Taken[]>, column: number, top: number, bottom: number): void {
  const list = taken.get(column)
  if (!list) {
    taken.set(column, [{ top, bottom }])
    return
  }
  const entry: Taken = { top, bottom }
  if ((list.at(-1)?.top ?? -Infinity) <= top) {
    list.push(entry)
    return
  }
  let index = list.length - 1
  while (index > 0 && (list[index - 1]?.top ?? -Infinity) > top) index -= 1
  list.splice(index, 0, entry)
}

function advanceTop(list: readonly Taken[] | undefined, top: number, height: number): number {
  if (!list) return top
  let next = top
  for (const other of list) {
    if (other.top >= next + height) break
    if (other.bottom > next) next = other.bottom
  }
  return next
}

/** The highest place across `[from, to)` where a bar of `height` fits between existing ones. */
function freeTop(taken: Map<number, Taken[]>, from: number, to: number, height: number): number {
  let top = advanceTop(taken.get(from), 0, height)
  if (to === from + 1) return top
  for (;;) {
    let raised = top
    for (let column = from; column < to; column += 1) {
      raised = advanceTop(taken.get(column), raised, height)
    }
    if (raised === top) return top
    top = raised
  }
}

/** Places every bar once, with the columns in `full` keeping room for their “N more”. */
function place<T>(bars: readonly Bar<T>[], room: Room, full: ReadonlySet<number>): FittedRow<T> {
  const taken = new Map<number, Taken[]>()
  const fitted: FittedRow<T> = { bars: [], hidden: new Map(), filled: new Map() }
  const limit = (column: number): number => (full.has(column) ? room.height - room.more : room.height)

  const fits = (from: number, to: number, bottom: number): boolean => {
    for (let column = from; column < to; column += 1) {
      if (bottom > limit(column)) return false
    }
    return true
  }

  const put = ({ item, height }: Bar<T>, from: number, to: number): boolean => {
    const top = freeTop(taken, from, to, height)
    const bottom = top + height
    if (!fits(from, to, bottom)) return false
    for (let column = from; column < to; column += 1) {
      insertTaken(taken, column, top, bottom)
      const prev = fitted.filled.get(column) ?? 0
      if (bottom > prev) fitted.filled.set(column, bottom)
    }
    fitted.bars.push({ item, from, to, top })
    return true
  }

  /** Draws a bar in the longest parts that fit. */
  const putParts = (bar: Bar<T>, start: number): void => {
    let from = start
    while (from < bar.to) {
      let to = bar.to
      while (to > from && !put(bar, from, to)) to -= 1
      if (to === from) addTo(fitted.hidden, from, bar.item)
      from = Math.max(to, from + 1)
    }
  }

  // One full day must not hide a long event from its other days, but the parts of such an event come after
  // every event that fits as a whole.
  const overflow: Bar<T>[] = []
  for (const bar of bars) {
    if (!put(bar, bar.from, bar.to)) overflow.push(bar)
  }
  for (const bar of overflow) putParts(bar, bar.from)
  return fitted
}

function hasNewFull(hidden: Map<number, unknown[]>, full: ReadonlySet<number>): boolean {
  for (const column of hidden.keys()) {
    if (!full.has(column)) return true
  }
  return false
}

/**
 * Stacks bars in a row of days, in the order given, each at the highest free place. What does not fit is
 * behind its day's “N more”.
 */
export function fitRow<T>(bars: readonly Bar<T>[], room: Room): FittedRow<T> {
  const full = new Set<number>()
  let fitted = place(bars, room, full)
  // “N more” takes room itself, so a column that needs it is stacked again with less.
  while (room.more > 0 && hasNewFull(fitted.hidden, full)) {
    for (const column of fitted.hidden.keys()) full.add(column)
    fitted = place(bars, room, full)
  }
  return fitted
}
