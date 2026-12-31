import { useAtomValue } from '@effect/atom-react'
import { Effect, Match } from 'effect'
import { useState, type JSX } from 'react'

import { SETUP_PROMPT } from '../shared/agent-prompt'
import { startMs } from '../shared/event-time'
import { NO_CALENDAR_ACCESS } from '../shared/messages'
import { counted } from '../shared/text'
import type { CalendarEvent, FeedPreview } from '../shared/types'
import { calendar, type RequestFailed } from './calendar-api'
import { addDays, startOfDay, startOfWeek } from './dates'
import { openColorPicker } from './Dialogs'
import { useScoped, useLatestRun, run } from './dom-effects'
import { FlowDialog, type PickGroup } from './kit/forms/account-flow/parts'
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
} from './kit/forms/account-flow/steps'
import { GUIDE_URL } from './kit/forms/GoogleForm'
import { openPopup } from './popup'
import { registry } from './registry'
import type { SettingsStore } from './settings'
import { accountsAnswer, type Sources } from './sources'

export interface AccountFlowDeps {
  settings: SettingsStore
  sources: Sources
  /** Reads the accounts or the links again and draws what changed. */
  refreshAccounts: Effect.Effect<void, RequestFailed>
  loadFeeds: Effect.Effect<void, RequestFailed>
}

type Step =
  | { at: 'start' }
  | { at: 'pick'; groups: PickGroup[]; sub: string; shown: ReadonlySet<string> }
  | { at: 'google-project' }
  | { at: 'google-values'; id: string; secret: string; error?: string }
  | { at: 'google-waiting' }
  | { at: 'icloud' }
  | { at: 'google-refused'; answer: string }
  | { at: 'link'; link: string; reading: boolean; found?: FeedPreview; name?: string; color?: string; wrong?: string }
  | { at: 'look' }
  | { at: 'settings' }
  | { at: 'tips'; calendars: number; events: number }

type Place = Step['at'][]

/**
 * The steps of a path, for the line that says where the user is. A step that is not needed is not on it:
 * skip Google setup if the project is ready. Only the first run ends with settings and tips.
 */
function pathOf(source: Source, hasClient: boolean, firstRun: boolean): Place[] {
  const own: Record<Source, Place[]> = {
    google: [
      ...(hasClient ? [] : [['google-project'] as Place, ['google-values'] as Place]),
      ['google-waiting', 'google-refused'],
      ['pick'],
    ],
    icloud: [['icloud'], ['pick']],
    link: [['link']],
  }
  return [['start'], ...own[source], ...(firstRun ? [['look'] as Place, ['settings'] as Place, ['tips'] as Place] : [])]
}

const FEED_COLOR = '#d99a1c'

/** "34 events in the next year, the next one on 5 December". */
function foundNote({ events, next }: FeedPreview): string {
  if (next === undefined) return 'No events in the next year.'
  const day = new Date(startMs({ start: next })).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
  return `${counted(events, 'event')} in the next year, the next one on ${day}`
}

const accountGroups = (sources: Sources, accountId: string): PickGroup[] =>
  (registry.get(accountsAnswer)?.accounts ?? [])
    .filter((account) => account.id === accountId)
    .map((account) => ({
      name: account.email,
      detail: account.provider === 'icloud' ? 'iCloud' : 'Google',
      calendars: account.calendars.map(({ id, title }) => ({ id, name: title, color: sources.colorOf(id) })),
    }))

const idsOf = (groups: PickGroup[]): string[] => groups.flatMap((group) => group.calendars.map(({ id }) => id))

/**
 * Adds calendars from a source, step by step: where they are, then the steps of that source. At the first
 * run it greets, and ends with a few settings and what is worth knowing. What a step did stays done when
 * the user leaves before the end.
 */
function Steps({
  deps,
  firstRun,
  start,
  close,
}: {
  deps: AccountFlowDeps
  firstRun: boolean
  start?: 'google'
  close: () => void
}): JSX.Element {
  const { settings, sources } = deps
  // What MyCal has already, so the steps that ask for it are left out.
  const [hasClient, setHasClient] = useState(false)
  const all = useAtomValue(settings.state)
  const [source, setSource] = useState<Source>('google')
  const [step, setStep] = useState<Step>({ at: 'start' })
  // Kept with the step it happened on, so it goes away with that step.
  const [failure, setFailure] = useState<{ on: Step; text: string }>()
  // Only the newest step's work may move the steps: a sign-in or a read the user left behind is interrupted.
  const latest = useLatestRun()
  const [now] = useState(() => new Date())

  const path = pathOf(source, hasClient, firstRun)
  const frame = (onBack: () => void): Frame => ({
    hour: now.getHours() + now.getMinutes() / 60,
    sky: all.sky,
    at: path.findIndex((places) => places.includes(step.at)) + 1,
    of: path.length,
    error: failure?.on === step ? failure.text : undefined,
    onBack,
  })
  const toStart = (): void => {
    latest(Effect.void)
    setStep({ at: 'start' })
  }
  /** Shows a failure on the step it happened on. */
  const failedOn =
    (on: Step) =>
    (error: RequestFailed): Effect.Effect<void> =>
      Effect.sync(() => {
        setFailure({ on, text: error.message })
      })

  /** The calendars are there: the first run goes on to its last steps, and a later visit is done. */
  const added = (): void => {
    if (firstRun) setStep({ at: 'look' })
    else close()
  }

  const pick = (groups: PickGroup[], sub: string): void => {
    // A calendar the user turned off before stays off.
    setStep({ at: 'pick', groups, sub, shown: new Set(idsOf(groups).filter((id) => sources.isVisible(id))) })
  }

  const signIn = Effect.gen(function* () {
    yield* Effect.sync(() => {
      setStep({ at: 'google-waiting' })
    })
    const account = yield* calendar.addAccount('google')
    yield* deps.refreshAccounts
    pick(accountGroups(sources, account.id), `In ${account.email}.`)
  }).pipe(
    Effect.catchTag('RequestFailed', (error) =>
      Effect.sync(() => {
        setStep({ at: 'google-refused', answer: error.message })
      }),
    ),
  )

  function startGoogle(): void {
    latest(
      Effect.gen(function* () {
        // A build with its own Google project, or a project saved before, has nothing to ask for.
        const client = (yield* calendar.googleClient()).source !== 'none'
        setHasClient(client)
        setSource('google')
        if (client) yield* signIn
        else setStep({ at: 'google-project' })
      }).pipe(Effect.catchTag('RequestFailed', failedOn(step))),
    )
  }

  useScoped(
    () =>
      start === 'google'
        ? Effect.sync(() => {
            startGoogle()
          })
        : Effect.void,
    // Once, when the flow opens: `start` does not change while it shows.
    [],
  )

  function saveValues(id: string, secret: string): void {
    if (id.trim() === '' || secret.trim() === '') {
      setStep({ at: 'google-values', id, secret, error: 'Enter both the client ID and the secret.' })
      return
    }
    latest(
      calendar.saveGoogleClient({ id: id.trim(), secret: secret.trim() }).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            Effect.sync(() => {
              setStep({ at: 'google-values', id, secret, error: error.message })
            }),
          onSuccess: () =>
            Effect.sync(() => {
              setHasClient(true)
            }).pipe(Effect.andThen(signIn)),
        }),
      ),
    )
  }

  function read(link: string): void {
    setStep({ at: 'link', link, reading: true })
    latest(
      calendar.previewFeed(link).pipe(
        Effect.match({
          onFailure: (error) => {
            setStep({ at: 'link', link, reading: false, wrong: error.message })
          },
          onSuccess: (found) => {
            setStep({ at: 'link', link, reading: false, found })
          },
        }),
      ),
    )
  }

  function addLink(
    link: string,
    found: FeedPreview | undefined,
    name: string | undefined,
    color: string | undefined,
  ): void {
    // The user sees what a link gives before it is added: the first click reads it, the next one adds it.
    if (!found) {
      read(link)
      return
    }
    latest(
      Effect.gen(function* () {
        // An empty name takes the calendar's own.
        const feed = yield* calendar.addFeed(link, name ?? '')
        if (color !== undefined) yield* calendar.setCalendarColor(feed.id, color)
        yield* deps.loadFeeds
        added()
      }).pipe(
        Effect.catchTag('RequestFailed', (error) =>
          Effect.sync(() => {
            setStep({ at: 'link', link, reading: false, wrong: error.message })
          }),
        ),
      ),
    )
  }

  const pickColor = (anchor: DOMRect, current: string): Effect.Effect<void> =>
    openColorPicker(anchor, current).pipe(
      Effect.flatMap((color) =>
        Effect.sync(() => {
          if (color !== null) setStep((shown) => (shown.at === 'link' ? { ...shown, color } : shown))
        }),
      ),
    )

  function finish(): void {
    const week = startOfWeek(startOfDay(new Date()), settings.get().weekStart)
    latest(
      calendar.events(week.toISOString(), addDays(week, 7).toISOString()).pipe(
        Effect.map((result) => result.events),
        Effect.orElseSucceed((): CalendarEvent[] => []),
        Effect.flatMap((events) =>
          Effect.sync(() => {
            setStep({
              at: 'tips',
              calendars: sources.calendars().filter(({ sourceId }) => sources.isVisible(sourceId)).length,
              events: events.filter((event) => sources.isVisible(event.sourceId)).length,
            })
          }),
        ),
      ),
    )
  }

  if (step.at === 'start') {
    return (
      <StartStep
        frame={frame(close)}
        firstRun={firstRun}
        copyPrompt={calendar.copyText(SETUP_PROMPT)}
        onPick={Match.type<Source>().pipe(
          Match.when('google', startGoogle),
          Match.whenOr('icloud', 'link', (other) => {
            setSource(other)
            setStep(other === 'icloud' ? { at: 'icloud' } : { at: 'link', link: '', reading: false })
          }),
          Match.exhaustive,
        )}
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
          added()
        }}
      />
    )
  }
  if (step.at === 'icloud') {
    return (
      <ICloudStep
        frame={frame(toStart)}
        connect={(email, password) => calendar.connectICloud(email, password)}
        onConnected={(account) => {
          latest(
            deps.refreshAccounts.pipe(
              Effect.tap(() => Effect.sync(() => pick(accountGroups(sources, account.id), `In ${account.email}.`))),
              Effect.catchTag('RequestFailed', failedOn(step)),
            ),
          )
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
          saveValues(step.id, step.secret)
        }}
      />
    )
  }
  if (step.at === 'google-waiting') {
    return (
      <GoogleWaitingStep
        frame={frame(toStart)}
        onOpenAgain={() => {
          run(calendar.reopenSignIn())
        }}
      />
    )
  }
  if (step.at === 'google-refused') {
    return (
      <GoogleRefusedStep
        frame={frame(toStart)}
        answer={step.answer}
        noCalendars={step.answer.includes(NO_CALENDAR_ACCESS)}
        onAgain={() => {
          latest(signIn)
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
            title: step.name ?? step.found.title,
            note: foundNote(step.found),
            color: step.color ?? FEED_COLOR,
          }
        }
        onLink={(link) => {
          latest(Effect.void)
          setStep({ at: 'link', link, reading: false })
        }}
        onName={(name) => {
          setStep({ ...step, name })
        }}
        onColor={(anchor) => {
          run(pickColor(anchor, step.color ?? FEED_COLOR))
        }}
        onAdd={() => {
          addLink(step.link, step.found, step.name, step.color)
        }}
      />
    )
  }
  if (step.at === 'look') {
    return (
      <LookStep
        frame={frame(toStart)}
        theme={all.theme}
        onTheme={(theme) => {
          settings.update({ theme })
        }}
        onContinue={() => {
          setStep({ at: 'settings' })
        }}
      />
    )
  }
  if (step.at === 'settings') {
    return (
      <FewSettingsStep
        frame={frame(() => {
          setStep({ at: 'look' })
        })}
        notifications={all.notifications}
        openAtLogin={all.openAtLogin}
        weekStart={all.weekStart}
        onChange={(change) => {
          settings.update(change)
        }}
        onContinue={() => {
          finish()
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

/**
 * Opens the account flow: for a new user as the first run, later from "Add an account" in the sidebar.
 * Ends when they reach the end or leave it.
 */
export const openAccountFlow = (deps: AccountFlowDeps, firstRun: boolean, start?: 'google'): Effect.Effect<void> =>
  openPopup<true>((close) => {
    const leave = (): void => {
      close(null)
    }
    // One dialog for the whole flow: the steps change in it, and it closes once.
    return (
      <FlowDialog name={firstRun ? 'Welcome to MyCal' : 'Add an account'} onClose={leave}>
        <Steps deps={deps} firstRun={firstRun} start={start} close={leave} />
      </FlowDialog>
    )
  }).pipe(Effect.asVoid)
