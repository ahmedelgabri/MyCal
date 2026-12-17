import { Menu as BaseMenu } from '@base-ui/react/menu'
import { useRef } from 'react'
import type { JSX, ReactNode } from 'react'

import type { ContextMenuItem, MenuIcon } from '../../shared/types'
import { Key } from './Chip'
import { cn } from './cn'
import { Bin, CalendarIcon, Camera, Pencil, Plus, Repeat, Tick } from './icons'
import { useLeaving } from './Leaving'
import { STILL, useStage } from './Stage'

const POPUP =
  'mc-appear min-w-44 max-w-(--available-width) rounded-(--mc-r-l) bg-(--mc-surface) p-1 text-(length:--mc-control-text) text-(--mc-text) shadow-(--mc-shadow) outline-none'
const ITEM =
  'flex min-h-7 cursor-default items-center gap-2 rounded-(--mc-r-s) px-2 outline-none select-none data-disabled:opacity-50 data-highlighted:bg-(--mc-hover) data-popup-open:bg-(--mc-hover)'

const ICONS: Record<MenuIcon, JSX.Element> = {
  edit: <Pencil />,
  duplicate: <Repeat />,
  calendar: <CalendarIcon />,
  trash: <Bin />,
  video: <Camera />,
  plus: <Plus />,
}

/** The picture before an item's name. */
function Mark({ icon }: { icon: MenuIcon | undefined }): JSX.Element | null {
  return icon === undefined ? null : <span className="text-current opacity-70 [&_svg]:size-3.5">{ICONS[icon]}</span>
}

function Items({ items, onChoose }: { items: ContextMenuItem[]; onChoose: (id: string) => void }): JSX.Element {
  return (
    <>
      {items.map((item, at) => {
        if ('separator' in item) {
          return <BaseMenu.Separator key={`separator-${at}`} className="-mx-1 my-1 h-px bg-(--mc-line)" />
        }
        if ('heading' in item) {
          return (
            <div
              key={`heading-${item.label}`}
              role="presentation"
              className="px-2 pt-1.5 pb-0.5 text-[11.5px] text-(--mc-text-3)"
            >
              {item.label}
            </div>
          )
        }
        if (item.submenu) {
          return (
            <BaseMenu.SubmenuRoot key={item.id}>
              <BaseMenu.SubmenuTrigger disabled={item.enabled === false} className={ITEM}>
                <Mark icon={item.icon} />
                <span className="flex-1">{item.label}</span>
                <svg viewBox="0 0 16 16" className="size-3.5 text-(--mc-text-2)" aria-hidden>
                  <path d="m6 3.5 4.5 4.5L6 12.5" />
                </svg>
              </BaseMenu.SubmenuTrigger>
              <BaseMenu.Portal>
                <BaseMenu.Positioner className="z-50" sideOffset={2}>
                  <BaseMenu.Popup className={POPUP}>
                    <Items items={item.submenu} onChoose={onChoose} />
                  </BaseMenu.Popup>
                </BaseMenu.Positioner>
              </BaseMenu.Portal>
            </BaseMenu.SubmenuRoot>
          )
        }
        return (
          <BaseMenu.Item
            key={item.id}
            disabled={item.enabled === false}
            className={cn(ITEM, item.danger === true && 'text-(--mc-bad)')}
            onClick={() => {
              onChoose(item.id)
            }}
          >
            <Mark icon={item.icon} />
            <span className="flex-1">{item.label}</span>
            {item.checked === true && <Tick className="size-3.5 stroke-2 text-(--mc-accent)" />}
            {item.keys !== undefined && <Key>{item.keys}</Key>}
          </BaseMenu.Item>
        )
      })}
    </>
  )
}

/**
 * A menu that opens at a point, such as where a right-click landed. `onClose` gets the chosen item's ID,
 * or null when the menu was dismissed with Escape or a click elsewhere.
 */
export function Menu({
  items,
  at,
  onClose,
}: {
  items: ContextMenuItem[]
  at: { x: number; y: number }
  onClose: (id: string | null) => void
}): JSX.Element {
  // A real menu closes after a choice and reports twice. A still stays open for more choices.
  const stage = useStage()
  const closed = useRef(false)
  const finish = (id: string | null): void => {
    if (closed.current || (stage && id === null)) return
    closed.current = stage === null
    onClose(id)
  }
  const { leaving, gone } = useLeaving()
  return (
    <BaseMenu.Root
      open={!leaving}
      modal={stage === null}
      onOpenChangeComplete={(open) => {
        if (!open) gone()
      }}
      onOpenChange={(open) => {
        if (!open) finish(null)
      }}
    >
      <BaseMenu.Portal container={stage ?? undefined}>
        <BaseMenu.Positioner
          anchor={{ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }}
          align="start"
          className={cn('z-50', stage && STILL)}
        >
          <BaseMenu.Popup className={POPUP}>
            <Items items={items} onChoose={finish} />
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}

/** A button that opens a menu under it. `onChoose` gets the chosen item's ID. */
export function MenuButton({
  id,
  label,
  className,
  items,
  onChoose,
  defaultOpen,
  children,
}: {
  id?: string
  /** The name of a button that shows only an icon. */
  label?: string
  className?: string
  items: ContextMenuItem[]
  onChoose: (id: string) => void
  defaultOpen?: boolean
  children: ReactNode
}): JSX.Element {
  return (
    <BaseMenu.Root defaultOpen={defaultOpen}>
      <BaseMenu.Trigger id={id} aria-label={label} className={className}>
        {children}
      </BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner align="start" sideOffset={4} className="z-50">
          <BaseMenu.Popup className={POPUP}>
            <Items items={items} onChoose={onChoose} />
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}
