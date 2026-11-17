import { signal } from '@preact/signals'
import { render, type JSX } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

import type { CalendarEvent, InviteResponse } from '../shared/types'
import { formatEventTime } from './dates'
import { Icon, ICONS } from './icons'
import { meetingLink } from './meeting'

const RESPONSE_LABELS: Record<InviteResponse, string> = {
  pending: 'Not answered',
  maybe: 'Maybe',
  declined: 'Declined',
}

const KIND_LABELS = { outOfOffice: 'Out of office', focusTime: 'Focus time' }

export interface SourceLabel {
  calendar: string
  account: string
  color: string
}

/** A button in the popover's footer, such as Edit. */
export interface PopoverAction {
  label: string
  run: () => Promise<void>
}

interface Options {
  describeSource: (sourceId: string) => SourceLabel
  use24Hour: () => boolean
  actions: (event: CalendarEvent) => PopoverAction[]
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

/** Short labels under the calendar name: the event's type, the user's answer, free, read-only. */
function badgesOf(event: CalendarEvent): string[] {
  return [
    event.kind && KIND_LABELS[event.kind],
    event.response && RESPONSE_LABELS[event.response],
    !event.busy && 'Free',
    !event.editable && 'Read-only',
  ].filter((b): b is string => Boolean(b))
}

function Details({ event, options }: { event: CalendarEvent; options: Options }): JSX.Element {
  const source = options.describeSource(event.sourceId)
  const badges = badgesOf(event)
  const blockedOn = [...new Set((event.blocks ?? []).map((b) => options.describeSource(b.sourceId).calendar))]
  const meeting = meetingLink(event)
  const actions = options.actions(event)
  const openIn = filled(event.url) ? appName(event.sourceId) : undefined

  return (
    <>
      <div class="popover-head">
        <span class="popover-swatch" />
        <h2 class="popover-title">{event.title}</h2>
      </div>
      <div class="popover-row popover-time">{formatEventTime(event, { use24Hour: options.use24Hour() })}</div>
      <div class="popover-row popover-muted">
        {source.calendar}
        {source.account && source.account !== source.calendar ? ` · ${source.account}` : ''}
      </div>
      {badges.length > 0 && (
        <div class="popover-row popover-badges">
          {badges.map((b) => (
            <span class="badge" key={b}>
              {b}
            </span>
          ))}
        </div>
      )}
      {event.blockOf ? (
        <div class="popover-row popover-block">
          Blocks time for an event on {options.describeSource(event.blockOf.sourceId).calendar}. It moves with that
          event.
        </div>
      ) : (
        blockedOn.length > 0 && <div class="popover-row popover-block">Blocked on {blockedOn.join(', ')}</div>
      )}
      {meeting && (
        // "Join Zoom" with a camera in Zoom's color, or "Join meeting" for an app MyCal doesn't know.
        <a
          class="popover-join"
          href={meeting.url}
          target="_blank"
          rel="noreferrer"
          style={meeting.app ? { '--meeting': meeting.app.color } : undefined}
        >
          <Icon path={ICONS.video} />
          Join {meeting.app?.name ?? 'meeting'}
        </a>
      )}
      {filled(event.location) && <div class="popover-row popover-location">{event.location}</div>}
      {filled(event.description) && <div class="popover-description">{plainText(event.description)}</div>}
      {(actions.length > 0 || openIn !== undefined) && (
        <div class="popover-footer">
          {actions.map((action) => (
            <button
              type="button"
              class="popover-action"
              key={action.label}
              onClick={() => {
                void action.run()
              }}
            >
              {action.label}
            </button>
          ))}
          {openIn !== undefined && (
            <a class="popover-link" href={event.url} target="_blank" rel="noreferrer">
              Open in {openIn}
            </a>
          )}
        </div>
      )}
    </>
  )
}

export function createEventPopover(options: Options): EventPopover {
  const shown = signal<{ event: CalendarEvent; anchor: DOMRect } | null>(null)
  const close = (): void => {
    shown.value = null
  }

  function Popover(): JSX.Element | null {
    const root = useRef<HTMLDivElement>(null)
    const state = shown.value
    // Beside the event when there is room, otherwise on its other side; always inside the window.
    useLayoutEffect(() => {
      const el = root.current
      if (!el || !state) return
      const { width, height } = el.getBoundingClientRect()
      let left = state.anchor.right + GAP
      if (left + width > window.innerWidth - MARGIN) left = state.anchor.left - GAP - width
      const top = Math.min(Math.max(MARGIN, state.anchor.top), window.innerHeight - MARGIN - height)
      el.style.left = `${Math.max(MARGIN, left)}px`
      el.style.top = `${Math.max(MARGIN, top)}px`
    }, [state])
    if (!state) return null
    return (
      <div
        class="popover"
        role="dialog"
        ref={root}
        style={{ '--ev': options.describeSource(state.event.sourceId).color }}
      >
        <Details event={state.event} options={options} />
      </div>
    )
  }

  const host = document.createElement('div')
  document.body.append(host)
  render(<Popover />, host)

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shown.value) close()
  })
  document.addEventListener('mousedown', (e) => {
    if (shown.value && !host.contains(e.target as Node)) close()
  })

  return {
    open(event, anchor) {
      shown.value = { event, anchor }
    },
    close,
    get current(): CalendarEvent | undefined {
      return shown.value?.event
    },
  }
}
