import { useRef, useState, type DragEvent } from 'react'

import { moved } from './sidebar-order'

/** What an element needs to be dragged to a new place among its siblings. */
export interface DragProps {
  draggable: true
  /** Set while something is dragged over the element: the side it would be dropped on. */
  'data-drop'?: 'before' | 'after'
  onDragStart: (e: DragEvent<HTMLElement>) => void
  onDragOver: (e: DragEvent<HTMLElement>) => void
  onDrop: (e: DragEvent<HTMLElement>) => void
  onDragEnd: () => void
}

/** Gives the drag props for the element with this key, which can move among `siblings`. */
export type BindDrag = (key: string, siblings: string[]) => DragProps

const isAfter = (e: DragEvent<HTMLElement>): boolean => {
  const box = e.currentTarget.getBoundingClientRect()
  return e.clientY > box.top + box.height / 2
}

/**
 * Lets the user drag elements to a new place among their siblings. Lists can be nested: an element only
 * takes a drop of one of its own siblings, and anything else goes on to the list around it.
 * `onOrder` gets the siblings in their new order.
 */
export function useDragOrder(onOrder: (keys: string[]) => void): BindDrag {
  // A drag's data cannot be read while it is over an element, so the key is kept here.
  const dragged = useRef<string | null>(null)
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null)
  const end = (): void => {
    dragged.current = null
    setDrop(null)
  }
  return (key, siblings) => {
    /** The key being dragged, when this element can take it; the event then stops here. */
    const taken = (e: DragEvent<HTMLElement>): string | null => {
      const from = dragged.current
      if (from === null || from === key || !siblings.includes(from)) return null
      e.preventDefault()
      e.stopPropagation()
      return from
    }
    return {
      draggable: true,
      ...(drop?.key === key ? { 'data-drop': drop.after ? 'after' : 'before' } : {}),
      onDragStart(e) {
        e.stopPropagation()
        dragged.current = key
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', key)
      },
      onDragOver(e) {
        if (taken(e) === null) return
        const after = isAfter(e)
        if (drop?.key !== key || drop.after !== after) setDrop({ key, after })
      },
      onDrop(e) {
        const from = taken(e)
        if (from !== null) onOrder(moved(siblings, from, key, isAfter(e)))
        end()
      },
      onDragEnd: end,
    }
  }
}
