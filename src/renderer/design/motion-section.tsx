import { composeStories } from '@storybook/react-vite'
import { Effect } from 'effect'
import { useState } from 'react'
import type { JSX, ReactNode } from 'react'

import { listen, useScoped } from '../dom-effects'
import { observer } from '../dom-effects-more'
import { Button } from '../kit/Button'
import { CalendarCheck } from '../kit/CalendarCheck'
import { Segmented } from '../kit/Choices'
import * as DetailsStories from '../kit/EventDetails.stories'
import { Question } from '../kit/forms/FormDialog'
import { LeavingContext } from '../kit/Leaving'
import type { Leaving } from '../kit/Leaving'
import { List } from '../kit/List'
import { Toast, ToastButton } from '../kit/Notice'
import { Still } from '../kit/Stage'
import { Switch } from '../kit/Switch'
import { Backdrop, Figure, Note } from './page'

const Details = composeStories(DetailsStories)

/** How each theme moves, in a few words. */
const FEEL: Record<string, string> = {
  daylight: 'Soft: a thing fades in and rises a little, then stops with no bounce.',
  dial: 'Exact: short and straight, like the hand of a watch. Overlays do not travel.',
  pebble: 'Springy: a thing goes a little too far and comes back. The slowest of the three.',
}

/** What the motion is now, read from the tokens the toolbar's theme, Animations and Feel set on the page. */
function useMotionLine(): string {
  const [line, setLine] = useState('')
  useScoped(() => {
    const root = document.documentElement
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const read = Effect.sync(() => {
      const style = getComputedStyle(root)
      const value = (name: string): number => Number(style.getPropertyValue(name).trim().replace('ms', ''))
      const k = value('--mc-k')
      const ms = (name: string, share = 1): number => Math.round(value(name) * k * share)
      const off = root.dataset['motion'] === 'off' || (root.dataset['motion'] !== 'on' && reduce.matches)
      const mac = `“Reduce motion” is ${reduce.matches ? 'on' : 'off'} on this Mac.`
      const feel = FEEL[root.dataset['theme'] ?? ''] ?? ''
      setLine(
        off
          ? `${mac} Animations are off: a ${ms('--mc-d-in')} ms fade, and no movement.`
          : `${mac} ${feel} Opens in ${ms('--mc-d-in')} ms, closes in ${ms('--mc-d-out')} ms, a switch moves in ${ms('--mc-d-move', 0.5)} ms.`,
      )
    })
    return Effect.all(
      [
        read,
        observer(() => {
          const watch = new MutationObserver(() => {
            Effect.runSync(read)
          })
          watch.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-motion', 'data-feel'] })
          return watch
        }),
        listen(reduce, 'change', () => read),
      ],
      { discard: true },
    )
  }, [])
  return line
}

type Phase = 'closed' | 'open' | 'leaving'

/** An overlay that a click opens and the next click closes, with the time it takes to leave. */
function useOverlay(): { phase: Phase; toggle: () => void; leaving: Leaving } {
  const [phase, setPhase] = useState<Phase>('closed')
  return {
    phase,
    toggle: () => {
      setPhase((now) => (now === 'closed' ? 'open' : 'leaving'))
    },
    leaving: {
      leaving: phase === 'leaving',
      gone: () => {
        setPhase('closed')
      },
    },
  }
}

/** A picture of the window that answers clicks, with what it shows under it. */
function Demo({
  name,
  caption,
  onClick,
  children,
}: {
  name: string
  caption: string
  onClick?: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <Figure name={name} caption={caption}>
      <div className={onClick && 'cursor-pointer select-none'} onClick={onClick}>
        <Backdrop className="block h-[260px] p-0">{children}</Backdrop>
      </div>
    </Figure>
  )
}

const Hint = ({ children }: { children: ReactNode }): JSX.Element => (
  <p className="absolute inset-0 grid place-items-center text-[12.5px] text-(--mc-text-3)">{children}</p>
)

function DetailsDemo(): JSX.Element {
  const { phase, toggle, leaving } = useOverlay()
  return (
    <Demo name="Event details" caption="Grows from the corner of the event you clicked." onClick={toggle}>
      <Button className="absolute top-[18px] left-[18px]">Design review, 14:00</Button>
      {phase !== 'closed' && (
        <Still className="absolute top-[56px] left-[30px]">
          <LeavingContext value={leaving}>
            <Details.Plain />
          </LeavingContext>
        </Still>
      )}
    </Demo>
  )
}

function DialogDemo(): JSX.Element {
  const { phase, toggle, leaving } = useOverlay()
  return (
    <Demo
      name="A dialog"
      caption="The window dims, the dialog comes forward. It leaves faster than it comes."
      onClick={toggle}
    >
      <Hint>The calendar</Hint>
      {phase !== 'closed' && (
        <Still className="absolute inset-0 grid place-items-center">
          <LeavingContext value={leaving}>
            <Question
              title="Discard your changes?"
              answers={[{ label: 'Discard', value: true, look: 'danger' }]}
              onAnswer={() => {
                if (phase === 'open') toggle()
              }}
            />
          </LeavingContext>
        </Still>
      )}
    </Demo>
  )
}

const REPEATS = ['Does not repeat', 'Every day', 'Every week', 'Every month', 'Custom…'].map((label) => ({
  label,
  value: label,
}))

function ListDemo(): JSX.Element {
  const [repeat, setRepeat] = useState('Does not repeat')
  return (
    <Demo name="A list" caption="Opens from its field. The quickest of the overlays, because you open many.">
      <div className="absolute inset-x-7 top-[22px]">
        <List label="Repeat" className="w-full" value={repeat} options={REPEATS} onChange={setRepeat} />
      </div>
    </Demo>
  )
}

const VIEWS = ['Day', 'Week', 'Month'].map((label) => ({ label, value: label }))

function SwitchesDemo(): JSX.Element {
  const [allDay, setAllDay] = useState(true)
  const [shown, setShown] = useState(true)
  const [view, setView] = useState('Week')
  return (
    <Demo name="Switches" caption="Click each one. The answer to a click is always the shortest motion.">
      <div className="absolute inset-0 grid content-center justify-items-start gap-4 px-7">
        <label className="flex items-center gap-2.5">
          <Switch checked={allDay} onCheckedChange={setAllDay} />
          All day
        </label>
        <label className="flex items-center gap-2.5">
          <CalendarCheck
            checked={shown}
            color="#1e8e5a"
            onChange={() => {
              setShown(!shown)
            }}
          />
          Team offsites
        </label>
        <Segmented label="View" value={view} options={VIEWS} onChange={setView} />
      </div>
    </Demo>
  )
}

const MESSAGE_MS = 2400

function MessageDemo(): JSX.Element {
  const [shown, setShown] = useState(false)
  // A message goes by itself after a while.
  useScoped(
    () =>
      Effect.sleep(MESSAGE_MS).pipe(
        Effect.andThen(
          Effect.sync(() => {
            setShown(false)
          }),
        ),
      ),
    [shown],
  )
  return (
    <Demo
      name="A message"
      caption="Comes from the bottom edge and goes by itself."
      onClick={() => {
        setShown(true)
      }}
    >
      <Hint>Click to delete an event</Hint>
      <div className="absolute inset-x-0 bottom-[18px] flex justify-center">
        <Toast visible={shown} action={<ToastButton>Undo</ToastButton>}>
          Deleted “Design review”
        </Toast>
      </div>
    </Demo>
  )
}

export function Motion(): JSX.Element {
  return (
    <div className="grid gap-[18px]">
      <p className="text-[12.5px] text-(--mc-text-2)">{useMotionLine()}</p>
      <div className="grid grid-cols-3 gap-x-5 gap-y-[22px]">
        <DetailsDemo />
        <DialogDemo />
        <ListDemo />
        <SwitchesDemo />
        <MessageDemo />
      </div>
      <Note>
        <b>Follow macOS</b> is the default: with “Reduce motion” on in macOS, nothing travels or grows, and a thing
        appears with a fade of less than a tenth of a second. <b>On</b> animates whatever macOS says; <b>Off</b> never
        animates. <b>Feel</b> has an effect only when animations run: Snappy is about twice as fast and moves half as
        far. Both settings are drawn in Settings, under Appearance, and the toolbar sets them here.
      </Note>
    </div>
  )
}
