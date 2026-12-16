/** An event's time span in one day column, in milliseconds. */
export interface Span {
  start: number
  end: number
}

/** Where an event sits across its day column. */
export interface Placement {
  /** How many events it is drawn over; each step moves it further in from the column's edge. */
  depth: number
  /** Its place among events that start together and share the width, each partly over the one before. */
  column: number
  columns: number
}

function pruneEnded(active: number[], spans: Span[], at: number): void {
  let write = 0
  for (const j of active) {
    const other = spans[j]
    if (other !== undefined && other.end > at) {
      active[write] = j
      write += 1
    }
  }
  active.length = write
}

function depthUnder(
  active: readonly number[],
  spans: Span[],
  placements: Placement[],
  start: number,
  togetherMs: number,
): number {
  let maxDepth = -1
  for (const j of active) {
    const other = spans[j]
    if (other === undefined || start - other.start < togetherMs) continue
    const d = placements[j]?.depth ?? 0
    if (d > maxDepth) maxDepth = d
  }
  return maxDepth + 1
}

function assignColumn(
  active: readonly number[],
  placements: Placement[],
  placement: Placement,
  beside: number[],
  taken: Set<number>,
): void {
  beside.length = 0
  taken.clear()
  let maxCols = 1
  for (const j of active) {
    const other = placements[j]
    if (other?.depth !== placement.depth) continue
    beside.push(j)
    taken.add(other.column)
    if (other.columns > maxCols) maxCols = other.columns
  }
  while (taken.has(placement.column)) placement.column += 1
  const columns = Math.max(placement.column + 1, maxCols)
  placement.columns = columns
  for (const j of beside) {
    const other = placements[j]
    if (other) other.columns = columns
  }
}

/**
 * Places overlapping events the way Notion Calendar does. An event that starts well after another one
 * began is drawn over it, a step further in, so both keep most of the column's width for their text.
 * Events that start within `togetherMs` of each other share the width instead: drawn over the first,
 * the second would hide its title and time.
 */
export function placeOverlaps(spans: Span[], togetherMs: number): Placement[] {
  const count = spans.length
  if (count === 0) return []
  const order = spans.map((_span, i) => i)
  // Earlier first; of two that start together, the longer one first, so it ends up underneath.
  order.sort((a, b) => (spans[a]?.start ?? 0) - (spans[b]?.start ?? 0) || (spans[b]?.end ?? 0) - (spans[a]?.end ?? 0))

  const placements: Placement[] = spans.map(() => ({ depth: 0, column: 0, columns: 1 }))
  // Only spans whose end > current start can still overlap in a start-sorted sweep.
  const active: number[] = []
  const beside: number[] = []
  const taken = new Set<number>()
  for (const i of order) {
    const span = spans[i]
    const placement = placements[i]
    if (!span || !placement) continue
    pruneEnded(active, spans, span.start)
    // Every span in `active` has `other.start <= span.start < other.end`. Only positive-duration `span` overlaps them.
    if (span.start < span.end) {
      placement.depth = depthUnder(active, spans, placements, span.start, togetherMs)
      assignColumn(active, placements, placement, beside, taken)
    }
    active.push(i)
  }
  return placements
}
