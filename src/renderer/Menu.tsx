import type { JSX } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { ContextMenuItem } from '../shared/types'
import { openPopup, useDismiss, usePlacement } from './popup'

type Entry = Exclude<ContextMenuItem, { separator: true }>

/** On its way to a submenu the pointer often crosses other items; they close it only if it rests on them. */
const SUBMENU_GRACE_MS = 250

// Menus open where the pointer last was: right-clicks and clicks both land here first.
let pointer = { x: 0, y: 0 }
document.addEventListener(
  'pointerdown',
  (e) => {
    pointer = { x: e.clientX, y: e.clientY }
  },
  true,
)

interface Level {
  items: ContextMenuItem[]
  x: number
  y: number
}

const enabledItems = (el: HTMLElement | null): HTMLButtonElement[] =>
  [...(el?.querySelectorAll<HTMLButtonElement>(':scope > [role="menuitem"]') ?? [])].filter((b) => !b.disabled)

function MenuList({
  level,
  depth,
  onOpenSubmenu,
  onRestOnItem,
  onPointerEnterList,
  onChoose,
  onKeyDown,
}: {
  level: Level
  depth: number
  onOpenSubmenu: (depth: number, item: Entry, from: HTMLElement) => void
  onRestOnItem: (depth: number) => void
  onPointerEnterList: () => void
  onChoose: (id: string) => void
  onKeyDown: (e: KeyboardEvent, depth: number, list: HTMLElement) => void
}): JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  usePlacement(list, level.x, level.y)
  useLayoutEffect(() => {
    enabledItems(list.current)[0]?.focus()
  }, [])
  return (
    <div
      className="context-menu"
      role="menu"
      ref={list}
      onPointerEnter={onPointerEnterList}
      onKeyDown={(e) => {
        if (list.current) onKeyDown(e.nativeEvent, depth, list.current)
      }}
    >
      {level.items.map((item, i) => {
        if ('separator' in item) return <div key={`separator-${i}`} role="separator" />
        const { submenu } = item
        const open = (e: { currentTarget: HTMLElement }): void => {
          onOpenSubmenu(depth, item, e.currentTarget)
        }
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.enabled === false}
            aria-haspopup={submenu ? 'menu' : undefined}
            onClick={
              submenu
                ? open
                : () => {
                    onChoose(item.id)
                  }
            }
            onPointerEnter={
              submenu
                ? open
                : () => {
                    onRestOnItem(depth)
                  }
            }
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

/** A menu with submenus, drawn in the page so it matches MyCal and tests can click it. */
function Menu({ items, close }: { items: ContextMenuItem[]; close: (id: string | null) => void }): JSX.Element {
  const [levels, setLevels] = useState<Level[]>([{ items, x: pointer.x, y: pointer.y }])
  const box = useRef<HTMLDivElement>(null)
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(
    () => (): void => {
      clearTimeout(closing.current)
    },
    [],
  )

  const inside = useCallback((target: Node) => box.current?.contains(target) === true, [])
  // Inside the menu, Escape closes one level at a time (keyDown below stops it here); a press outside closes all.
  const dismiss = useCallback(() => {
    close(null)
  }, [close])
  useDismiss(inside, dismiss)

  const openSubmenu = (depth: number, item: Entry, from: HTMLElement): void => {
    clearTimeout(closing.current)
    const { submenu } = item
    if (!submenu) return
    const rect = from.getBoundingClientRect()
    setLevels((current) => [...current.slice(0, depth + 1), { items: submenu, x: rect.right - 2, y: rect.top - 4 }])
  }
  const restOnItem = (depth: number): void => {
    clearTimeout(closing.current)
    closing.current = setTimeout(() => {
      setLevels((current) => current.slice(0, depth + 1))
    }, SUBMENU_GRACE_MS)
  }

  const keyDown = (e: KeyboardEvent, depth: number, list: HTMLElement): void => {
    const buttons = enabledItems(list)
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    e.stopPropagation()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      buttons[(index + step + buttons.length) % buttons.length]?.focus()
    } else if (e.key === 'ArrowRight' && buttons[index]?.getAttribute('aria-haspopup') === 'menu') {
      buttons[index]?.click()
    } else if ((e.key === 'ArrowLeft' || e.key === 'Escape') && depth > 0) {
      e.preventDefault()
      setLevels((current) => current.slice(0, depth))
    } else if (e.key === 'Escape') {
      close(null)
    }
  }

  return (
    <div ref={box}>
      {levels.map((level, depth) => (
        <MenuList
          // A new submenu replaces the old one at that depth, so it mounts fresh and takes focus.
          key={`${depth}-${level.x}-${level.y}`}
          level={level}
          depth={depth}
          onOpenSubmenu={openSubmenu}
          onRestOnItem={restOnItem}
          onPointerEnterList={() => {
            clearTimeout(closing.current)
          }}
          onChoose={close}
          onKeyDown={keyDown}
        />
      ))}
    </div>
  )
}

/** Resolves with the chosen item's ID, or null when dismissed with Escape or a click elsewhere. */
export async function showMenu(items: ContextMenuItem[]): Promise<string | null> {
  return openPopup<string>((close) => <Menu items={items} close={close} />)
}
