import { composeStories } from '@storybook/react-vite'
import { Effect } from 'effect'
import { useRef } from 'react'
import type { JSX, ReactNode } from 'react'

import { useScoped } from '../dom-effects'
import * as FlowStories from '../kit/forms/account-flow/AccountFlow.stories'
import * as FormsStories from '../kit/forms/Forms.stories'
import type { Steps } from '../kit/overlay-story'
import * as OverlaysStories from '../kit/Overlays.stories'
import * as PickersStories from '../kit/Pickers.stories'
import * as WindowStories from '../kit/window/Window.stories'
import { Backdrop, Figure, Note, StoryLinks } from './page'

const Flow = composeStories(FlowStories)
const Forms = composeStories(FormsStories)
const Overlays = composeStories(OverlaysStories)
const Pickers = composeStories(PickersStories)
const Window = composeStories(WindowStories)

/** The steps that bring a story's overlay to the state it shows, such as a list that is open. */
const stepsOf = (story: { parameters: Record<string, unknown> }): Steps => story.parameters['still'] as Steps

/**
 * Overlays standing on the window, as stills. With `steps`, they run in this picture once the whole of it
 * is in view: an open list scrolls its chosen item into view, which would pull the page down to a
 * picture the reader has not reached.
 */
function Stills({
  steps,
  className,
  children,
}: {
  steps?: Steps
  className?: string
  children: ReactNode
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useScoped(() => {
    const picture = box.current
    if (!picture || !steps) return Effect.void
    const threshold = Math.min(1, window.innerHeight / Math.max(picture.offsetHeight, 1))
    const seen = Effect.callback<null>((resume) => {
      const watch = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting !== true) return
          watch.disconnect()
          resume(Effect.succeed(null))
        },
        { threshold },
      )
      watch.observe(picture)
      return Effect.sync(() => {
        watch.disconnect()
      })
    })
    return seen.pipe(
      Effect.andThen(
        Effect.sync(() => {
          void steps(picture)
        }),
      ),
    )
  }, [steps])
  return (
    <div ref={box} className="min-w-0">
      <Backdrop className={className}>{children}</Backdrop>
    </div>
  )
}

export function EditWithAList(): JSX.Element {
  return (
    <Stills steps={stepsOf(Forms.EditEventWithAListOpen)} className="py-11">
      <Forms.EditEventWithAListOpen />
    </Stills>
  )
}

/** Pictures side by side, two to a row. */
function Grid({ children }: { children: ReactNode }): JSX.Element {
  return <div className="grid grid-cols-2 items-start gap-x-6 gap-y-[30px]">{children}</div>
}

export function EveryForm(): JSX.Element {
  return (
    <div className="grid gap-[22px]">
      <Grid>
        <Figure
          name="New event, every field"
          caption="The type is a switch at the top, shown only where the calendar allows the special types."
        >
          <Stills>
            <Forms.NewEventEveryField />
          </Stills>
        </Figure>
        <Figure
          name="A repeat of your own"
          caption="The extra rows hang under the Repeat list, so it is clear they belong to it. With months, the On row is a list: “On day 23” or “On the fourth Monday”. Ends can be Never, On a date, or After a number of times. The sentence at the bottom summarizes the rule."
        >
          <Stills>
            <Forms.RepeatOfYourOwn />
          </Stills>
        </Figure>
        <Figure
          name="Out of office"
          caption="No “All day” switch: this type always has a start and an end time. Decline can be new invitations, new and existing meetings, or nothing."
        >
          <Stills steps={stepsOf(Forms.OutOfOffice)}>
            <Forms.OutOfOffice />
          </Stills>
        </Figure>
        <Figure
          name="Focus time"
          caption="As out of office, with one more switch. With Decline set to Nothing, the message row goes away. The message returns when meetings are declined."
        >
          <Stills steps={stepsOf(Forms.FocusTime)}>
            <Forms.FocusTime />
          </Stills>
        </Figure>
        <Figure
          name="Working location"
          caption="No title and no description: the event is named after its place. With Home, the name field is not there."
        >
          <Stills steps={stepsOf(Forms.WorkingLocation)}>
            <Forms.WorkingLocation />
          </Stills>
        </Figure>
        <Figure
          name="When a field is wrong"
          caption="Each wrong field has the red line and its message under it, all at the same time. The form stays open and keeps what you typed."
        >
          <Stills steps={stepsOf(Forms.FieldIsWrong)}>
            <Forms.FieldIsWrong />
          </Stills>
        </Figure>
        <Figure
          name="Block time on other calendars"
          caption={
            'One or more at once. A checked calendar shows a switch: Busy, the default, or Details. The event’s own calendar is not listed. A calendar that has a block of it already is listed checked, with its mode; unticked, it says the block goes, and a new mode replaces the block. The button says what will happen: "Block on 2 calendars", "Remove 1 block", or "Save changes" for both; it waits for a change.'
          }
        >
          <Stills>
            <Forms.BlockOnTwo />
          </Stills>
        </Figure>
        <Figure
          name="A calendar from a link"
          caption="Check the link before choosing the name and color. The calendar is read-only."
        >
          <Stills className="py-5 [zoom:0.68]">
            <Flow.PasteLink />
          </Stills>
        </Figure>
        <Figure
          name="Import a file with many events"
          caption="An event that will not be imported is gray and says why at the right. The button counts what it will do."
        >
          <Stills>
            <Forms.ImportManyEvents />
          </Stills>
        </Figure>
        <Figure name="A file with one event" caption="One event is shown as a card, not as a list of one.">
          <Stills>
            <Forms.ImportOneEvent />
          </Stills>
        </Figure>
        <Figure
          name="One field"
          caption="The places that ask for one piece of text use the same small form. The note has room for more than one line; the two names are one line. All three use “Save”."
        >
          <div className="grid gap-3">
            <Stills>
              <Forms.ANote />
            </Stills>
            <Stills>
              <Forms.ZoneName />
            </Stills>
            <Stills>
              <Forms.OneLineOfText />
            </Stills>
          </div>
        </Figure>
        <Figure
          name="Questions"
          caption="Google can send mail or stay silent. iCloud controls its own notifications. A destructive action is red."
        >
          <div className="grid gap-3">
            <Stills>
              <Forms.RecurringEvent />
            </Stills>
            <Stills>
              <Forms.EmailTheGuests />
            </Stills>
            <Stills>
              <Forms.ICloudGuestChange />
            </Stills>
            <Stills>
              <Forms.Discard />
            </Stills>
            <Stills>
              <Forms.Remove />
            </Stills>
          </div>
        </Figure>
      </Grid>
      <Grid>
        <Stills>
          <Forms.ManyBlockDeletes />
        </Stills>
        <Stills>
          <Forms.BlocksOfARemovedAccount />
        </Stills>
      </Grid>
      <StoryLinks
        stories={[
          Forms.ICloudGuests,
          Forms.ICloudRepeatRestriction,
          Forms.PlacesAndRooms,
          Forms.BlockChanges,
          Forms.BlockOnMany,
        ]}
      />
      <Note>
        Drawn in other sections: the Google connection form and the color, guest and time zone pickers (Banners, pickers
        and the Google setup), every Settings control (Settings), and the forms of the first run (Welcome).
      </Note>
    </div>
  )
}

export function SettingsPicture(): JSX.Element {
  return (
    <>
      <Stills className="py-11">
        <Forms.AllSettings />
      </Stills>
      <StoryLinks stories={[Forms.NoAccounts, Forms.AccountErrors, Forms.HomebrewInstall]} />
    </>
  )
}

export function PickersAndSetup(): JSX.Element {
  return (
    <div className="grid gap-6">
      <div className="app is-sidebar-hidden overflow-hidden rounded-xl" style={{ height: 'auto' }}>
        <main className="main">
          <Window.TopBarInAWeek />
          <Overlays.Banners />
        </main>
      </div>
      <Grid>
        <Stills>
          <Pickers.CalendarColor />
        </Stills>
        <Stills steps={stepsOf(Pickers.TimeZoneFound)}>
          <Pickers.TimeZoneFound />
        </Stills>
        <Stills steps={stepsOf(Forms.GuestWhileTyping)}>
          <Forms.GuestWhileTyping />
        </Stills>
        <Stills>
          <Forms.ConnectToGoogle />
        </Stills>
      </Grid>
    </div>
  )
}

export function SmallParts(): JSX.Element {
  return (
    <Grid>
      <Stills>
        <Overlays.MenuAtAPoint />
      </Stills>
      <Stills>
        <Overlays.MutedCalendarMenu />
      </Stills>
      <Stills>
        <Overlays.WorkingLocationMenu />
      </Stills>
      <div className="grid gap-3">
        <Stills>
          <Forms.DeleteRecurringEvent />
        </Stills>
        <Stills>
          <Overlays.Message />
        </Stills>
        <StoryLinks
          stories={[
            Overlays.DefaultCalendarMenu,
            Overlays.FeedMenu,
            Overlays.EmptyTimeMenu,
            Overlays.LocalZoneMenu,
            Overlays.OtherZoneMenu,
          ]}
        />
      </div>
    </Grid>
  )
}
