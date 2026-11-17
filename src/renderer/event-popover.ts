import type { CalendarEvent, InviteResponse } from '../shared/types'
import { formatEventTime } from './dates'
import { meetingLink, type MeetingLink } from './meeting'

const RESPONSE_LABELS: Record<InviteResponse, string> = {
  pending: 'Not answered',
  maybe: 'Maybe',
  declined: 'Declined',
}

export interface SourceLabel {
  calendar: string
  account: string
  color: string
}

interface Options {
  describeSource: (sourceId: string) => SourceLabel
  use24Hour: () => boolean
  /** Buttons for the footer; editing actions add themselves here. */
  actions?: (event: CalendarEvent) => HTMLElement[]
}

export interface EventPopover {
  open: (event: CalendarEvent, anchor: DOMRect) => void
  close: () => void
  /** The event whose popover is open, if any. */
  readonly current: CalendarEvent | undefined
}

/** Optional text fields count only when they have content. */
const filled = (text: string | undefined): text is string => text !== undefined && text !== ''

const GAP = 8
const MARGIN = 12

const appName = (sourceId: string): string | undefined =>
  sourceId.startsWith('google:') ? 'Google Calendar' : undefined

/**
 * Google descriptions are HTML from other people. Parsing with DOMParser never
 * runs scripts or loads resources; only the text is kept.
 */
function plainText(html: string): string {
  const withBreaks = html.replaceAll(/<br\s*\/?>/giu, '\n').replaceAll(/<\/(?:p|div|li)>/giu, '\n')
  const text = new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent
  return text.replaceAll(/\n{3,}/gu, '\n\n').trim()
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const VIDEO_ICON =
  'M2.5 5.5A1.5 1.5 0 0 1 4 4h5.5A1.5 1.5 0 0 1 11 5.5v5A1.5 1.5 0 0 1 9.5 12H4a1.5 1.5 0 0 1-1.5-1.5v-5ZM11 7l2.5-1.5v5L11 9'

/** "Join Zoom" with a camera in Zoom's color, or "Join meeting" for an app MyCal doesn't know. */
function joinButton({ url, app }: MeetingLink): HTMLAnchorElement {
  const join = document.createElement('a')
  join.className = 'popover-join'
  join.href = url
  join.target = '_blank'
  if (app) join.style.setProperty('--meeting', app.color)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', VIDEO_ICON)
  svg.append(path)
  join.append(svg, `Join ${app?.name ?? 'meeting'}`)
  return join
}

export function createEventPopover(options: Options): EventPopover {
  const root = el('div', 'popover')
  root.hidden = true
  root.setAttribute('role', 'dialog')
  document.body.append(root)
  let current: CalendarEvent | undefined

  function render(event: CalendarEvent): void {
    const source = options.describeSource(event.sourceId)
    root.style.setProperty('--ev', source.color)

    const head = el('div', 'popover-head')
    head.append(el('span', 'popover-swatch'), el('h2', 'popover-title', event.title))

    const rows: HTMLElement[] = [
      head,
      el('div', 'popover-row popover-time', formatEventTime(event, { use24Hour: options.use24Hour() })),
    ]

    const calendar = el('div', 'popover-row popover-muted', source.calendar)
    if (source.account && source.account !== source.calendar) calendar.textContent += ` · ${source.account}`
    rows.push(calendar)

    const badges = [
      event.response && RESPONSE_LABELS[event.response],
      !event.busy && 'Free',
      !event.editable && 'Read-only',
    ].filter((b): b is string => Boolean(b))
    if (badges.length > 0) {
      const line = el('div', 'popover-row popover-badges')
      line.append(...badges.map((b) => el('span', 'badge', b)))
      rows.push(line)
    }

    if (event.blockOf) {
      const from = options.describeSource(event.blockOf.sourceId)
      rows.push(
        el(
          'div',
          'popover-row popover-block',
          `Blocks time for an event on ${from.calendar}. It moves with that event.`,
        ),
      )
    } else if (event.blocks !== undefined && event.blocks.length > 0) {
      const names = event.blocks.map((b) => options.describeSource(b.sourceId).calendar)
      rows.push(el('div', 'popover-row popover-block', `Blocked on ${[...new Set(names)].join(', ')}`))
    }

    const meeting = meetingLink(event)
    if (meeting) rows.push(joinButton(meeting))
    if (filled(event.location)) rows.push(el('div', 'popover-row popover-location', event.location))
    if (filled(event.description)) rows.push(el('div', 'popover-description', plainText(event.description)))

    const footer = el('div', 'popover-footer')
    footer.append(...(options.actions?.(event) ?? []))
    const name = appName(event.sourceId)
    if (filled(event.url) && name !== undefined) {
      const open = el('a', 'popover-link', `Open in ${name}`)
      open.href = event.url
      open.target = '_blank'
      footer.append(open)
    }
    if (footer.childElementCount > 0) rows.push(footer)

    root.replaceChildren(...rows)
  }

  /** Beside the event when there is room, otherwise on its other side; always inside the window. */
  function place(anchor: DOMRect): void {
    const { width, height } = root.getBoundingClientRect()
    let left = anchor.right + GAP
    if (left + width > window.innerWidth - MARGIN) left = anchor.left - GAP - width
    left = Math.max(MARGIN, left)
    const top = Math.min(Math.max(MARGIN, anchor.top), window.innerHeight - MARGIN - height)
    root.style.left = `${left}px`
    root.style.top = `${Math.max(MARGIN, top)}px`
  }

  function close(): void {
    root.hidden = true
    current = undefined
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current) close()
  })
  document.addEventListener('mousedown', (e) => {
    if (current && !root.contains(e.target as Node)) close()
  })

  return {
    open(event: CalendarEvent, anchor: DOMRect): void {
      current = event
      render(event)
      root.hidden = false
      place(anchor)
    },
    close,
    get current(): CalendarEvent | undefined {
      return current
    },
  }
}
