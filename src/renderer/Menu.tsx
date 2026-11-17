import { useEffect, useRef, type JSX } from 'react'

import type { ContextMenuItem } from '../shared/types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './components/ui'
import { openPopup } from './popup'

// Menus open where the pointer last was: right-clicks and clicks both land here first.
let pointer = { x: 0, y: 0 }
document.addEventListener(
  'pointerdown',
  (e) => {
    pointer = { x: e.clientX, y: e.clientY }
  },
  true,
)

function Items({ items, onChoose }: { items: ContextMenuItem[]; onChoose: (id: string) => void }): JSX.Element {
  return (
    <>
      {items.map((item, i) => {
        if ('separator' in item) return <DropdownMenuSeparator key={`separator-${i}`} />
        if (item.submenu) {
          return (
            <DropdownMenuSub key={item.id}>
              <DropdownMenuSubTrigger disabled={item.enabled === false}>{item.label}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-auto min-w-40">
                <Items items={item.submenu} onChoose={onChoose} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )
        }
        return (
          <DropdownMenuItem
            key={item.id}
            disabled={item.enabled === false}
            onClick={() => {
              onChoose(item.id)
            }}
          >
            {item.label}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}

/** A menu with submenus, drawn in the page so it matches MyCal and tests can click it. */
function Menu({ items, close }: { items: ContextMenuItem[]; close: (id: string | null) => void }): JSX.Element {
  // A menu closes itself after a choice; only the first of the two reports counts.
  const closed = useRef(false)
  const finish = (id: string | null): void => {
    if (closed.current) return
    closed.current = true
    close(id)
  }
  const content = useRef<HTMLDivElement>(null)
  // Opened with the pointer, a menu takes focus itself; MyCal's menus start on their first item, as macOS menus
  // opened from the keyboard do, so the arrow keys and Enter work at once.
  useEffect(() => {
    // One frame later, after the menu has taken focus.
    const frame = requestAnimationFrame(() => {
      content.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus()
    })
    return (): void => {
      cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) finish(null)
      }}
    >
      {/* The menu opens at a point, not from a button: an empty anchor sits where the pointer was. */}
      <DropdownMenuTrigger
        nativeButton={false}
        render={<span aria-hidden="true" style={{ position: 'fixed', left: pointer.x, top: pointer.y }} />}
      />
      <DropdownMenuContent ref={content} className="w-auto min-w-44" sideOffset={0}>
        <Items items={items} onChoose={finish} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Resolves with the chosen item's ID, or null when dismissed with Escape or a click elsewhere. */
export async function showMenu(items: ContextMenuItem[]): Promise<string | null> {
  return openPopup<string>((close) => <Menu items={items} close={close} />)
}
