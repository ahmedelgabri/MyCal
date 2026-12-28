import { placeOverlaps } from '../event-overlap'
import type { Piece } from './drawn'

/** How far in, in pixels, an event sits for each event it is drawn over. */
const OVERLAP_INDENT = 12
/** The height of an event's title and time. An event drawn over another must start below these. */
const EVENT_HEADER_PX = 40
/** Events that share the width reach this far under the next one, as a share of their own width. */
const SHARED_OVERLAP = 0.5
/** How far, in pixels, each card of a stack of copies sits in from the card under it. */
const STACK_STEP = 9
/** More copies of one event than anyone has; keeps the cards of a stack between two overlap layers. */
const MAX_STACK = 16
/** The least height of an event, in pixels: one line of small text. */
const MIN_HEIGHT = 15
/** The line of ground under each event. */
const GAP = 1
/** The height of a slot is the height of half an hour. */
export const SLOT_MINUTES = 30
/** A drag goes in steps of a quarter of an hour. */
export const STEP_MINUTES = 15
/** Below this card width, only the start time is shown in the time grid. */
const NARROW_CARD_PX = 86

/** An event in its day column, as CSS lengths. */
export interface Placed {
  piece: Piece
  height: number
  narrow: boolean
  style: { top: number; height: number; insetInlineStart: string; insetInlineEnd: string; zIndex: number }
}

const placeOf = ({ item }: Piece): number => item?.stack?.place ?? 0

/**
 * Places the events of one day: over each other, or beside each other when they start together. The copies
 * of one event take one place, the top card's; the others go under it, each a step further out, so every
 * card's colored edge shows.
 */
export function layOutDay(pieces: readonly Piece[], slotHeight: number, columnWidth = 0): Placed[] {
  const minute = slotHeight / SLOT_MINUTES
  const tops = pieces.filter((piece) => placeOf(piece) === 0)
  const under = Map.groupBy(
    pieces.filter((piece) => placeOf(piece) > 0),
    (piece) => piece.item?.stack?.id,
  )
  const places = placeOverlaps(
    tops.map(({ from, to }) => ({ start: from, end: to })),
    EVENT_HEADER_PX / minute,
  )
  const laneWidth = columnWidth > 0 ? columnWidth * 0.975 - 2 : 0
  return tops.flatMap((top, i) => {
    const place = places[i]
    if (!place) return []
    const { depth, column, columns } = place
    const width = `(100% - ${depth * OVERLAP_INDENT}px) / ${columns}`
    const endShare = Math.max(columns - column - 1 - SHARED_OVERLAP, 0)
    const insetInlineEnd = `calc(${endShare} * ${width})`
    const colUnit = laneWidth > 0 ? (laneWidth - depth * OVERLAP_INDENT) / columns : 0
    const cards = [top, ...((top.item?.stack && under.get(top.item.stack.id)) ?? [])]
    return cards.map((piece): Placed => {
      const above = cards.length - 1 - placeOf(piece)
      const height = Math.max((piece.to - piece.from) * minute, MIN_HEIGHT)
      const pxOffset = depth * OVERLAP_INDENT + above * STACK_STEP
      const cardWidth = laneWidth > 0 ? laneWidth - (pxOffset + column * colUnit) - endShare * colUnit : Infinity
      return {
        piece,
        height,
        narrow: cardWidth < NARROW_CARD_PX,
        style: {
          top: piece.from * minute,
          height: piece.isEnd ? height - GAP : height,
          insetInlineStart: `calc(${pxOffset}px + ${column} * ${width})`,
          insetInlineEnd,
          zIndex: (depth * columns + column + 1) * MAX_STACK + above,
        },
      }
    })
  })
}
