import { useState, type JSX } from 'react'

import { eventRow, type TableEvent } from '../../src/cli/format'
import { formatTime } from '../../src/renderer/dates'
import { localDate } from '../../src/renderer/editing'
import { Segmented, type Choice } from '../../src/renderer/kit/Choices'
import { COLORS, LISTED } from '../../src/renderer/kit/window/story-data'
import { startMs, startsIn } from '../../src/shared/event-time'
import type { CalendarEvent } from '../../src/shared/types'
import { CommandLine } from './HomebrewCommand'
import { WindowLights } from './WindowLights'

const calendars = [...LISTED.accounts.flatMap((account) => account.calendars), ...LISTED.mac]
type Example = 'events' | 'next' | 'json'

const options: Choice<Example>[] = [
  { value: 'events', label: 'Today' },
  { value: 'next', label: 'Next' },
  { value: 'json', label: 'JSON' },
]

// The CLI prints local times. The fictional week must read the same before and after hydration.
function localStamp(iso: string): string {
  const date = new Date(iso)
  return `${localDate(date)}T${formatTime(date, true, 'en-GB')}`
}

function tableEvent(event: CalendarEvent): TableEvent {
  return {
    calendar: calendars.find(({ id }) => id === event.sourceId)?.title ?? '',
    calendarColor: COLORS[event.sourceId] ?? '',
    title: event.title,
    start: event.allDay ? event.start : localStamp(event.start),
    end: event.allDay ? event.end : localStamp(event.end),
    allDay: event.allDay,
  }
}

function EventLine({ event, countdown }: { event: CalendarEvent; countdown?: string }): JSX.Element {
  const [calendar, time, title] = eventRow(tableEvent(event))
  return (
    <span className="cli-row">
      <span className="cli-calendar" style={{ color: calendar.color }}>
        <span>{calendar.text}</span>
      </span>{' '}
      <span className="cli-time">{time.text}</span>{' '}
      <span>
        {countdown !== undefined && <span className="cli-countdown">{countdown} </span>}
        {title.text}
      </span>
    </span>
  )
}

interface Props {
  now: Date
  events: CalendarEvent[]
  next: CalendarEvent | undefined
}

export function CliPreview({ now, events, next }: Props): JSX.Element {
  const [choice, setChoice] = useState<Example>('events')
  const upcoming = next && tableEvent(next)
  const args = {
    events: 'events',
    next: 'next',
    json: "next --json | jq '.next | {title, calendar}'",
  }[choice]

  return (
    <section className="marketing-cli" id="cli" aria-labelledby="cli-heading">
      <div>
        <h2 id="cli-heading">Your calendar in Terminal.</h2>
        <p>
          List today’s events, check your next meeting or pipe JSON into a script. The <code>mycal</code> CLI reads your
          calendar without changing it.
        </p>
        <a href="https://github.com/ahmedelgabri/MyCal/blob/main/docs/CLI.md">
          CLI reference <span aria-hidden>↗</span>
        </a>
      </div>
      <div className="cli-demo">
        <div className="marketing-time">
          <Segmented label="CLI example" value={choice} onChange={setChoice} options={options} />
          <span>Fri · {formatTime(now, true, 'en-GB')}</span>
        </div>
        <div className="cli-terminal">
          <div className="cli-title" aria-hidden>
            <WindowLights />
            mycal
          </div>
          <CommandLine command={`mycal ${args}`} label="Copy CLI command">
            <strong>mycal</strong> {args}
          </CommandLine>
          <pre className={choice === 'json' ? undefined : 'cli-table'} role="status" aria-label="Sample output">
            {choice === 'events' && events.map((event) => <EventLine key={event.id} event={event} />)}
            {choice === 'next' && next && (
              <EventLine event={next} countdown={startsIn(startMs(next) - now.getTime())} />
            )}
            {choice === 'json' && JSON.stringify({ title: upcoming?.title, calendar: upcoming?.calendar }, null, 2)}
          </pre>
          <div className="cli-cursor" aria-hidden />
        </div>
      </div>
    </section>
  )
}
