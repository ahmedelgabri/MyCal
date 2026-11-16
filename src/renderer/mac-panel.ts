import type { MacCalendars, SourceError } from '../shared/types'
import { createColorButton, createSourceToggle } from './source-toggle'

interface Options {
  isVisible(sourceId: string): boolean
  onToggle(sourceId: string): void
  onRequestAccess(): void
  onOpenSettings(): void
  onColor(sourceId: string, anchor: DOMRect): void
}

const button = (text: string, onClick: () => void): HTMLButtonElement => {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'sidebar-action'
  el.textContent = text
  el.addEventListener('click', onClick)
  return el
}

const note = (text: string): HTMLParagraphElement => {
  const el = document.createElement('p')
  el.className = 'sidebar-note'
  el.textContent = text
  return el
}

export function createMacPanel(section: HTMLElement, body: HTMLElement, options: Options) {
  let state: MacCalendars = { access: 'unsupported', calendars: [] }
  let error: string | undefined

  function calendarList(): HTMLElement[] {
    const byAccount = Map.groupBy(state.calendars, (c) => c.account)
    return [...byAccount].map(([account, calendars]) => {
      const group = document.createElement('div')
      const heading = document.createElement('div')
      heading.className = 'calendar-group'
      heading.textContent = account || 'On My Mac'
      const list = document.createElement('ul')
      list.className = 'account-list'
      list.append(
        ...calendars.map((calendar) => {
          const item = document.createElement('li')
          item.className = 'account'
          item.style.setProperty('--ev', calendar.color)
          item.append(
            createSourceToggle({
              label: calendar.title,
              checked: options.isVisible(calendar.id),
              onToggle: () => options.onToggle(calendar.id),
            }),
            createColorButton(calendar.title, (anchor) => options.onColor(calendar.id, anchor)),
          )
          return item
        }),
      )
      group.append(heading, list)
      return group
    })
  }

  function render(): void {
    section.hidden = state.access === 'unsupported'
    switch (state.access) {
      case 'unsupported':
        body.replaceChildren()
        break
      case 'notDetermined':
        body.replaceChildren(button('Connect calendars on this Mac', options.onRequestAccess))
        break
      case 'denied':
      case 'writeOnly':
        body.replaceChildren(
          note('Calendar access is off for this app.'),
          button('Open System Settings', options.onOpenSettings),
        )
        break
      case 'granted':
        body.replaceChildren(...calendarList(), ...(error ? [note(error)] : []))
        break
    }
  }

  return {
    setCalendars(next: MacCalendars): void {
      state = next
      render()
    },
    setErrors(errors: SourceError[]): void {
      error = errors.find((e) => e.sourceId === 'mac')?.message
      render()
    },
    colorOf(sourceId: string): string | undefined {
      return state.calendars.find((c) => c.id === sourceId)?.color
    },
    writableCalendars(): { sourceId: string; label: string; color: string }[] {
      return state.calendars
        .filter((c) => c.writable)
        .map((c) => ({ sourceId: c.id, label: `${c.title} · ${c.account || 'On My Mac'}`, color: c.color }))
    },
    labelOf(sourceId: string): { calendar: string; account: string } | undefined {
      const calendar = state.calendars.find((c) => c.id === sourceId)
      return calendar && { calendar: calendar.title, account: calendar.account || 'On My Mac' }
    },
    render,
  }
}
