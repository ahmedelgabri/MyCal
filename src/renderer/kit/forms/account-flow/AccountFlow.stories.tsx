import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import { useState, type JSX } from 'react'
import { expect, waitFor, within } from 'storybook/test'

import { useStoryLook } from '../../../../../.storybook/look'
import { useToolbarTheme } from '../../../../../.storybook/toolbar-theme'
import { ReconnectICloudDialog } from '../ICloudForm'
import { FlowDialog, type PickGroup } from './parts'
import { progress, type Step } from './progress'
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
  PickStep,
  type Source,
  StartStep,
  TipsStep,
} from './steps'

const nothing = (): undefined => undefined

/** Every step is drawn in the dialog that the flow keeps open from its first step to its last. */
const meta = {
  title: 'Forms/Account flow',
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story, { parameters }): JSX.Element =>
      parameters['standalone'] === true ? (
        <Story />
      ) : (
        <FlowDialog name={parameters['additional'] === true ? 'Add an account' : 'Welcome to MyCal'} onClose={nothing}>
          <Story />
        </FlowDialog>
      ),
  ],
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Where a step is on its path, under the sky and at the hour the toolbar sets. */
function useFrame(step: Step['at'], source: Source = 'google', hasClient = false, firstRun = true): Frame {
  const { sky, hour } = useStoryLook()
  return { hour, sky, ...progress(step, source, hasClient, firstRun), onBack: nothing }
}

/** The first run starts here, with a greeting. */
export const Start: Story = {
  render: (): JSX.Element => <StartStep frame={useFrame('start')} firstRun onPick={nothing} copyPrompt={Effect.void} />,
}
/** For the user who turned the sky off, and late in the day. */
export const StartWithoutSky: Story = {
  render: (): JSX.Element => (
    <StartStep
      frame={{ ...useFrame('start'), hour: 21, sky: false }}
      firstRun
      onPick={nothing}
      copyPrompt={Effect.void}
    />
  ),
}

/** Opened from "Add an account" in the sidebar, by someone who has calendars already. */
export const StartForOneMoreAccount: Story = {
  parameters: { additional: true },
  render: (): JSX.Element => (
    <StartStep
      frame={useFrame('start', 'google', false, false)}
      firstRun={false}
      onPick={nothing}
      copyPrompt={Effect.void}
    />
  ),
}

function Pick({ groups, sub, source }: { groups: PickGroup[]; sub: string; source: Source }): JSX.Element {
  const [shown, setShown] = useState(
    () => new Set(groups.flatMap((group) => group.calendars.map(({ id }) => id)).filter((id) => id !== 'birthdays')),
  )
  return (
    <PickStep
      frame={useFrame('pick', source, true)}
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

const ICLOUD = { id: 'icloud:fixture', email: 'lena@example.test', provider: 'icloud' } as const
const connectICloud = (): Effect.Effect<typeof ICLOUD> => Effect.succeed(ICLOUD)

export const DirectICloud: Story = {
  render: (): JSX.Element => (
    <ICloudStep frame={useFrame('icloud', 'icloud')} connect={connectICloud} onConnected={nothing} />
  ),
}

export const CheckingICloud: Story = {
  render: (): JSX.Element => (
    <ICloudStep
      frame={useFrame('icloud', 'icloud')}
      connect={connectICloud}
      onConnected={nothing}
      initial={{ busy: true }}
    />
  ),
}

export const ICloudCalendars: Story = {
  render: (): JSX.Element => (
    <Pick
      source="icloud"
      sub={`In ${ICLOUD.email}.`}
      groups={[
        {
          name: ICLOUD.email,
          detail: 'iCloud',
          calendars: [
            { id: 'home', name: 'Home', color: '#e0523d' },
            { id: 'family', name: 'Family', color: '#8a5cd6' },
          ],
        },
      ]}
    />
  ),
}

export const ReconnectICloud: Story = {
  parameters: { standalone: true },
  play: async ({ canvasElement }) =>
    waitFor(async () =>
      expect(within(canvasElement.ownerDocument.body).getByRole('dialog', { name: 'Reconnect iCloud' })).toBeVisible(),
    ),
  render: (): JSX.Element => (
    <ReconnectICloudDialog
      reconnect={ICLOUD}
      connect={connectICloud}
      close={nothing}
      initial={{ error: 'iCloud did not accept the app-specific password.' }}
    />
  ),
}

export const GoogleProject: Story = {
  render: (): JSX.Element => (
    <GoogleProjectStep frame={useFrame('google-project')} onGuide={nothing} onHaveClient={nothing} />
  ),
}
export const GoogleValues: Story = {
  render: (): JSX.Element => (
    <GoogleValuesStep
      frame={useFrame('google-values')}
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
      frame={useFrame('google-values')}
      id="482193…apps.googleusercontent.com"
      secret=""
      error="Enter both the client ID and the secret."
      onChange={nothing}
      onSave={nothing}
    />
  ),
}
export const GoogleWaiting: Story = {
  render: (): JSX.Element => (
    <GoogleWaitingStep frame={useFrame('google-waiting', 'google', true)} onOpenAgain={nothing} />
  ),
}
/** When it goes wrong: Google sent MyCal away. */
export const GoogleRefused: Story = {
  render: (): JSX.Element => (
    <GoogleRefusedStep
      frame={useFrame('google-refused', 'google', true)}
      answer="Error 403: access_denied"
      onAgain={nothing}
      onGuide={nothing}
    />
  ),
}
/** When it goes wrong: the box for Calendar was not ticked on Google's page. */
export const GoogleWithoutCalendars: Story = {
  render: (): JSX.Element => (
    <GoogleRefusedStep
      frame={useFrame('google-refused', 'google', true)}
      answer=""
      noCalendars
      onAgain={nothing}
      onGuide={nothing}
    />
  ),
}
export const GoogleCalendars: Story = {
  play: async ({ canvasElement }) =>
    waitFor(async () =>
      expect(within(canvasElement.ownerDocument.body).getByRole('img', { name: 'Step 3 of 6' })).toBeVisible(),
    ),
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
      source="google"
    />
  ),
}

const LINK = 'webcal://calendars.example/holidays/nl.ics'
const FOUND = {
  title: 'Dutch holidays',
  note: '34 events in the next year, the next one on 5 December',
  color: '#d99a1c',
}

function LinkPreview({
  initial = '',
  reading = false,
  wrong,
}: {
  initial?: string
  reading?: boolean
  wrong?: string
}): JSX.Element {
  const [link, setLink] = useState(initial)
  const [found, setFound] = useState(initial === LINK && !reading ? FOUND : undefined)
  return (
    <LinkStep
      frame={useFrame('link', 'link')}
      link={link}
      found={found}
      reading={reading}
      wrong={link === initial ? wrong : undefined}
      onLink={(value) => {
        setLink(value)
        setFound(undefined)
      }}
      onName={(title) => setFound({ ...FOUND, title })}
      onColor={nothing}
      onAdd={() => setFound(FOUND)}
    />
  )
}

export const PasteLink: Story = { render: (): JSX.Element => <LinkPreview /> }
export const Link: Story = { render: (): JSX.Element => <LinkPreview initial={LINK} /> }
export const LinkBeingRead: Story = { render: (): JSX.Element => <LinkPreview initial={LINK} reading /> }
export const LinkIsNoCalendar: Story = {
  render: (): JSX.Element => (
    <LinkPreview
      initial="https://calendars.example/holidays"
      wrong="The link does not give a calendar. A page that asks to sign in is a common reason."
    />
  ),
}

function Look(): JSX.Element {
  const [theme, setTheme] = useToolbarTheme()
  return <LookStep frame={useFrame('look', 'google', true)} theme={theme} onTheme={setTheme} onContinue={nothing} />
}

/** The first run only. A click changes the theme of the toolbar, as the app changes the window behind. */
export const PickALook: Story = { render: (): JSX.Element => <Look /> }

function Few(): JSX.Element {
  const [values, setValues] = useState({ notifications: true, openAtLogin: false, weekStart: 1 })
  return (
    <FewSettingsStep
      frame={useFrame('settings', 'google', true)}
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
  render: (): JSX.Element => (
    <TipsStep frame={useFrame('tips', 'google', true)} calendars={4} events={23} onOpen={nothing} />
  ),
}
