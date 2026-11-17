/** An event's time span in one day column, in milliseconds. */
export interface Span {
  start: number
  end: number
}

/** Where an event sits across its day column. */
export interface Placement {
  /** How many events it is drawn over; each step moves it further in from the column's edge. */
  depth: number
  /** Its place among events that start together and share the width side by side. */
  column: number
  columns: number
}

/** Events that start within this time of each other share the width; a later one is drawn over the earlier. */
export const TOGETHER_MS = 30 * 60 * 1000

const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end

/**
 * Places overlapping events the way Notion Calendar does. An event that starts well after another one
 * began is drawn over it, a step further in, so both keep most of the column's width for their text.
 * Events that start together sit side by side instead, since one would hide the other's title.
 */
export function placeOverlaps(spans: Span[]): Placement[] {
  const order = spans.map((_span, i) => i)
  // Earlier first; of two that start together, the longer one first, so it ends up underneath.
  order.sort((a, b) => (spans[a]?.start ?? 0) - (spans[b]?.start ?? 0) || (spans[b]?.end ?? 0) - (spans[a]?.end ?? 0))

  const placements: Placement[] = spans.map(() => ({ depth: 0, column: 0, columns: 1 }))
  const placed: number[] = []
  for (const i of order) {
    const span = spans[i]
    const placement = placements[i]
    if (!span || !placement) continue
    const under = placed.filter((j) => {
      const other = spans[j]
      return other !== undefined && overlaps(span, other) && span.start - other.start >= TOGETHER_MS
    })
    placement.depth = Math.max(-1, ...under.map((j) => placements[j]?.depth ?? 0)) + 1

    // Those at the same depth that this one would hide: take the first column none of them uses.
    const beside = placed.filter((j) => {
      const other = spans[j]
      return other !== undefined && overlaps(span, other) && placements[j]?.depth === placement.depth
    })
    const taken = new Set(beside.map((j) => placements[j]?.column))
    while (taken.has(placement.column)) placement.column += 1
    const columns = Math.max(placement.column + 1, ...beside.map((j) => placements[j]?.columns ?? 1))
    for (const j of [i, ...beside]) {
      const other = placements[j]
      if (other) other.columns = columns
    }
    placed.push(i)
  }
  return placements
}
