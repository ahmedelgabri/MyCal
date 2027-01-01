import { composeStories } from '@storybook/react-vite'
import type { JSX } from 'react'

import { useToolbarTheme } from '../../../.storybook/toolbar-theme'
import * as DetailsStories from '../kit/EventDetails.stories'
import * as NoticeStories from '../kit/window/CalendarNotice.stories'
import { CommandMenus, Welcome } from './flow-sections'
import { EditWithAList, EveryForm, PickersAndSetup, SettingsPicture, SmallParts } from './form-sections'
import { Motion } from './motion-section'
import { Backdrop, Note, Section, StoryLinks } from './page'
import {
  AtTheSameTime,
  EveryKind,
  Layouts,
  MonthView,
  SecondaryCalendars,
  SidebarStates,
  TightPlaces,
  WindowWithEvent,
  YearView,
} from './window-sections'

const Details = composeStories(DetailsStories)
const Notices = composeStories(NoticeStories)

/** What each theme is, as the design directions put it. Classic is the look MyCal had before them. */
const ABOUT = {
  classic: null,
  daylight: (
    <>
      <b>A · Daylight.</b> Cool paper, cobalt for actions, and the warm sun color only for today and now. Schibsted
      Grotesk. Soft corners, events as light tints with a short color bar. The sky is the one loud thing; everything
      else stays quiet.
    </>
  ),
  dial: (
    <>
      <b>B · Dial.</b> The precision of a watch face: hairlines, half-hour ticks, numerals in a serif (Newsreader) for
      the month and the days, Hanken Grotesk for the rest. Tight corners, bottle green for actions, vermilion for now.
    </>
  ),
  pebble: (
    <>
      <b>C · Pebble.</b> The calendar is a raised card on a tinted ground; corners are round and events are solid soft
      fills with no bar. Figtree, one violet accent. The softest of the three, and the one that uses the most space.
    </>
  ),
}

/**
 * The design mockup, drawn with the app's own components and CSS. Every picture is a story of the kit;
 * the toolbar sets the theme, light or dark, the sky, the hour, the sidebar's side and the motion.
 */
export function Mockup(): JSX.Element {
  const [theme] = useToolbarTheme()
  const about = ABOUT[theme]
  return (
    <div className="min-h-screen bg-[light-dark(#d9dbe0,#07080a)] font-(family-name:--mc-font) text-[13px]/[1.45] text-(--mc-text)">
      <div className="mx-auto grid max-w-[1240px] gap-11 px-6 pt-7 pb-20">
        <div>
          <h1 className="text-[15px] font-semibold">MyCal UI reference</h1>
          <p>
            Try calendar changes with sample events. Reload to reset them. Account setup, imports and system prompts are
            snapshots.
          </p>
        </div>
        {about && <Note>{about}</Note>}
        <Section
          title="The window, with an event open"
          lead="The sky behind the logo follows the hour: stars at night, a low warm sun at dawn and in the evening, pale blue at midday. Pick an hour in the toolbar to see a day pass. The grid keeps a neutral ground so calendar colors stay readable."
        >
          <WindowWithEvent />
        </Section>
        <Section
          title="Events at the same time"
          lead="Overlapping events have a thin ring in the background color, so the edges stay clear in any calendar color."
        >
          <AtTheSameTime />
        </Section>
        <Section
          title="Every kind of event"
          lead="The fill says how firm the time is, the edge says what you still have to do, and an icon says what kind of time it is."
        >
          <EveryKind />
        </Section>
        <Section
          title="Secondary calendars"
          lead="Gregorian dates stay in place. The title, mini month and grid show the second calendar alongside them. Switch between day, week and month to compare the labels."
        >
          <SecondaryCalendars />
        </Section>
        <Section
          title="Month view"
          lead="The view with the least room for each event. An event over several days is one bar that runs through the cells; a day with too much says how many more it has."
        >
          <MonthView />
        </Section>
        <Section
          title="Year view"
          lead="Twelve small months. A dot under a day stands for a calendar with something on that day, in that calendar's color, three at most."
        >
          <YearView />
        </Section>
        <Section
          title="Tight places in the time grid"
          lead="Two time zone columns, the shaded time outside working hours, and the line for now over an event."
        >
          <TightPlaces />
        </Section>
        <Section
          title="Agenda, people and sync"
          lead="Up next appears in the 30 minutes before a timed event. Hide the sidebar to move it above the grid. The examples below show saved and temporary calendars, failed reads and sync status."
        >
          <SidebarStates />
        </Section>
        <Section
          title="Other window layouts"
          lead="Where the sky, the window buttons and the controls go when the sidebar moves or hides. Each picture is a whole window, cut off at the bottom."
        >
          <Layouts />
        </Section>
        <Section
          title="Edit event, with a list open"
          lead="One form language for every dialog: the title is the heading, each row starts with an icon in place of a label column, and a list shows the calendar name with its account under it, grouped by account."
        >
          <EditWithAList />
        </Section>
        <Section
          title="Forms and confirmations"
          lead="All the places where MyCal asks you for something. The rules are the same in each: the heading says what the form is for, a row starts with an icon where the meaning is clear and with a word where it is not, a choice between two or three things is a switch you can see whole, and the button at the right says what happens."
        >
          <EveryForm />
        </Section>
        <Section
          title="Welcome and account setup"
          lead="The first step, each connection path with what happens when it goes wrong, and the three steps that end the first run. The sky side keeps one job: it says in a few words where you are."
        >
          <Welcome />
        </Section>
        <Section
          title="Event details and blocks"
          lead="The original names the calendars it blocks. A block explains whether it follows the original and which actions are available."
        >
          <div className="grid grid-cols-2 gap-4">
            <Backdrop>
              <Details.BlockedOn />
            </Backdrop>
            <Backdrop>
              <Details.FollowingBlock />
            </Backdrop>
            <Backdrop>
              <Details.ChangedBlock />
            </Backdrop>
            <Backdrop>
              <Details.RetryBlock />
            </Backdrop>
          </div>
          <StoryLinks
            stories={[Details.PendingWrite, Details.RoomReplies, Details.Invitation, Details.MeetingIdAndPasscode]}
          />
        </Section>
        <Section
          title="Direct iCloud invitations and sync notices"
          lead="The invitation shows who can reply. A sync notice stays visible when an event cannot be read or a change is refused."
        >
          <div className="grid grid-cols-2 gap-4">
            <Backdrop className="col-span-full min-h-64">
              <Details.DirectICloudInvitation />
            </Backdrop>
            <Backdrop>
              <Notices.WriteConflict />
            </Backdrop>
            <Backdrop>
              <Notices.ReadWarning />
            </Backdrop>
          </div>
        </Section>
        <Section
          title="Settings"
          lead="Select a section on the left. Settings that depend on another choice appear when that choice is active. Try Calendar → Secondary calendar → Hijri."
        >
          <SettingsPicture />
        </Section>
        <Section
          title="Command menu: results, nothing found, and settings"
          lead="The box has one size and one place, a fixed distance from the top of the window. With no match it keeps its height and says what to try, so nothing moves while you type. Typing also finds every setting, with its value: a switch changes when picked, a choice lists its values in a second step, and a typed value opens Settings at its row."
        >
          <CommandMenus />
        </Section>
        <Section
          title="Banners, pickers and the Google setup"
          lead="Update and sign-in notices appear above the calendar. The pickers and Google project dialog use the same controls as the app."
        >
          <PickersAndSetup />
        </Section>
        <Section
          title="Small parts: a menu, a question, a message"
          lead="The right-click menu, a confirmation and the message at the bottom of the window use the same surface, radius and spacing as the larger dialogs."
        >
          <SmallParts />
        </Section>
        <Section
          title="Motion"
          lead="Click a picture to play it; click again to close. Change the theme in the toolbar to feel each character. Motion has two jobs only: to show where a thing came from, and to show that your click was taken. Nothing moves by itself."
        >
          <Motion />
        </Section>
      </div>
    </div>
  )
}
