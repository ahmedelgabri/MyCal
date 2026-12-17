import type { Effect } from 'effect'
import type { JSX, ReactNode } from 'react'

import { counted } from '../../../../shared/text'
import type { ThemeName } from '../../../settings'
import { Button } from '../../Button'
import { Key } from '../../Chip'
import { Segmented } from '../../Choices'
import { CopyButton } from '../../CopyButton'
import { TextField } from '../../Field'
import { Cloud, Copy, GoogleG, Lines, LinkIcon, Mac, Pencil, Plus } from '../../icons'
import { SettingRow } from '../../SettingRows'
import { Switch } from '../../Switch'
import { ThemePicker } from '../../ThemePicker'
import { Row } from '../FormDialog'
import { ICloudForm, type ICloudFormProps } from '../ICloudForm'
import { MAC_REMOVAL_DAY } from '../MacRemovalNotice'
import {
  CalendarPick,
  greeting,
  Hint,
  Ring,
  type PickGroup,
  type ShellProps,
  StateLine,
  SystemAsk,
  Tips,
  Todo,
  Way,
  WayTag,
  FlowShell,
} from './parts'

/** What every step needs to draw itself: the sky, where it is on its path, and the ways out. */
export type Frame = Pick<ShellProps, 'hour' | 'sky' | 'at' | 'of' | 'error'> & { onBack: () => void }

const frameOf = (
  { onBack, ...frame }: Frame,
  back = 'Back',
): Omit<ShellProps, 'head' | 'sub' | 'title' | 'lead' | 'children'> => ({
  ...frame,
  back: { label: back, run: onBack },
})

export type Source = 'mac' | 'google' | 'icloud' | 'link'

/**
 * The first step: where are the calendars? At the first run it greets; later, opened from the sidebar, it
 * says what it is for.
 */
export function StartStep({
  frame,
  firstRun,
  onPick,
  copyPrompt,
}: {
  frame: Frame
  firstRun: boolean
  onPick: (source: Source) => void
  /** Copies a prompt that lets an AI agent guide the setup. */
  copyPrompt: Effect.Effect<void, unknown>
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame, firstRun ? 'Not now' : 'Cancel')}
      head={firstRun ? greeting(frame.hour) : 'Add an account'}
      sub={firstRun ? 'All your calendars in one quiet window.' : 'From Google, iCloud, or a link.'}
      title="Where are your calendars?"
      lead={firstRun ? 'Pick one to start. You can add the others later.' : 'Pick where the calendars are.'}
    >
      <Way
        glyph={<GoogleG />}
        name="Google, signed in from MyCal"
        note="Needs a Google Cloud project of your own. The setup takes about 10 minutes."
        onPick={() => {
          onPick('google')
        }}
      />
      <Way
        glyph={<Cloud />}
        name="iCloud, with an app-specific password"
        // The second sentence goes with the calendars on this Mac (#233).
        note="Connect directly with an Apple Account and an app-specific password. If you also show the same calendars from this Mac, hide one copy."
        onPick={() => {
          onPick('icloud')
        }}
      />
      <Way
        glyph={<LinkIcon />}
        name="A calendar from a link"
        note="An iCal or webcal link that someone publishes. Read-only."
        onPick={() => {
          onPick('link')
        }}
      />
      <Way
        glyph={<Mac />}
        name="Calendars on this Mac"
        tag={<WayTag>Going away</WayTag>}
        note={`MyCal stops showing calendars from macOS Calendar on ${MAC_REMOVAL_DAY}. Add Google or iCloud instead.`}
        retired
        onPick={() => {
          onPick('mac')
        }}
      />
      <p className="flex items-center justify-between gap-3 text-(--mc-text-2)">
        Setting this up with an AI agent?
        <CopyButton size="s" copy={copyPrompt} copied="Copied. Paste it into your agent.">
          <Copy />
          Copy a prompt for it
        </CopyButton>
      </p>
    </FlowShell>
  )
}

export function ICloudStep({ frame, ...form }: ICloudFormProps & { frame: Frame }): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="iCloud Calendar"
      sub="Direct connection"
      title="Connect directly to iCloud"
      lead="MyCal checks the password by reading one of your calendars before saving it."
    >
      <ICloudForm {...form} />
    </FlowShell>
  )
}

/**
 * Before macOS asks: what it will ask, and which answer MyCal needs.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
export function MacAskStep({ frame, onAsk }: { frame: Frame; onAsk: () => void }): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="One permission"
      sub="macOS guards your calendars. It asks once."
      title="Let MyCal read your calendars"
      lead="macOS asks next. Your events stay on this Mac; MyCal sends them nowhere."
      action={
        <Button look="primary" onClick={onAsk}>
          Ask macOS
        </Button>
      }
    >
      <SystemAsk />
      <Hint>
        Choose <b>Allow Full Access</b>. With less, MyCal can add events but cannot show them.
      </Hint>
    </FlowShell>
  )
}

/**
 * macOS said no, and does not ask a second time: where to put it right.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
export function MacRefusedStep({
  frame,
  onOpenSettings,
  onCheck,
  onOtherWay,
}: {
  frame: Frame
  onOpenSettings: () => void
  onCheck: () => void
  onOtherWay: () => void
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="No access yet"
      sub="This is fixed in one place in macOS."
      title="MyCal cannot see your calendars"
      lead="You chose Don’t Allow, or a rule on this Mac blocks it. macOS does not ask a second time."
      action={
        <Button look="quiet" onClick={onOtherWay}>
          Use another way
        </Button>
      }
    >
      <Todo
        steps={[
          <>
            Open <b>System Settings</b>, then <b>Privacy &amp; Security</b>, then <b>Calendars</b>.
          </>,
          <>
            Find <b>MyCal</b> and choose <b>Full Access</b>.
          </>,
          'Come back here. MyCal sees the change by itself.',
        ]}
      />
      <div className="flex gap-2">
        <Button look="primary" onClick={onOpenSettings}>
          Open System Settings
        </Button>
        <Button onClick={onCheck}>Check again</Button>
      </div>
    </FlowShell>
  )
}

/** The calendars a source gave: which ones to show. */
export function PickStep({
  frame,
  sub,
  groups,
  shown,
  onToggle,
  onShow,
}: {
  frame: Frame
  /** Where they were found, such as "On this Mac, in two accounts." */
  sub: string
  groups: PickGroup[]
  shown: ReadonlySet<string>
  onToggle: (id: string) => void
  onShow: () => void
}): JSX.Element {
  const found = groups.reduce((count, group) => count + group.calendars.length, 0)
  return (
    <FlowShell
      {...frameOf(frame)}
      head={`${counted(found, 'calendar')} found`}
      sub={sub}
      title="Which ones do you want to see?"
      lead="You can change this at any time in the sidebar."
      action={
        <Button look="primary" onClick={onShow}>
          Show {counted(shown.size, 'calendar')}
        </Button>
      }
    >
      <CalendarPick groups={groups} shown={shown} onToggle={onToggle} />
    </FlowShell>
  )
}

/** Google lets an app sign in only through a project: how to get one. */
export function GoogleProjectStep({
  frame,
  onGuide,
  onHaveClient,
}: {
  frame: Frame
  onGuide: () => void
  onHaveClient: () => void
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="A project of your own"
      sub="Google lets an app sign in only through a project."
      title="First, a Google Cloud project"
      lead="It is free and takes about 10 minutes. You do it once."
      action={<Button onClick={onHaveClient}>I have a client ID</Button>}
    >
      <Way
        glyph={<Lines />}
        name="Follow the guide"
        note="Enable the Calendar, People and Admin SDK APIs, then create a desktop client."
        action={
          <Button look="primary" onClick={onGuide}>
            Open
          </Button>
        }
      />
    </FlowShell>
  )
}

/** The two values of the user's Google project. */
export function GoogleValuesStep({
  frame,
  id,
  secret,
  error,
  onChange,
  onSave,
}: {
  frame: Frame
  id: string
  secret: string
  /** Why the values cannot be saved yet. */
  error?: string
  onChange: (change: { id?: string; secret?: string }) => void
  onSave: () => void
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="Two values"
      sub="From the page “Clients” of your project."
      title="Paste what the project gave you"
      lead="Both stay on this Mac, encrypted. MyCal sends them only to Google."
      action={
        <Button look="primary" onClick={onSave}>
          Save and sign in
        </Button>
      }
    >
      <Row label="Client ID">
        <TextField
          aria-label="Client ID"
          autoFocus
          spellCheck={false}
          placeholder="…apps.googleusercontent.com"
          value={id}
          onChange={(e) => {
            onChange({ id: e.currentTarget.value })
          }}
        />
      </Row>
      <Row label="Client secret" error={error}>
        <TextField
          aria-label="Client secret"
          type="password"
          placeholder="Google shows it once, when you make the client"
          value={secret}
          onChange={(e) => {
            onChange({ secret: e.currentTarget.value })
          }}
        />
      </Row>
      <Hint>Lost the secret? In the Google console, add a new one to the same client.</Hint>
    </FlowShell>
  )
}

/** The sign-in goes on in the browser; this step waits for it. */
export function GoogleWaitingStep({ frame, onOpenAgain }: { frame: Frame; onOpenAgain: () => void }): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame, 'Cancel')}
      head="Over to your browser"
      sub="Allow calendar access and read-only access to contacts and Workspace directories."
      title="Finish the sign-in in your browser"
      lead="This window continues by itself when Google is done."
    >
      <StateLine
        mark={<Ring />}
        name="Waiting for Google…"
        note="The page opened in your browser a moment ago."
        action={<Button onClick={onOpenAgain}>Open it again</Button>}
      />
      <Hint>
        If Google says the app is unverified, check that it is your project before you choose <b>Advanced</b>, then{' '}
        <b>Go to MyCal</b>.
      </Hint>
    </FlowShell>
  )
}

/**
 * The sign-in did not end with an account. Google sent MyCal away: its answer, and what most often is
 * behind it. Or, with `noCalendars`, Google signed the user in without the permission for calendars.
 */
export function GoogleRefusedStep({
  frame,
  answer,
  noCalendars = false,
  onAgain,
  onGuide,
}: {
  frame: Frame
  /** What Google or MyCal said, such as "Error 403: access_denied". */
  answer: string
  noCalendars?: boolean
  onAgain: () => void
  onGuide: () => void
}): JSX.Element {
  const words = noCalendars
    ? {
        head: 'One box was empty',
        sub: 'Google signed you in, but without your calendars.',
        title: 'MyCal did not get your calendars',
        lead: 'Google lists what MyCal may do, each with a box. The box for Calendar was not ticked.',
      }
    : {
        head: 'Not signed in',
        sub: 'Google sent MyCal away. The reason is on the right.',
        title: 'Google did not let MyCal in',
        lead: `The answer was “${answer}”.`,
      }
  return (
    <FlowShell {...frameOf(frame)} {...words}>
      <Todo
        steps={
          noCalendars
            ? [
                'Sign in again.',
                <>
                  On Google’s page, tick the box for <b>Calendar</b>, or <b>Select all</b> to include guest suggestions
                  and rooms.
                </>,
                'No such box? Then your organization does not let apps use its calendars; ask its administrator.',
              ]
            : [
                <>
                  The most common reason: your project is in <b>Testing</b>, and this account is not a test user.
                </>,
                <>
                  In the Google console, open <b>Audience</b>. Add your address under <b>Test users</b>, or choose{' '}
                  <b>Publish app</b>.
                </>,
                'Then sign in again.',
              ]
        }
      />
      <div className="flex gap-2">
        <Button look="primary" onClick={onAgain}>
          Sign in again
        </Button>
        <Button onClick={onGuide}>Open the guide</Button>
      </div>
    </FlowShell>
  )
}

/** What a link gave, once MyCal has read it. */
export interface FoundCalendar {
  /** The name the calendar gets in MyCal: the link's own at first, and the user can change it. */
  title: string
  /** Such as "34 events in the next year, the next one on 5 December". */
  note: string
  color: string
}

/** A calendar that someone publishes as a link: paste it, see what it gives, add it. */
export function LinkStep({
  frame,
  link,
  found,
  reading = false,
  wrong,
  onLink,
  onName,
  onColor,
  onAdd,
}: {
  frame: Frame
  link: string
  /** The calendar the link gives; undefined until it was read. */
  found?: FoundCalendar
  /** True while MyCal reads the link. */
  reading?: boolean
  /** What the link gave when it is no calendar. The step then says how to find the right link. */
  wrong?: string
  onLink: (link: string) => void
  /** The user gave the calendar another name. */
  onName: (name: string) => void
  /** A click on "Color", with where the button is. */
  onColor: (anchor: DOMRect) => void
  onAdd: () => void
}): JSX.Element {
  const words =
    wrong === undefined
      ? {
          head: 'Read-only',
          sub: 'MyCal reads the link again every 15 minutes.',
          title: 'Paste the link',
          lead: 'An address that starts with https or webcal and ends in .ics, most of the time.',
        }
      : {
          head: 'Nothing there',
          sub: 'The address answered, but not with a calendar.',
          title: 'That link is not a calendar',
          lead: wrong,
        }
  let state: ReactNode = null
  if (reading)
    state = <StateLine mark={<Ring />} name="Reading the link…" note="This takes a moment for a large calendar." />
  if (found && !reading) {
    state = (
      <StateLine
        mark={<span aria-hidden className="size-3.5 shrink-0 rounded-full" style={{ background: found.color }} />}
        name={found.title}
        note={found.note}
        action={
          <Button
            onClick={(e) => {
              onColor(e.currentTarget.getBoundingClientRect())
            }}
          >
            Color
          </Button>
        }
      />
    )
  }
  return (
    <FlowShell
      {...frameOf(frame)}
      {...words}
      action={
        <Button look="primary" disabled={reading || link.trim() === ''} onClick={onAdd}>
          {wrong === undefined ? (found ? 'Add calendar' : 'Check the link') : 'Try again'}
        </Button>
      }
    >
      <TextField
        aria-label="Link to the calendar"
        aria-invalid={wrong !== undefined}
        autoFocus
        spellCheck={false}
        placeholder="webcal://…"
        value={link}
        onChange={(e) => {
          onLink(e.currentTarget.value)
        }}
      />
      {state}
      {found && (
        <Row label="Name in MyCal">
          <TextField
            aria-label="Name in MyCal"
            value={found.title}
            onChange={(e) => {
              onName(e.currentTarget.value)
            }}
          />
        </Row>
      )}
      {wrong === undefined ? (
        <Hint>Anyone with this link can read the calendar, so MyCal keeps it on this Mac only.</Hint>
      ) : (
        <Hint>
          Look for “Subscribe”, “iCal” or “Export” on that page and copy the address behind it. In Google Calendar it is
          “Secret address in iCal format”.
        </Hint>
      )}
    </FlowShell>
  )
}

/** The first run only: which look MyCal has. It changes behind the dialog at once. */
export function LookStep({
  frame,
  theme,
  onTheme,
  onContinue,
}: {
  frame: Frame
  theme: ThemeName
  onTheme: (theme: ThemeName) => void
  onContinue: () => void
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="Make it yours"
      sub="Four looks. Each has a light and a dark side."
      title="Pick a look"
      lead="It changes at once, behind this window. You can pick another in Settings at any time."
      action={
        <Button look="primary" onClick={onContinue}>
          Continue
        </Button>
      }
    >
      <ThemePicker value={theme} onChange={onTheme} />
    </FlowShell>
  )
}

/** Monday, Sunday or Saturday, as `Date.getDay()` counts them. */
type WeekStart = '1' | '0' | '6'

/** Three choices that most people make once. Each one is in Settings later. */
export function FewSettingsStep({
  frame,
  notifications,
  openAtLogin,
  weekStart,
  onChange,
  onContinue,
}: {
  frame: Frame
  notifications: boolean
  openAtLogin: boolean
  weekStart: number
  onChange: (change: { notifications?: boolean; openAtLogin?: boolean; weekStart?: number }) => void
  onContinue: () => void
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="Almost there"
      sub="Three choices. Each one is in Settings later."
      title="A few things, while you are here"
      lead="Nothing here is needed. Change what you like."
      action={
        <Button look="primary" onClick={onContinue}>
          Continue
        </Button>
      }
    >
      <div className="rounded-(--mc-r-m) bg-(--mc-group) shadow-[inset_0_0_0_1px_var(--mc-group-line)] [&>*+*]:border-t [&>*+*]:border-(--mc-line)">
        <SettingRow name="Notify me before events" hint="macOS asks for permission when you turn it on." asLabel>
          <Switch
            checked={notifications}
            onCheckedChange={(checked) => {
              onChange({ notifications: checked })
            }}
          />
        </SettingRow>
        <SettingRow name="Open at login" hint="MyCal waits in the menu bar, without a window." asLabel>
          <Switch
            checked={openAtLogin}
            onCheckedChange={(checked) => {
              onChange({ openAtLogin: checked })
            }}
          />
        </SettingRow>
        <SettingRow name="Week starts on">
          <Segmented<WeekStart>
            label="Week starts on"
            value={String(weekStart) as WeekStart}
            options={[
              { label: 'Monday', value: '1' },
              { label: 'Sunday', value: '0' },
              { label: 'Saturday', value: '6' },
            ]}
            onChange={(day) => {
              onChange({ weekStart: Number(day) })
            }}
          />
        </SettingRow>
      </div>
    </FlowShell>
  )
}

/** The last step: what is ready, and four things worth knowing. */
export function TipsStep({
  frame,
  calendars,
  events,
  onOpen,
}: {
  frame: Frame
  /** How many calendars are shown, and how many events this week has. */
  calendars: number
  events: number
  onOpen: () => void
}): JSX.Element {
  return (
    <FlowShell
      {...frameOf(frame)}
      head="Your week is ready"
      sub={`${counted(calendars, 'calendar')}, ${counted(events, 'event')} this week.`}
      title="Four things worth knowing"
      lead="The rest you will find on the way."
      action={
        <Button look="primary" onClick={onOpen}>
          Open my calendar
        </Button>
      }
    >
      <Tips
        tips={[
          {
            mark: (
              <>
                <Key>⌘</Key>
                <Key>K</Key>
              </>
            ),
            name: 'The command menu',
            note: 'Go to a date, change the view, look up a person.',
          },
          { mark: <Key>T</Key>, name: 'Back to today', note: 'From anywhere.' },
          { mark: <Pencil />, name: 'Drag on the grid', note: 'To make an event. Drag an event to move it.' },
          { mark: <Plus />, name: 'More accounts', note: 'With the plus in the sidebar, at any time.' },
        ]}
      />
    </FlowShell>
  )
}
