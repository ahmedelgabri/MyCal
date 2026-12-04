import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import { useState, type JSX } from 'react'

import { useStoryLook } from '../../../../../.storybook/look'
import { useToolbarTheme } from '../../../../../.storybook/toolbar-theme'
import { FlowDialog, type PickGroup } from './parts'
import {
  FewSettingsStep,
  type Frame,
  GoogleProjectStep,
  GoogleRefusedStep,
  GoogleValuesStep,
  GoogleWaitingStep,
  ICloudStep,
  LinkStep,
  LookStep,
  MacAskStep,
  MacRefusedStep,
  PickStep,
  StartStep,
  TipsStep,
} from './steps'

const nothing = (): undefined => undefined

/** Every step is drawn in the dialog that the flow keeps open from its first step to its last. */
const meta = {
  title: 'Forms/Account flow',
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story): JSX.Element => (
      <FlowDialog name="Welcome to MyCal" onClose={nothing}>
        <Story />
      </FlowDialog>
    ),
  ],
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Where a step is on its path, under the sky and at the hour the toolbar sets. */
function useFrame(step: number, of: number): Frame {
  const { sky, hour } = useStoryLook()
  return { hour, sky, at: step, of, onBack: nothing }
}

/** The first run starts here, with a greeting. */
export const Start: Story = {
  render: (): JSX.Element => (
    <StartStep frame={useFrame(1, 5)} firstRun onPick={nothing} promptCopied={false} onCopyPrompt={nothing} />
  ),
}
/** For the user who turned the sky off, and late in the day. */
export const StartWithoutSky: Story = {
  render: (): JSX.Element => (
    <StartStep
      frame={{ ...useFrame(1, 5), hour: 21, sky: false }}
      firstRun
      onPick={nothing}
      promptCopied={false}
      onCopyPrompt={nothing}
    />
  ),
}

/** Opened from "Add an account" in the sidebar, by someone who has calendars already. */
export const StartForOneMoreAccount: Story = {
  render: (): JSX.Element => (
    <StartStep frame={useFrame(1, 2)} firstRun={false} onPick={nothing} promptCopied={false} onCopyPrompt={nothing} />
  ),
}

export const MacPermission: Story = { render: (): JSX.Element => <MacAskStep frame={useFrame(2, 5)} onAsk={nothing} /> }

export const MacPermissionFailed: Story = {
  render: (): JSX.Element => (
    <MacAskStep frame={{ ...useFrame(2, 5), error: 'EventKit did not answer.' }} onAsk={nothing} />
  ),
}
/** When it goes wrong: macOS said no. */
export const MacRefused: Story = {
  render: (): JSX.Element => (
    <MacRefusedStep frame={useFrame(2, 5)} onOpenSettings={nothing} onCheck={nothing} onOtherWay={nothing} />
  ),
}

const MAC: PickGroup[] = [
  {
    name: 'iCloud',
    detail: '3 calendars',
    calendars: [
      { id: 'home', name: 'Home', color: '#e0523d' },
      { id: 'family', name: 'Family', color: '#8a5cd6' },
      { id: 'birthdays', name: 'Birthdays', color: '#7b8494' },
    ],
  },
  {
    name: 'lena@studio.example',
    detail: '2 calendars',
    calendars: [
      { id: 'work', name: 'Work', color: '#3b78e7' },
      { id: 'offsites', name: 'Team offsites', color: '#1e8e5a' },
    ],
  },
]

function Pick({ groups, sub, step, of }: { groups: PickGroup[]; sub: string; step: number; of: number }): JSX.Element {
  const [shown, setShown] = useState(
    () => new Set(groups.flatMap((group) => group.calendars.map(({ id }) => id)).filter((id) => id !== 'birthdays')),
  )
  return (
    <PickStep
      frame={useFrame(step, of)}
      sub={sub}
      groups={groups}
      shown={shown}
      onToggle={(id) => {
        const next = new Set(shown)
        if (!next.delete(id)) next.add(id)
        setShown(next)
      }}
      onShow={nothing}
    />
  )
}

/** The checks work. */
export const MacCalendars: Story = {
  render: (): JSX.Element => <Pick groups={MAC} sub="On this Mac, in 2 accounts." step={3} of={5} />,
}

const ICLOUD = { id: 'icloud:fixture', email: 'lena@example.test', provider: 'icloud' } as const
const connectICloud = (): Effect.Effect<typeof ICLOUD> => Effect.succeed(ICLOUD)

export const DirectICloud: Story = {
  render: (): JSX.Element => <ICloudStep frame={useFrame(2, 3)} connect={connectICloud} onConnected={nothing} />,
}

export const CheckingICloud: Story = {
  render: (): JSX.Element => (
    <ICloudStep frame={useFrame(2, 3)} connect={connectICloud} onConnected={nothing} initial={{ busy: true }} />
  ),
}

export const ReconnectICloud: Story = {
  render: (): JSX.Element => (
    <ICloudStep
      frame={useFrame(2, 3)}
      reconnect={ICLOUD}
      connect={connectICloud}
      onConnected={nothing}
      initial={{ error: 'iCloud did not accept the app-specific password.' }}
    />
  ),
}

export const GoogleProject: Story = {
  render: (): JSX.Element => <GoogleProjectStep frame={useFrame(2, 7)} onGuide={nothing} onHaveClient={nothing} />,
}
export const GoogleValues: Story = {
  render: (): JSX.Element => (
    <GoogleValuesStep
      frame={useFrame(3, 7)}
      id="482193…apps.googleusercontent.com"
      secret=""
      onChange={nothing}
      onSave={nothing}
    />
  ),
}
/** Saved with the secret still empty. */
export const GoogleValuesNotComplete: Story = {
  render: (): JSX.Element => (
    <GoogleValuesStep
      frame={useFrame(3, 7)}
      id="482193…apps.googleusercontent.com"
      secret=""
      error="Enter both the client ID and the secret."
      onChange={nothing}
      onSave={nothing}
    />
  ),
}
export const GoogleWaiting: Story = {
  render: (): JSX.Element => <GoogleWaitingStep frame={useFrame(4, 7)} onOpenAgain={nothing} />,
}
/** When it goes wrong: Google sent MyCal away. */
export const GoogleRefused: Story = {
  render: (): JSX.Element => (
    <GoogleRefusedStep frame={useFrame(4, 7)} answer="Error 403: access_denied" onAgain={nothing} onGuide={nothing} />
  ),
}
/** When it goes wrong: the box for Calendar was not ticked on Google's page. */
export const GoogleWithoutCalendars: Story = {
  render: (): JSX.Element => (
    <GoogleRefusedStep frame={useFrame(4, 7)} answer="" noCalendars onAgain={nothing} onGuide={nothing} />
  ),
}
export const GoogleCalendars: Story = {
  render: (): JSX.Element => (
    <Pick
      groups={[
        {
          name: 'lena@studio.example',
          detail: 'Google',
          calendars: [
            { id: 'work', name: 'Work', color: '#3b78e7' },
            { id: 'offsites', name: 'Team offsites', color: '#1e8e5a' },
            { id: 'birthdays', name: 'Holidays in the Netherlands', color: '#7b8494' },
          ],
        },
      ]}
      sub="In lena@studio.example."
      step={5}
      of={7}
    />
  ),
}

export const Link: Story = {
  render: (): JSX.Element => (
    <LinkStep
      frame={useFrame(2, 4)}
      link="webcal://calendars.example/holidays/nl.ics"
      found={{
        title: 'Dutch holidays',
        note: '34 events in the next year, the next one on 5 December',
        color: '#d99a1c',
      }}
      onLink={nothing}
      onName={nothing}
      onColor={nothing}
      onAdd={nothing}
    />
  ),
}
export const LinkBeingRead: Story = {
  render: (): JSX.Element => (
    <LinkStep
      frame={useFrame(2, 4)}
      link="webcal://calendars.example/holidays/nl.ics"
      reading
      onLink={nothing}
      onName={nothing}
      onColor={nothing}
      onAdd={nothing}
    />
  ),
}
/** When it goes wrong: the link gives no calendar. */
export const LinkIsNoCalendar: Story = {
  render: (): JSX.Element => (
    <LinkStep
      frame={useFrame(2, 4)}
      link="https://calendars.example/holidays"
      wrong="The link does not give a calendar. A page that asks to sign in is a common reason."
      onLink={nothing}
      onName={nothing}
      onColor={nothing}
      onAdd={nothing}
    />
  ),
}

function Look(): JSX.Element {
  const [theme, setTheme] = useToolbarTheme()
  return <LookStep frame={useFrame(4, 6)} theme={theme} onTheme={setTheme} onContinue={nothing} />
}

/** The first run only. A click changes the theme of the toolbar, as the app changes the window behind. */
export const PickALook: Story = { render: (): JSX.Element => <Look /> }

function Few(): JSX.Element {
  const [values, setValues] = useState({ notifications: true, openAtLogin: false, weekStart: 1 })
  return (
    <FewSettingsStep
      frame={useFrame(4, 5)}
      {...values}
      onChange={(change) => {
        setValues((now) => ({ ...now, ...change }))
      }}
      onContinue={nothing}
    />
  )
}

/** The switches work. */
export const AFewSettings: Story = { render: (): JSX.Element => <Few /> }

export const WorthKnowing: Story = {
  render: (): JSX.Element => <TipsStep frame={useFrame(5, 5)} calendars={4} events={23} onOpen={nothing} />,
}
