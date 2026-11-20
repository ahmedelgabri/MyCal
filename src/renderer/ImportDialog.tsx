import { useState, type JSX } from 'react'

import type { CalendarChoice, CalendarEvent, ImportedEvent, ImportedSeries, ImportFile } from '../shared/types'
import { Button } from './components/ui/button'
import { DialogFooter } from './components/ui/dialog'
import { RadioGroup, RadioGroupItem } from './components/ui/radio-group'
import { formatEventTime, formatTime } from './dates'
import { calendarOptions, Modal, Row, type Close } from './Dialogs'
import { alreadyOn, canTake, repeatText } from './import-events'
import { ListSelect } from './ListSelect'
import { openPopup } from './popup'

/** What the user chose to import: the events, where to, and which of them get a second copy. */
export interface ImportChoice {
  sourceId: string
  events: ImportedEvent[]
  again: string[]
}

interface Options {
  file: ImportFile
  calendars: CalendarChoice[]
  /** The calendar picked at first. */
  sourceId: string
  /** The events MyCal has in the file's dates, to say which the calendar has already. */
  known: CalendarEvent[]
  use24Hour: boolean
}

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const SHORT_DAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const NAMED_AT_MOST = 3

/** The day of a time as the file gives it: a date for an all-day event, otherwise an instant. */
function dayOf(time: string): Date {
  const [year, month, day] = time.split('-').map(Number) as [number, number, number]
  return time.length === 10 ? new Date(year, month - 1, day) : new Date(time)
}

const times = (count: number): string => (count === 1 ? 'once' : `${count} times`)

/** "17 times, until 28 Jun 2027", or "no end". */
const extentText = ({ count, last }: ImportedSeries): string =>
  count === undefined || last === undefined ? 'no end' : `${times(count)}, until ${DAY.format(dayOf(last))}`

function leftOutText({ skipped, moved }: ImportedSeries): string | null {
  if (skipped.length === 0) return null
  const named = skipped.slice(0, NAMED_AT_MOST).map((start) => SHORT_DAY.format(dayOf(start)))
  const more = skipped.length - named.length
  const days = `Not on ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
  return moved > 0 ? `${days}. ${moved} of these moved to another time.` : days
}

/** A line from the first day of a series to its last; open at the right for a series with no end. */
function SeriesSpan({ event, series }: { event: ImportedEvent; series: ImportedSeries }): JSX.Element {
  const dot = <span className="size-2 shrink-0 rounded-full bg-current" />
  return (
    <div className="flex items-center gap-2 text-muted-foreground" data-testid="series-span">
      <span>{DAY.format(dayOf(event.start))}</span>
      {dot}
      <span className="-mx-2 h-0.5 min-w-8 flex-1 bg-current" />
      {series.last === undefined ? <span>no end</span> : dot}
      {series.last !== undefined && <span>{DAY.format(dayOf(series.last))}</span>}
    </div>
  )
}

/** One event, or one series, in full. */
function EventCard({
  event,
  color,
  use24Hour,
}: {
  event: ImportedEvent
  color: string
  use24Hour: boolean
}): JSX.Element {
  const { series } = event
  const leftOut = series ? leftOutText(series) : null
  return (
    <div className="grid gap-2 border-l-4 pl-3" style={{ borderColor: color }} data-testid="import-event">
      <div>
        <div className="font-medium text-base">{event.title}</div>
        <div className="text-muted-foreground">{formatEventTime(event, { use24Hour })}</div>
      </div>
      {series && (
        <div className="grid gap-1">
          <div>
            ↻ {repeatText(series)} · {series.count === undefined ? 'no end' : times(series.count)}
          </div>
          <SeriesSpan event={event} series={series} />
          {leftOut !== null && <div className="text-muted-foreground">{leftOut}</div>}
        </div>
      )}
      {event.location !== undefined && <div>{event.location}</div>}
      {event.description !== undefined && (
        <div className="line-clamp-4 whitespace-pre-line text-muted-foreground">{event.description}</div>
      )}
      {(event.organizer !== undefined || event.guests > 0) && (
        <div className="text-muted-foreground">
          {[
            event.organizer === undefined ? null : `From ${event.organizer}`,
            event.guests > 0 ? `${event.guests} ${event.guests === 1 ? 'guest' : 'guests'} (not copied)` : null,
          ]
            .filter((part) => part !== null)
            .join(' · ')}
        </div>
      )}
    </div>
  )
}

/** One event as a row of the list: its day, its time and its title; a series with how long it goes on. */
function EventRow({
  event,
  note,
  use24Hour,
}: {
  event: ImportedEvent
  note: string | null
  use24Hour: boolean
}): JSX.Element {
  const start = dayOf(event.start)
  const time = event.allDay
    ? 'all day'
    : `${formatTime(start, use24Hour)} – ${formatTime(new Date(event.end), use24Hour)}`
  return (
    <li className="grid grid-cols-[6.5rem_7rem_1fr] gap-x-3 px-3 py-1.5" data-skipped={note !== null}>
      <span>{SHORT_DAY.format(start)}</span>
      <span className="text-muted-foreground">{time}</span>
      <span className="flex min-w-0 justify-between gap-2">
        <span className="truncate">{event.title}</span>
        {note !== null && <span className="shrink-0 text-muted-foreground">{note}</span>}
      </span>
      {event.series && (
        <span className="col-start-2 col-end-4 text-muted-foreground">
          ↻ {repeatText(event.series)} · {extentText(event.series)}
        </span>
      )}
    </li>
  )
}

function ImportDialog({
  file,
  calendars,
  known,
  use24Hour,
  close,
  ...options
}: Options & { close: Close<ImportChoice> }): JSX.Element {
  const [sourceId, setSourceId] = useState(options.sourceId)
  const [again, setAgain] = useState(false)
  const [only] = file.events
  const one = file.events.length === 1 && only !== undefined

  const fits = file.events.filter((event) => canTake(event, sourceId))
  const there = alreadyOn(fits, known, sourceId)
  const chosen = again ? fits : fits.filter((event) => !there.has(event.uid))
  const noteOf = (event: ImportedEvent): string | null => {
    if (!fits.includes(event)) return 'not for this calendar'
    return there.has(event.uid) ? 'already there' : null
  }
  const first = file.events.at(0)
  const last = file.events.at(-1)
  return (
    <Modal close={close} title={one ? 'Add event' : 'Import events'} className="sm:max-w-xl" form>
      {one ? (
        <EventCard
          event={only}
          color={calendars.find((c) => c.sourceId === sourceId)?.color ?? 'currentColor'}
          use24Hour={use24Hour}
        />
      ) : (
        <>
          <div>
            <div className="font-medium">{file.name}</div>
            {first && last && (
              <div className="text-muted-foreground">
                {file.events.length} events · {DAY.formatRange(dayOf(first.start), dayOf(last.start))}
              </div>
            )}
          </div>
          <ul className="max-h-64 divide-y overflow-y-auto rounded-md border" aria-label="Events in the file">
            {file.events.map((event) => (
              <EventRow key={event.uid} event={event} note={noteOf(event)} use24Hour={use24Hour} />
            ))}
          </ul>
        </>
      )}
      <Row label="Add to">
        <ListSelect
          label="Calendar"
          className="w-full"
          value={sourceId}
          options={calendarOptions(calendars)}
          onChange={setSourceId}
        />
      </Row>
      {fits.length < file.events.length && (
        <p className="text-muted-foreground">
          {file.events.length - fits.length} of these repeat in a way that MyCal cannot write to a calendar on this Mac.
        </p>
      )}
      {there.size > 0 && (
        <div className="grid gap-2">
          <p>
            {one
              ? 'This event is already on this calendar.'
              : `${there.size} of these events ${there.size === 1 ? 'is' : 'are'} already on this calendar.`}
          </p>
          <RadioGroup
            value={again ? 'again' : 'skip'}
            onValueChange={(next) => {
              setAgain(next === 'again')
            }}
          >
            <label className="flex items-center gap-2">
              <RadioGroupItem value="skip" />
              {one ? 'Do not add it again' : 'Skip them'}
            </label>
            <label className="flex items-center gap-2">
              <RadioGroupItem value="again" />
              {one ? 'Add it again' : 'Import them again'}
            </label>
          </RadioGroup>
        </div>
      )}
      <p className="text-muted-foreground">Guests are not copied, and nothing is sent to anyone.</p>
      <DialogFooter>
        <Button variant="outline" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button
          disabled={chosen.length === 0}
          onClick={() => close({ sourceId, events: chosen, again: again ? [...there] : [] })}
        >
          {one ? 'Add to calendar' : `Import ${chosen.length} ${chosen.length === 1 ? 'event' : 'events'}`}
        </Button>
      </DialogFooter>
    </Modal>
  )
}

/** Shows what is in a file and asks where it goes. Resolves with null when the user cancels. */
export async function openImportDialog(options: Options): Promise<ImportChoice | null> {
  return openPopup((close) => <ImportDialog {...options} close={close} />)
}
