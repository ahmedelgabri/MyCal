import { cn } from 'cn'
import type { CSSProperties, JSX, ReactNode } from 'react'

import { forThePage, ICONS } from '../../../app-icon'
import { AppIcon } from '../../AppIcon'
import { Button } from '../../Button'
import { Dialog } from '../../Dialog'
import { ChevronRight, Info, Tick } from '../../icons'
import { Logo } from '../../window/Logo'
import { Sky } from '../../window/Sky'

/** "Good morning" and the like, for the first thing a new user reads. `hour` runs from 0 to 24. */
export const greeting = (hour: number): string =>
  hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

export interface ShellProps {
  /** The time of day, for the sky. */
  hour: number
  /** False draws the left side plain, for the user who turned the sky off. */
  sky: boolean
  /** The large words on the left, and the line under them. */
  head: string
  sub: string
  title: string
  lead: string
  /** The quiet button at the left of the foot: "Back", "Not now" or "Cancel". */
  back: { label: string; run: () => void }
  /** Which step this is, from 1, and how many the path has. */
  at: number
  of: number
  /** The button at the right of the foot. */
  action?: ReactNode
  /** What went wrong in this step. */
  error?: string
  children: ReactNode
}

/**
 * The dialog of the account flow. It stays open from the first step to the last: a step changes what is
 * in it, so nothing closes and opens again on the way.
 */
export function FlowDialog({
  name,
  onClose,
  children,
}: {
  /** What the dialog is called for a screen reader: "Welcome to MyCal" at the first run, "Add an account" later. */
  name: string
  /** The window's own way out: Escape. */
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <Dialog
      title={name}
      hideTitle
      keepOnClickOutside
      onClose={onClose}
      className="min-h-[470px] w-[780px] max-w-[calc(100%-2rem)] grid-cols-[290px_1fr] gap-0 overflow-hidden p-0"
    >
      {children}
    </Dialog>
  )
}

/**
 * One step of the account flow, inside its dialog: the sky and a few large words on the left, the step on
 * the right, and a foot with the way back, where the user is, and the way on.
 */
export function FlowShell({
  hour,
  sky,
  head,
  sub,
  title,
  lead,
  back,
  at,
  of,
  action,
  error,
  children,
}: ShellProps): JSX.Element {
  return (
    <>
      <div
        className={cn(
          'relative isolate flex flex-col justify-between px-6 pt-[22px] pb-6',
          '[&>.sky]:inset-0 [&>.sky]:-z-20 [&>.sky]:h-auto [&>.sky]:w-auto [&>.sky]:[mask-image:none]',
          // On the sky the mark keeps the icon's colors where the theme has them, and takes the color of the words otherwise.
          '[&_.logo]:[--logo-land:var(--mc-logo-land-on-sky,currentColor)] [&_.logo]:[--logo-sun:var(--mc-logo-sun-on-sky,currentColor)]',
          sky ? ON_SKY : 'bg-(--mc-side) text-(--mc-text)',
        )}
        style={{ '--text': 'currentColor', '--mc-text-2': 'currentColor' } as CSSProperties}
      >
        {sky && <Sky hour={hour} />}
        <Logo />
        <div>
          <p className="mb-1.5 font-(family-name:--mc-display) text-[30px] leading-[1.1] font-(--mc-display-weight) tracking-[-0.015em]">
            {head}
          </p>
          <p className="max-w-[24ch] text-[13.5px] opacity-85">{sub}</p>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 px-[26px] pt-[26px] pb-[18px]">
        <h2 className="font-(family-name:--mc-display) text-lg font-(--mc-display-weight)">{title}</h2>
        <p className="-mt-1 mb-1.5 text-(--mc-text-2)">{lead}</p>
        {children}
        {error !== undefined && (
          <p role="alert" className="text-(--mc-bad)">
            {error}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between pt-2">
          <Button look="quiet" className="-ml-3" onClick={back.run}>
            {back.label}
          </Button>
          <span className="flex gap-[5px]" role="img" aria-label={`Step ${at} of ${of}`}>
            {Array.from({ length: of }, (_step, i) => (
              <i
                key={i}
                className={cn('h-[3px] w-[18px] rounded-[2px]', i < at ? 'bg-(--mc-accent)' : 'bg-(--mc-line)')}
              />
            ))}
          </span>
          {/* Keeps the steps in the middle when there is no button. */}
          {action ?? <span className="w-16" />}
        </div>
      </div>
    </>
  )
}

// Text on the sky is white at every hour; a soft shade at the top and bottom keeps it readable at midday.
const ON_SKY =
  'text-white before:absolute before:inset-0 before:-z-10 before:bg-[linear-gradient(#0a0e2838,transparent_28%,transparent_52%,#0a0e2866)]'

const WAY = 'grid w-full grid-cols-[34px_1fr_auto] items-center gap-x-3 gap-y-0.5 rounded-(--mc-r-m) px-3.5 text-left'

/**
 * One way to go on, as a card: a picture, a name, a line about it. The first way of a step stands out and
 * has its own button; the others are a button as a whole.
 */
export function Way({
  glyph,
  name,
  tag,
  note,
  action,
  onPick,
}: {
  glyph: ReactNode
  name: string
  tag?: ReactNode
  note: string
  /** A button of its own at the right. With it the card stands out as the way most people take. */
  action?: ReactNode
  /** Without `action`: a click anywhere on the card. */
  onPick?: () => void
}): JSX.Element {
  const first = action !== undefined
  const inside = (
    <>
      <span
        className={cn(
          'row-span-2 grid size-[34px] place-items-center rounded-(--mc-r-s) [&_svg]:size-[18px]',
          first ? 'bg-(--mc-accent) text-(--mc-on-accent)' : 'bg-(--mc-field) text-(--mc-text-2)',
        )}
      >
        {glyph}
      </span>
      <b className="flex items-center gap-2 font-semibold">
        {name}
        {tag}
      </b>
      <small className="col-start-2 text-[12.5px] font-normal text-(--mc-text-2)">{note}</small>
      <span className="col-start-3 row-span-2 row-start-1 text-(--mc-text-3) [&>svg]:size-4">
        {action ?? <ChevronRight />}
      </span>
    </>
  )
  return first ? (
    <div className={cn(WAY, 'bg-(--mc-selected) py-4 shadow-[inset_0_0_0_1.5px_var(--mc-accent)]')}>{inside}</div>
  ) : (
    <button
      type="button"
      onClick={onPick}
      className={cn(
        WAY,
        'py-3 shadow-[inset_0_0_0_1px_var(--mc-line)] outline-none hover:bg-(--mc-hover) focus-visible:ring-2 focus-visible:ring-(--mc-ring)',
      )}
    >
      {inside}
    </button>
  )
}

/** A word on a way: "Easiest" stands out, the others are quiet. */
export function WayTag({ good = false, children }: { good?: boolean; children: ReactNode }): JSX.Element {
  return (
    <span
      className={cn(
        'rounded-[9px] px-[7px] py-px text-[11px] font-medium',
        good
          ? 'bg-(--mc-accent) text-(--mc-on-accent)'
          : 'bg-(--mc-field) text-(--mc-text-2) shadow-[inset_0_0_0_1px_var(--mc-line)]',
      )}
    >
      {children}
    </span>
  )
}

/** One thing worth knowing at this step, set apart from what the user has to do. */
export function Hint({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p className="mt-0.5 grid grid-cols-[16px_1fr] gap-2 rounded-(--mc-r-m) bg-(--mc-field) px-[11px] py-[9px] text-[12.5px] text-(--mc-text-2) [&_b]:font-semibold [&_b]:text-(--mc-text) [&>svg]:mt-px [&>svg]:size-4">
      <Info />
      <span>{children}</span>
    </p>
  )
}

/** What to do, in order, when something has to be put right outside MyCal. */
export function Todo({ steps }: { steps: ReactNode[] }): JSX.Element {
  return (
    <ol className="grid gap-[9px] [&_b]:font-semibold">
      {steps.map((step, i) => (
        <li key={i} className="grid grid-cols-[22px_1fr] items-start gap-2.5">
          <span className="grid size-[22px] place-items-center rounded-full bg-(--mc-field) text-[11.5px] font-semibold text-(--mc-text-2) shadow-[inset_0_0_0_1px_var(--mc-line)]">
            {i + 1}
          </span>
          <span className="pt-0.5">{step}</span>
        </li>
      ))}
    </ol>
  )
}

/** A picture of the question macOS asks next, with the answer to give marked. It is not the real question. */
export function SystemAsk(): JSX.Element {
  return (
    <div
      aria-hidden
      className="grid w-[264px] justify-items-center gap-[5px] self-center rounded-2xl bg-(--mc-field) px-4 pt-[18px] pb-3.5 text-center shadow-[0_0_0_1px_var(--mc-line),0_10px_24px_-10px_#00000055]"
    >
      {/* macOS shows the icon inside the app, which is Classic's, for a light or a dark Mac. */}
      <span className="mb-1 grid">
        <AppIcon colors={forThePage(ICONS.classic)} size={48} />
      </span>
      <b className="text-[13px] leading-[1.3]">“MyCal” Would Like Full Access to Your Calendar</b>
      <small className="text-[11.5px] text-(--mc-text-2)">
        MyCal shows your events and saves the changes you make.
      </small>
      <span className="mt-2 grid w-full gap-1.5 text-[12.5px]">
        <span className="rounded-lg bg-[color-mix(in_srgb,var(--mc-text)_9%,transparent)] p-1.5">Don’t Allow</span>
        <span className="rounded-lg bg-[color-mix(in_srgb,var(--mc-text)_9%,transparent)] p-1.5 font-semibold shadow-[0_0_0_2px_var(--mc-accent)]">
          Allow Full Access
        </span>
      </span>
    </div>
  )
}

export interface PickGroup {
  /** The account, such as "iCloud" or a mail address. */
  name: string
  /** Where it is from or how much it holds, such as "Google" or "3 calendars". */
  detail: string
  calendars: { id: string; name: string; color: string }[]
}

/** The calendars found, by account, each with a check in its own color. */
export function CalendarPick({
  groups,
  shown,
  onToggle,
}: {
  groups: PickGroup[]
  /** The IDs of the calendars to show. */
  shown: ReadonlySet<string>
  onToggle: (id: string) => void
}): JSX.Element {
  return (
    <div className="my-0.5 grid max-h-64 gap-px overflow-y-auto">
      {groups.map((group) => (
        <div key={group.name} role="group" aria-label={group.name} className="mt-2 grid gap-px first:mt-0">
          <div className="mb-0.5 flex items-baseline justify-between px-1.5 text-xs font-semibold">
            {group.name}
            <small className="text-[11px] font-normal text-(--mc-text-3)">{group.detail}</small>
          </div>
          {group.calendars.map((calendar) => {
            const on = shown.has(calendar.id)
            return (
              <label
                key={calendar.id}
                className="flex items-center gap-[9px] rounded-(--mc-r-s) px-1.5 py-[5px] hover:bg-(--mc-hover) has-focus-visible:ring-2 has-focus-visible:ring-(--mc-ring)"
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => {
                    onToggle(calendar.id)
                  }}
                />
                <span
                  aria-hidden
                  className="grid size-3.5 shrink-0 place-items-center rounded-(--mc-check-r) text-white"
                  style={on ? { background: calendar.color } : { boxShadow: `inset 0 0 0 1.5px ${calendar.color}` }}
                >
                  {on && <Tick className="size-2.5 stroke-[2.2]" />}
                </span>
                <span className={on ? undefined : 'text-(--mc-text-2)'}>{calendar.name}</span>
              </label>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** A framed line that says what MyCal waits for or what it found, with one thing to do about it. */
export function StateLine({
  mark,
  name,
  note,
  action,
}: {
  /** What stands before the words: a turning ring, or a dot in a calendar's color. */
  mark: ReactNode
  name: string
  note: string
  action?: ReactNode
}): JSX.Element {
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-(--mc-r-m) px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--mc-line)]"
    >
      {mark}
      <div className="min-w-0 flex-1">
        <b className="block truncate font-semibold">{name}</b>
        <small className="block text-[12.5px] text-(--mc-text-2)">{note}</small>
      </div>
      {action}
    </div>
  )
}

/** A ring that turns while MyCal waits for something outside it. It stands still when motion is off. */
export function Ring(): JSX.Element {
  return (
    <span
      aria-hidden
      className="mc-turn size-5 shrink-0 rounded-full border-[2.5px] border-(--mc-line) border-t-(--mc-accent)"
    />
  )
}

/** Things worth knowing, two by two: a key or a picture, a name, and a line. */
export function Tips({ tips }: { tips: { mark: ReactNode; name: string; note: string }[] }): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {tips.map((tip) => (
        <div
          key={tip.name}
          className="grid gap-0.5 rounded-(--mc-r-m) px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--mc-line)]"
        >
          <span className="mb-1 flex h-6 items-center gap-1 text-(--mc-accent) [&_svg]:size-4">{tip.mark}</span>
          <b className="font-semibold">{tip.name}</b>
          <small className="text-[12.5px] text-(--mc-text-2)">{tip.note}</small>
        </div>
      ))}
    </div>
  )
}
