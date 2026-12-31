import { useState, type JSX } from 'react'

import { agendaFor } from '../../src/renderer/agenda'
import { addDays, formatTime } from '../../src/renderer/dates'
import { localDate, slotStart } from '../../src/renderer/editing'
import { isDayFirst, parseDate } from '../../src/renderer/go-to-date'
import { Key } from '../../src/renderer/kit/Chip'
import { Segmented } from '../../src/renderer/kit/Choices'
import { TextField } from '../../src/renderer/kit/Field'
import { Glass } from '../../src/renderer/kit/icons'
import { Agenda } from '../../src/renderer/kit/window/Agenda'
import { MiniMonth } from '../../src/renderer/kit/window/MiniMonth'
import { COLORS, UP_NEXT_NOW, WEEK } from '../../src/renderer/kit/window/story-data'
import { DEFAULT_SETTINGS } from '../../src/renderer/settings'
import { CliPreview } from './CliPreview'

const initialTime = formatTime(UP_NEXT_NOW, true, 'en-GB')
const times = ['09:00', initialTime, '15:45'].map((time) => ({ value: time, label: time }))
const sources = {
  isVisible: () => true,
  orderOf: (id: string) => Object.keys(COLORS).indexOf(id),
  colorOf: (id: string) => COLORS[id] ?? '#7b8494',
}
const nothing = (): undefined => undefined

interface AgendaProps {
  live: boolean
  time: string
  now: Date
  nextTitle: string | undefined
  onTimeChange: (time: string) => void
}

function AgendaPreview({ live, time, now, nextTitle, onTimeChange }: AgendaProps): JSX.Element {
  return (
    <section className="marketing-feature marketing-agenda">
      <h2>See what’s next.</h2>
      <p>
        Keep today’s agenda beside your week. Up next appears 30 minutes before an event, even with the sidebar hidden.
        For calls, it includes a Join button.
      </p>
      {live && (
        <div className="marketing-sample">
          <div className="marketing-time">
            <span>Try a time</span>
            <Segmented label="Preview time" value={time} onChange={onTimeChange} options={times} />
          </div>
          <div aria-live="polite">
            <span className="sr-only">
              At {time}, the next event is {nextTitle}.
            </span>
            {/* The sample meeting link must not open a real call. */}
            <div className="marketing-schedule" inert>
              <Agenda
                events={WEEK}
                now={now}
                settings={{ ...DEFAULT_SETTINGS, sidebarMode: 'agenda' }}
                sources={sources}
                bar={null}
                onOpen={nothing}
                onPreview={nothing}
                blockAction={() => ({ id: 'block', label: 'Block on…', run: nothing })}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function DatePreview({ live }: { live: boolean }): JSX.Element {
  const [query, setQuery] = useState('next Friday')
  const date = parseDate(query, UP_NEXT_NOW, isDayFirst())
  const pick = (day: Date): void => setQuery(localDate(day))
  return (
    <section className="marketing-feature marketing-dates">
      <h2>Jump to a date.</h2>
      <p>
        In MyCal, press <Key>⌘</Key> <Key>K</Key> to open the command menu. Try “tomorrow” or “week 48” here, starting
        from November 20.
      </p>
      {live && (
        <div className="marketing-sample">
          <label className="marketing-search">
            <Glass />
            <TextField
              aria-label="Try a date"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="Enter a date"
              autoComplete="off"
            />
          </label>
          <output>
            {date ? date.toLocaleDateString(undefined, { dateStyle: 'full' }) : 'Try a date like “27 Nov”.'}
          </output>
          <MiniMonth
            month={date ?? UP_NEXT_NOW}
            highlighted={date && { start: date, end: addDays(date, 1) }}
            weekStart={DEFAULT_SETTINGS.weekStart}
            showWeekNumbers
            keyboardGrid
            onMonth={pick}
            onPick={pick}
          />
        </div>
      )}
    </section>
  )
}

export function Showcase({ live }: { live: boolean }): JSX.Element {
  const [time, setTime] = useState(initialTime)
  const now = slotStart(localDate(UP_NEXT_NOW), time)
  const { items, next } = agendaFor(WEEK, now, { ...sources, showDeclined: false })
  return (
    <div className="marketing-features wrap">
      <AgendaPreview live={live} time={time} now={now} nextTitle={next?.title} onTimeChange={setTime} />
      <DatePreview live={live} />
      <CliPreview now={now} events={items} next={next} />
    </div>
  )
}
