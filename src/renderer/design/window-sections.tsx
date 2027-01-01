import { composeStories } from '@storybook/react-vite'
import type { JSX, ReactNode } from 'react'

import { useStoryLook } from '../../../.storybook/look'
import { useToolbarTheme } from '../../../.storybook/toolbar-theme'
import * as CalendarStories from '../kit/window/Calendar.stories'
import * as ListStories from '../kit/window/CalendarList.stories'
import * as WindowStories from '../kit/window/WholeWindow.stories'
import * as PartsStories from '../kit/window/Window.stories'
import { Figure, Frame, StoryLinks } from './page'

const Calendar = composeStories(CalendarStories)
const Window = composeStories(WindowStories)
const Lists = composeStories(ListStories)
const Parts = composeStories(PartsStories)

/** The height a window of the other layouts is cut off at. */
const CUT = 'h-[312px]'
const NARROW_PX = 540

/**
 * A story in a page of its own, with the toolbar's values: for a window whose width is the point, since
 * the app asks the page, not the element, whether the window is narrow.
 */
function OwnPage({ id, width, title }: { id: string; width: number; title: string }): JSX.Element {
  const look = useStoryLook()
  const [theme] = useToolbarTheme()
  const marks = document.documentElement
  const globals = {
    theme,
    scheme: marks.style.colorScheme || 'light dark',
    motion: marks.dataset['motion'] ?? 'on',
    feel: marks.dataset['feel'] ?? 'natural',
    sky: look.sky ? 'on' : 'off',
    hour: String(look.hour),
    sidebar: look.sidebar,
  }
  const query = Object.entries(globals)
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
  return (
    <iframe
      title={title}
      src={`iframe.html?id=${id}&viewMode=story&globals=${encodeURIComponent(query)}`}
      className="block h-[600px] border-0"
      style={{ width }}
    />
  )
}

export function WindowWithEvent(): JSX.Element {
  return (
    <>
      <Frame>
        <Window.EventOpen />
      </Frame>
      <StoryLinks stories={[Window.KitchenSink, Window.SundayWeekStart, Window.CreateEvent]} />
    </>
  )
}

export function AtTheSameTime(): JSX.Element {
  return (
    <Frame>
      <Calendar.AtTheSameTime />
    </Frame>
  )
}

/** The title of a band of "Every kind of event", with what it shows. */
function Band({ title, lead, children }: { title: string; lead: string; children: ReactNode }): JSX.Element {
  return (
    <div className="grid gap-2">
      <p>
        <b className="font-semibold">{title}</b> <span className="ml-1.5 text-(--mc-text-2)">{lead}</span>
      </p>
      <Frame>{children}</Frame>
    </div>
  )
}

export function EveryKind(): JSX.Element {
  return (
    <div className="grid gap-6">
      <Frame>
        <Calendar.EveryKind />
      </Frame>
      <Band
        title="Calendar colors that are hard to read"
        lead="Google and iCloud let people pick any color. The event keeps the hue; the text has one fixed lightness for each theme, and the edge stays in a range that shows on the ground."
      >
        <Calendar.HardColors />
      </Band>
      <Band title="The all-day row" lead="Events of a day or more, and where you work.">
        <Calendar.AllDayRow />
      </Band>
      <StoryLinks stories={[Window.CollapsedAllDay, Window.WorkWeek]} />
    </div>
  )
}

export function SecondaryCalendars(): JSX.Element {
  return (
    <>
      <Frame>
        <Window.HijriWeek />
      </Frame>
      <StoryLinks stories={[Window.HijriDay, Window.HebrewMonth, Window.PersianMonth, Window.ChineseMonth]} />
    </>
  )
}

export function SidebarStates(): JSX.Element {
  return (
    <>
      <Frame>
        <Window.Agenda />
      </Frame>
      <div className="mt-6 flex flex-wrap items-start gap-5">
        <Frame>
          <Lists.People />
        </Frame>
        <Frame>
          <Lists.AccountThatFailed />
        </Frame>
        <Frame>
          <Lists.ICloudWarning />
        </Frame>
        <Frame>
          <Parts.SyncLines />
        </Frame>
      </div>
      <StoryLinks
        stories={[
          Lists.SuggestedPeople,
          Lists.Reconnect,
          Window.AgendaEmpty,
          Window.SidebarPeeking,
          Window.UpdateReady,
        ]}
      />
    </>
  )
}

export function MonthView(): JSX.Element {
  return (
    <Frame>
      <Calendar.Month />
    </Frame>
  )
}

export function YearView(): JSX.Element {
  return (
    <>
      <Frame>
        <Calendar.Year />
      </Frame>
      <StoryLinks stories={[Window.HijriYear, Window.PersianYear]} />
    </>
  )
}

export function TightPlaces(): JSX.Element {
  return (
    <Frame>
      <Calendar.TightPlaces />
    </Frame>
  )
}

export function Layouts(): JSX.Element {
  return (
    <div className="grid gap-[26px]">
      <Figure
        name="Sidebar hidden"
        caption="The mark stays, next to the window buttons, and the sky moves to that corner of the top bar. In Pebble the sky stays where it always is: across the window, behind the card."
      >
        <Frame className={CUT}>
          <Window.SidebarHidden />
        </Frame>
      </Figure>
      <Figure
        name="Sidebar on the left"
        caption="The default is on the right. With the sidebar on the left, the sky and the mark follow it."
      >
        <Frame className={CUT}>
          <Window.SidebarLeft />
        </Frame>
      </Figure>
      <Figure
        name="Narrow window"
        caption="At this width the sidebar hides by itself. The month is shortened and the week number goes. Only this Mac's hours show; the other time zones come back when the window is wider."
      >
        <Frame className={`${CUT} w-fit`}>
          <OwnPage id={Window.Narrow.id} width={NARROW_PX} title="A narrow window" />
        </Frame>
      </Figure>
    </div>
  )
}
