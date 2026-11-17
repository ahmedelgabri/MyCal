import type { MacCalendars, SourceError } from '../shared/types'
import { createColorButton, createSourceToggle } from './source-toggle'

interface Options {
  isVisible: (sourceId: string) => boolean
  onToggle: (sourceId: string) => void
  onRequestAccess: () => void
  onOpenSettings: () => void
  onColor: (sourceId: string, anchor: DOMRect) => void
}

export interface MacPanel {
  setCalendars: (next: MacCalendars) => void
  setErrors: (errors: SourceError[]) => void
  colorOf: (sourceId: string) => string | undefined
  writableCalendars: () => { sourceId: string; label: string; color: string }[]
  labelOf: (sourceId: string) => { calendar: string; account: string } | undefined
  render: () => void
}

/** macOS Calendar shows calendars without an account under "On My Mac". */
const accountName = (account: string): string => (account === '' ? 'On My Mac' : account)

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

export function createMacPanel(section: HTMLElement, body: HTMLElement, options: Options): MacPanel {
  let state: MacCalendars = { access: 'unsupported', calendars: [] }
  let error: string | undefined

  function calendarList(): HTMLElement[] {
    const byAccount = Map.groupBy(state.calendars, (c) => c.account)
    return [...byAccount].map(([account, calendars]) => {
      const group = document.createElement('div')
      const heading = document.createElement('div')
      heading.className = 'calendar-group'
      heading.textContent = accountName(account)
      const list = document.createElement('ul')
      list.className = 'account-list'
      list.append(
        ...calendars.map((calendar) => {
          const item = document.createElement('li')
          item.className = 'account'
          // The sidebar's right-click menu finds the calendar by this.
          item.dataset['sourceId'] = calendar.id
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
        body.replaceChildren(...calendarList(), ...(error === undefined ? [] : [note(error)]))
        break
      default: {
        const unhandled: never = state.access
        throw new TypeError(`Unknown calendar access: ${String(unhandled)}`)
      }
    }
  }

  return {
    setCalendars(next) {
      state = next
      render()
    },
    setErrors(errors) {
      error = errors.find((e) => e.sourceId === 'mac')?.message
      render()
    },
    colorOf(sourceId) {
      return state.calendars.find((c) => c.id === sourceId)?.color
    },
    writableCalendars() {
      return state.calendars
        .filter((c) => c.writable)
        .map((c) => ({ sourceId: c.id, label: `${c.title} · ${accountName(c.account)}`, color: c.color }))
    },
    labelOf(sourceId) {
      const calendar = state.calendars.find((c) => c.id === sourceId)
      return calendar && { calendar: calendar.title, account: accountName(calendar.account) }
    },
    render,
  }
}
