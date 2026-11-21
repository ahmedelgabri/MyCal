import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState, type JSX } from 'react'

import { startMs } from '../shared/event-time'
import type { AccountsResult, FeedPreview, MacCalendars } from '../shared/types'
import { openColorPicker } from './ColorPicker'
import { startOfDay } from './dates'
import { errorText } from './errors'
import { GUIDE_URL } from './kit/forms/GoogleForm'
import type { PickGroup } from './kit/forms/welcome/parts'
import {
  FewSettingsStep,
  type Frame,
  GoogleProjectStep,
  GoogleRefusedStep,
  GoogleValuesStep,
  GoogleWaitingStep,
  LinkStep,
  MacAskStep,
  MacRefusedStep,
  PickStep,
  type Source,
  StartStep,
  TipsStep,
} from './kit/forms/welcome/steps'
import { addDays, startOfWeek } from './panning'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'
import { accountsQuery, macAccountName, macCalendarsQuery, type Sources } from './sources'

export interface WelcomeDeps {
  settings: SettingsStore
  sources: Sources
  /** Reads the accounts or the links again and draws what changed. */
  refreshAccounts: () => Promise<void>
  loadFeeds: () => Promise<void>
  /** Draws the calendar again after the calendars on this Mac changed. */
  redraw: () => void
}

type Step =
  | { at: 'start' }
  | { at: 'mac-ask' }
  | { at: 'mac-refused' }
  | { at: 'pick'; groups: PickGroup[]; sub: string; shown: ReadonlySet<string> }
  | { at: 'google-project' }
  | { at: 'google-values'; id: string; secret: string; error?: string }
  | { at: 'google-waiting' }
  | { at: 'google-refused'; answer: string }
  | { at: 'link'; link: string; reading: boolean; found?: FeedPreview; color?: string; wrong?: string }
  | { at: 'settings' }
  | { at: 'tips'; calendars: number; events: number }

/** How many steps each path has, and where each step is on it. The two last steps close every path. */
const PATHS: Record<Source, Step['at'][][]> = {
  mac: [['start'], ['mac-ask', 'mac-refused'], ['pick'], ['settings'], ['tips']],
  google: [
    ['start'],
    ['google-project'],
    ['google-values'],
    ['google-waiting', 'google-refused'],
    ['pick'],
    ['settings'],
    ['tips'],
  ],
  link: [['start'], ['link'], ['settings'], ['tips']],
}

const FEED_COLOR = '#d99a1c'
const NOTHING_TO_UNDO = (): void => {
  // An effect with nothing to undo.
}
const counted = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`

/** "34 events in the next year, the next one on 5 December". */
function foundNote({ events, next }: FeedPreview): string {
  if (next === undefined) return 'No events in the next year.'
  const day = new Date(startMs({ start: next })).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
  return `${counted(events, 'event')} in the next year, the next one on ${day}`
}

const macGroups = (sources: Sources): PickGroup[] => {
  const calendars = sources.client.getQueryData<MacCalendars>(macCalendarsQuery.queryKey)?.calendars ?? []
  return [...new Set(calendars.map((calendar) => calendar.account))].map((account) => {
    const own = calendars.filter((calendar) => calendar.account === account)
    return {
      name: macAccountName(account),
      detail: counted(own.length, 'calendar'),
      calendars: own.map(({ id, title, color }) => ({ id, name: title, color })),
    }
  })
}

const googleGroups = (sources: Sources, accountId: string): PickGroup[] =>
  (sources.client.getQueryData<AccountsResult>(accountsQuery.queryKey)?.accounts ?? [])
    .filter((account) => account.id === accountId)
    .map((account) => ({
      name: account.email,
      detail: 'Google',
      calendars: account.calendars.map(({ id, title }) => ({ id, name: title, color: sources.colorOf(id) })),
    }))

const idsOf = (groups: PickGroup[]): string[] => groups.flatMap((group) => group.calendars.map(({ id }) => id))

/**
 * The first run: where the calendars are, then the steps of that source, then a few settings and what is
 * worth knowing. What a step did stays done when the user leaves before the end.
 */
function WelcomeFlow({ deps, close }: { deps: WelcomeDeps; close: () => void }): JSX.Element {
  const { settings, sources } = deps
  const all = useSelector(settings.state)
  const [source, setSource] = useState<Source>('mac')
  const [step, setStep] = useState<Step>({ at: 'start' })
  // A sign-in or a read that the user left behind must not move the steps when it ends.
  const asked = useRef(0)
  const [now] = useState(() => new Date())

  const path = PATHS[source]
  const frame = (onBack: () => void): Frame => ({
    hour: now.getHours() + now.getMinutes() / 60,
    sky: all.sky,
    at: path.findIndex((places) => places.includes(step.at)) + 1,
    of: path.length,
    onClose: close,
    onBack,
  })
  const toStart = (): void => {
    asked.current += 1
    setStep({ at: 'start' })
  }

  const pick = (groups: PickGroup[], sub: string): void => {
    setStep({ at: 'pick', groups, sub, shown: new Set(idsOf(groups)) })
  }

  async function askMac(request: boolean): Promise<void> {
    const mac = await (request ? window.calendar.requestMacAccess() : window.calendar.macCalendars())
    sources.setMacCalendars(mac)
    deps.redraw()
    if (mac.access !== 'granted') {
      setStep({ at: 'mac-refused' })
      return
    }
    const groups = macGroups(sources)
    pick(groups, `On this Mac, in ${counted(groups.length, 'account')}.`)
  }
  // "MyCal sees the change by itself": the user comes back from System Settings, and the window gets the focus.
  const refused = step.at === 'mac-refused'
  useEffect(() => {
    if (!refused) return NOTHING_TO_UNDO
    const check = (): void => {
      void askMac(false)
    }
    window.addEventListener('focus', check)
    return (): void => {
      window.removeEventListener('focus', check)
    }
    // askMac reads nothing that changes while this step shows, so the effect follows the step alone.
  }, [refused])

  async function signIn(): Promise<void> {
    asked.current += 1
    const mine = asked.current
    setStep({ at: 'google-waiting' })
    try {
      const account = await window.calendar.addAccount('google')
      await deps.refreshAccounts()
      if (mine === asked.current) pick(googleGroups(sources, account.id), `In ${account.email}.`)
    } catch (error) {
      if (mine === asked.current) setStep({ at: 'google-refused', answer: errorText(error) })
    }
  }

  async function startGoogle(): Promise<void> {
    setSource('google')
    // A build with its own Google project, or a project saved before, has nothing to ask for.
    const { source: client } = await window.calendar.googleClient()
    if (client === 'none') setStep({ at: 'google-project' })
    else await signIn()
  }

  async function saveValues(id: string, secret: string): Promise<void> {
    if (id.trim() === '' || secret.trim() === '') {
      setStep({ at: 'google-values', id, secret, error: 'Enter both the client ID and the secret.' })
      return
    }
    await window.calendar.saveGoogleClient({ id: id.trim(), secret: secret.trim() })
    await signIn()
  }

  async function read(link: string): Promise<void> {
    asked.current += 1
    const mine = asked.current
    setStep({ at: 'link', link, reading: true })
    try {
      const found = await window.calendar.previewFeed(link)
      if (mine === asked.current) setStep({ at: 'link', link, reading: false, found })
    } catch (error) {
      if (mine === asked.current) setStep({ at: 'link', link, reading: false, wrong: errorText(error) })
    }
  }

  async function addLink(link: string, color: string | undefined, found: FeedPreview | undefined): Promise<void> {
    // The user sees what a link gives before it is added: the first click reads it, the next one adds it.
    if (!found) {
      await read(link)
      return
    }
    try {
      const feed = await window.calendar.addFeed(link, '')
      if (color !== undefined) await window.calendar.setCalendarColor(feed.id, color)
      await deps.loadFeeds()
      setStep({ at: 'settings' })
    } catch (error) {
      setStep({ at: 'link', link, reading: false, wrong: errorText(error) })
    }
  }

  async function pickColor(anchor: DOMRect, current: string): Promise<void> {
    const color = await openColorPicker(anchor, current)
    if (color !== null) setStep((shown) => (shown.at === 'link' ? { ...shown, color } : shown))
  }

  async function finish(): Promise<void> {
    const week = startOfWeek(startOfDay(new Date()), settings.get().weekStart)
    const { events } = await window.calendar
      .events(week.toISOString(), addDays(week, 7).toISOString())
      .catch(() => ({ events: [] }))
    setStep({
      at: 'tips',
      calendars: sources.calendars().filter(({ sourceId }) => sources.isVisible(sourceId)).length,
      events: events.filter((event) => sources.isVisible(event.sourceId)).length,
    })
  }

  if (step.at === 'start') {
    return (
      <StartStep
        frame={frame(close)}
        onPick={(picked) => {
          if (picked === 'google') void startGoogle()
          else {
            setSource(picked)
            setStep(picked === 'mac' ? { at: 'mac-ask' } : { at: 'link', link: '', reading: false })
          }
        }}
      />
    )
  }
  if (step.at === 'mac-ask') {
    return (
      <MacAskStep
        frame={frame(toStart)}
        onAsk={() => {
          void askMac(true)
        }}
      />
    )
  }
  if (step.at === 'mac-refused') {
    return (
      <MacRefusedStep
        frame={frame(toStart)}
        onOpenSettings={() => {
          void window.calendar.openMacPrivacySettings()
        }}
        onCheck={() => {
          void askMac(false)
        }}
        onOtherWay={toStart}
      />
    )
  }
  if (step.at === 'pick') {
    return (
      <PickStep
        frame={frame(toStart)}
        sub={step.sub}
        groups={step.groups}
        shown={step.shown}
        onToggle={(id) => {
          const shown = new Set(step.shown)
          if (!shown.delete(id)) shown.add(id)
          setStep({ ...step, shown })
        }}
        onShow={() => {
          for (const id of idsOf(step.groups)) if (sources.isVisible(id) !== step.shown.has(id)) sources.toggle(id)
          setStep({ at: 'settings' })
        }}
      />
    )
  }
  if (step.at === 'google-project') {
    return (
      <GoogleProjectStep
        frame={frame(toStart)}
        onGuide={() => {
          window.open(GUIDE_URL)
        }}
        onHaveClient={() => {
          setStep({ at: 'google-values', id: '', secret: '' })
        }}
      />
    )
  }
  if (step.at === 'google-values') {
    return (
      <GoogleValuesStep
        frame={frame(() => {
          setStep({ at: 'google-project' })
        })}
        id={step.id}
        secret={step.secret}
        error={step.error}
        onChange={(change) => {
          setStep({ at: 'google-values', id: step.id, secret: step.secret, ...change })
        }}
        onSave={() => {
          void saveValues(step.id, step.secret)
        }}
      />
    )
  }
  if (step.at === 'google-waiting') {
    return (
      <GoogleWaitingStep
        frame={frame(toStart)}
        onOpenAgain={() => {
          void window.calendar.reopenSignIn()
        }}
      />
    )
  }
  if (step.at === 'google-refused') {
    return (
      <GoogleRefusedStep
        frame={frame(toStart)}
        answer={step.answer}
        onAgain={() => {
          void signIn()
        }}
        onGuide={() => {
          window.open(GUIDE_URL)
        }}
      />
    )
  }
  if (step.at === 'link') {
    return (
      <LinkStep
        frame={frame(toStart)}
        link={step.link}
        reading={step.reading}
        wrong={step.wrong}
        found={
          step.found && {
            title: step.found.title,
            note: foundNote(step.found),
            color: step.color ?? FEED_COLOR,
          }
        }
        onLink={(link) => {
          asked.current += 1
          setStep({ at: 'link', link, reading: false })
        }}
        onColor={(anchor) => {
          void pickColor(anchor, step.color ?? FEED_COLOR)
        }}
        onAdd={() => {
          void addLink(step.link, step.color, step.found)
        }}
      />
    )
  }
  if (step.at === 'settings') {
    return (
      <FewSettingsStep
        frame={frame(toStart)}
        notifications={all.notifications}
        openAtLogin={all.openAtLogin}
        weekStart={all.weekStart}
        onChange={(change) => {
          settings.update(change)
        }}
        onContinue={() => {
          void finish()
        }}
      />
    )
  }
  return (
    <TipsStep
      frame={frame(() => {
        setStep({ at: 'settings' })
      })}
      calendars={step.calendars}
      events={step.events}
      onOpen={close}
    />
  )
}

/** Shows a new user the first run. Resolves when they reach the end or leave it. */
export const openWelcome = async (deps: WelcomeDeps): Promise<void> => {
  await openPopup<true>((close) => (
    <WelcomeFlow
      deps={deps}
      close={() => {
        close(null)
      }}
    />
  ))
}
