import { composeStories } from '@storybook/react-vite'
import { Fragment } from 'react'
import type { JSX, ReactNode } from 'react'

import * as PaletteStories from '../kit/CommandPalette.stories'
import * as FlowStories from '../kit/forms/account-flow/AccountFlow.stories'
import * as FormsStories from '../kit/forms/Forms.stories'
import { Backdrop } from './page'

const Flow = composeStories(FlowStories)
const Forms = composeStories(FormsStories)
const Palette = composeStories(PaletteStories)

interface Step {
  picture: ReactNode
  /** When the step is what the user sees when something goes wrong. */
  wrong?: boolean
}

/** The paths of the account flow, each with the steps on it. */
const PATHS: { name: string; note: string; steps: Step[] }[] = [
  {
    name: 'Start',
    note: 'The same first step for everyone. Its last line copies a prompt for an AI agent, which then guides the setup: the guide that `mycal skill show` prints.',
    steps: [{ picture: <Flow.Start /> }],
  },
  {
    name: 'Google, signed in from MyCal',
    note: 'Four steps, then the two steps at the end.',
    steps: [
      { picture: <Flow.GoogleProject /> },
      { picture: <Flow.GoogleValues /> },
      { picture: <Flow.GoogleWaiting /> },
      { picture: <Flow.GoogleRefused />, wrong: true },
      { picture: <Flow.GoogleCalendars /> },
    ],
  },
  {
    name: 'Direct iCloud',
    note: 'The password is checked before the account is saved.',
    steps: [
      { picture: <Flow.DirectICloud /> },
      { picture: <Flow.CheckingICloud /> },
      { picture: <Flow.ReconnectICloud />, wrong: true },
    ],
  },
  {
    name: 'A calendar from a link',
    note: 'One step, then the two steps at the end.',
    steps: [{ picture: <Flow.Link /> }, { picture: <Flow.LinkIsNoCalendar />, wrong: true }],
  },
  {
    name: 'Calendars on this Mac, going away',
    note: 'The way is dimmed. A click on it, and the start once a day for a user who shows them, give this notice.',
    steps: [{ picture: <Forms.MacCalendarsGoingAway /> }],
  },
  {
    name: 'The end, for every path',
    note: 'Three short steps, at the first run only. Each can be skipped.',
    steps: [{ picture: <Flow.PickALook /> }, { picture: <Flow.AFewSettings /> }, { picture: <Flow.WorthKnowing /> }],
  },
]

export function Welcome(): JSX.Element {
  return (
    <div className="grid grid-cols-2 items-start gap-x-6 gap-y-[22px]">
      {PATHS.map((path, at) => (
        <Fragment key={path.name}>
          <h3
            className={
              at === 0
                ? 'col-span-full text-sm font-semibold'
                : 'col-span-full mt-3.5 -mb-2 border-t border-[color-mix(in_srgb,var(--mc-text)_14%,transparent)] pt-3.5 text-sm font-semibold'
            }
          >
            {path.name} <span className="ml-1.5 font-normal text-(--mc-text-2)">{path.note}</span>
          </h3>
          {path.steps.map((step, i) => (
            <figure key={i} className="m-0 min-w-0">
              <Backdrop className="px-3 py-6 [zoom:0.735]">{step.picture}</Backdrop>
              {step.wrong === true && (
                <figcaption className="mt-2 text-xs font-semibold text-(--mc-bad)">When it goes wrong</figcaption>
              )}
            </figure>
          ))}
        </Fragment>
      ))}
    </div>
  )
}

export function CommandMenus(): JSX.Element {
  return (
    <div className="grid grid-cols-2 items-start gap-6">
      <Backdrop className="px-4 py-9">
        <Palette.NextFriday />
      </Backdrop>
      <Backdrop className="px-4 py-9">
        <Palette.NothingFound />
      </Backdrop>
      <Backdrop className="px-4 py-9">
        <Palette.Settings />
      </Backdrop>
      <Backdrop className="px-4 py-9">
        <Palette.SettingValuesStep />
      </Backdrop>
    </div>
  )
}
