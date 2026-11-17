import type { ContextMenuItem } from '../shared/types'

type Entry = Exclude<ContextMenuItem, { separator: true }>

// Menus open where the pointer last was: right-clicks and clicks both land here first.
let pointer = { x: 0, y: 0 }
document.addEventListener(
  'pointerdown',
  (e) => {
    pointer = { x: e.clientX, y: e.clientY }
  },
  true,
)

const SUBMENU_GRACE_MS = 250

const focusable = (el: HTMLElement): HTMLButtonElement[] =>
  [...el.querySelectorAll<HTMLButtonElement>(':scope > [role="menuitem"]')].filter((b) => !b.disabled)

function place(el: HTMLElement, x: number, y: number): void {
  const { width, height } = el.getBoundingClientRect()
  el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`
  el.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`
}

/**
 * A menu drawn in the page, so it looks like the rest of MyCal and tests can click it. Resolves with the
 * chosen item's ID, or null when dismissed with Escape or a click elsewhere.
 */
export async function showMenu(items: ContextMenuItem[]): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>()
  const opened: HTMLElement[] = []
  // Heading for a submenu, the pointer often crosses other items; they close it only if it stays on them.
  let closing: ReturnType<typeof setTimeout> | undefined
  const closeSubmenusAfterPause = (depth: number): void => {
    clearTimeout(closing)
    closing = setTimeout(() => {
      for (const el of opened.splice(depth + 1)) el.remove()
    }, SUBMENU_GRACE_MS)
  }

  const close = (id: string | null): void => {
    clearTimeout(closing)
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', keys, true)
    for (const el of opened) el.remove()
    resolve(id)
  }
  const outside = (e: PointerEvent): void => {
    if (!opened.some((el) => el.contains(e.target as Node))) close(null)
  }

  function open(list: ContextMenuItem[], x: number, y: number, depth: number): HTMLElement {
    for (const el of opened.splice(depth)) el.remove()
    const el = document.createElement('div')
    el.className = 'context-menu'
    el.setAttribute('role', 'menu')
    for (const item of list) {
      if ('separator' in item) {
        const line = document.createElement('div')
        line.setAttribute('role', 'separator')
        el.append(line)
        continue
      }
      el.append(entry(item, depth))
    }
    el.addEventListener('pointerenter', () => {
      clearTimeout(closing)
    })
    document.body.append(el)
    opened.push(el)
    place(el, x, y)
    focusable(el)[0]?.focus()
    return el
  }

  function entry(item: Entry, depth: number): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.textContent = item.label
    button.disabled = item.enabled === false
    const { submenu } = item
    if (submenu) {
      button.setAttribute('aria-haspopup', 'menu')
      const openSub = (): void => {
        clearTimeout(closing)
        const box = button.getBoundingClientRect()
        open(submenu, box.right - 2, box.top - 4, depth + 1)
      }
      button.addEventListener('click', openSub)
      button.addEventListener('pointerenter', openSub)
    } else {
      button.addEventListener('click', () => {
        close(item.id)
      })
      // Resting on a plain item closes a submenu opened from a sibling.
      button.addEventListener('pointerenter', () => {
        closeSubmenusAfterPause(depth)
      })
    }
    return button
  }

  function keys(e: KeyboardEvent): void {
    const menu = opened.at(-1)
    if (!menu) return
    const buttons = focusable(menu)
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (opened.length > 1) {
        opened.pop()?.remove()
        focusable(opened.at(-1) ?? menu)[0]?.focus()
      } else close(null)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      buttons[(index + step + buttons.length) % buttons.length]?.focus()
    } else if (e.key === 'ArrowRight' && buttons[index]?.getAttribute('aria-haspopup') === 'menu') {
      buttons[index]?.click()
    } else if (e.key === 'ArrowLeft' && opened.length > 1) {
      opened.pop()?.remove()
    }
  }

  open(items, pointer.x, pointer.y, 0)
  // After the click that opened the menu, or that click would close it at once.
  setTimeout(() => {
    document.addEventListener('pointerdown', outside, true)
  })
  document.addEventListener('keydown', keys, true)
  return promise
}
