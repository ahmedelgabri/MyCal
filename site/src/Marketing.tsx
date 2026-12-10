import { composeStory } from '@storybook/react-vite'
import { cn } from 'cn'
import { Effect } from 'effect'
import type { CSSProperties, JSX, ReactNode } from 'react'

import { Backdrop, Frame } from '../../src/renderer/design/page'
import { Mark } from '../../src/renderer/kit/AppIcon'
import { buttonClass } from '../../src/renderer/kit/Button'
import * as PaletteStories from '../../src/renderer/kit/CommandPalette.stories'
import { CopyButton } from '../../src/renderer/kit/CopyButton'
import * as DetailsStories from '../../src/renderer/kit/EventDetails.stories'
import * as FlowStories from '../../src/renderer/kit/forms/account-flow/AccountFlow.stories'
import * as FormsStories from '../../src/renderer/kit/forms/Forms.stories'
import { Copy } from '../../src/renderer/kit/icons'
import * as ThemeStories from '../../src/renderer/kit/ThemePicker.stories'
import * as WindowStories from '../../src/renderer/kit/window/WholeWindow.stories'
import { skyAt } from '../../src/renderer/sky'
import { BlockDemo } from './BlockDemo'

// One story at a time, so a build of the page keeps only the stories it shows.
const BlockOnTwo = composeStory(FormsStories.BlockOnTwo, FormsStories.default)
const ImportOneEvent = composeStory(FormsStories.ImportOneEvent, FormsStories.default)
const MeetingIdAndPasscode = composeStory(DetailsStories.MeetingIdAndPasscode, DetailsStories.default)
const Invitation = composeStory(DetailsStories.Invitation, DetailsStories.default)
const NextFriday = composeStory(PaletteStories.NextFriday, PaletteStories.default)
const FlowStart = composeStory(FlowStories.Start, FlowStories.default)
const Themes = composeStory(ThemeStories.Themes, ThemeStories.default)
const EventOpen = composeStory(WindowStories.EventOpen, WindowStories.default)

const REPO = 'https://github.com/ahmedelgabri/MyCal'
const DOWNLOAD = `${REPO}/releases/latest`
const BREW = 'brew install --cask ahmedelgabri/tap/mycal'

const channels = (rgb: string): number[] => (rgb.match(/\d+/gu) ?? []).map(Number)
const luminance = (rgb: number[]): number => {
  const [r = 0, g = 0, b = 0] = rgb.map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]): number => {
  const [light, dark] = [luminance(a), luminance(b)].toSorted((x, y) => y - x)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}
const INK = [26, 34, 49]
const WHITE = [255, 255, 255]

/**
 * The sky of the hero at an hour. The text takes the color that reads better near the top, and a veil
 * toward its opposite keeps it at 4.5:1 or more at every hour.
 */
function heroSky(hour: number): CSSProperties {
  const sky = skyAt(hour)
  const top = channels(sky.top)
  const behindText = top.map((value, i) => value + ((channels(sky.bottom)[i] ?? value) - value) * 0.15)
  const dark = contrast(INK, behindText) > contrast(WHITE, behindText)
  const veil = dark ? '#ffffff33' : '#00000033'
  // The sun crosses only the right half, so it never stands behind the text.
  const orbX = sky.day ? 50 + ((sky.orbX - 8) / 84) * 42 : sky.orbX
  return {
    color: `rgb(${(dark ? INK : WHITE).join(' ')})`,
    background: [
      `linear-gradient(${veil}, ${veil})`,
      `radial-gradient(${sky.day ? '420px' : '64px'} at ${orbX}% ${sky.orbY}%, ${sky.orb} ${sky.day ? '9%' : '34%'}, transparent 70%)`,
      `linear-gradient(${sky.top}, color-mix(in srgb, ${sky.top}, ${sky.bottom} 30%) 78%, ${sky.bottom})`,
    ].join(', '),
  }
}

const copy = (text: string): Effect.Effect<void, unknown> =>
  Effect.tryPromise(async () => navigator.clipboard.writeText(text)).pipe(Effect.withSpan('site.copy'))

function Get({ onSky = false }: { onSky?: boolean }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <a className={cn(buttonClass({ look: 'primary' }), 'h-11 px-5 text-[15px]')} href={DOWNLOAD}>
        Download for Mac
      </a>
      <div
        className={cn(
          'flex h-11 max-w-full min-w-0 items-center gap-3 rounded-(--mc-r-m) pr-2 pl-3.5 text-(--mc-text) shadow-[inset_0_0_0_1px_var(--mc-line)]',
          onSky ? 'bg-[color-mix(in_srgb,var(--mc-surface)_80%,transparent)] backdrop-blur' : 'bg-(--mc-surface)',
        )}
      >
        <code className="min-w-0 truncate font-mono text-[13.5px]">{BREW}</code>
        <CopyButton
          look="quiet"
          size="icon-s"
          className="shrink-0"
          aria-label="Copy the command"
          title="Copy"
          copied={<span className="sr-only">Copied</span>}
          copy={copy(BREW)}
        >
          <Copy />
        </CopyButton>
      </div>
    </div>
  )
}

function Hero({ hour }: { hour: number }): JSX.Element {
  const sky = heroSky(hour)
  return (
    <header className="relative overflow-x-clip">
      <div className="mx-auto grid max-w-[1120px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_auto] px-7 lg:grid-cols-[minmax(0,1fr)_440px] lg:grid-rows-[auto_auto_120px] lg:gap-x-12">
        <div
          className="relative col-span-full row-span-2 row-start-1 mx-[calc(50%-50vw)]"
          style={sky}
          aria-hidden="true"
        />
        <nav
          className="relative col-span-full row-start-1 flex h-[72px] items-center justify-between"
          style={{ color: sky.color }}
          aria-label="Main"
        >
          <a className="flex items-center gap-2.5 text-[19px] font-semibold no-underline" href="./">
            <Mark className="size-7" />
            MyCal
          </a>
          <div className="flex gap-6 text-[15px] font-medium *:text-inherit *:no-underline *:hover:underline">
            <a className="max-sm:hidden" href="#tour">
              Tour
            </a>
            <a className="max-sm:hidden" href="#faq">
              Questions
            </a>
            <a href={REPO}>GitHub</a>
          </div>
        </nav>
        <div className="relative col-start-1 row-start-2 pt-14 pb-16" style={{ color: sky.color }}>
          <h1 className="m-0 max-w-[12ch] text-[clamp(38px,6vw,60px)]/[1.02] font-(--mc-display-weight) tracking-[-0.035em] text-balance">
            Busy on one calendar, busy on all of them.
          </h1>
          <p className="mt-6 max-w-[46ch] text-[19px]/[1.5] text-pretty">
            MyCal is a calendar app for the Mac. It puts your Google, iCloud and linked calendars in one week. Block an
            event on your other calendars, and the people who see them know you are busy. The block follows the event
            wherever it moves.
          </p>
          <div className="mt-8">
            <Get onSky />
          </div>
          <p className="mt-3.5 text-sm">Free and open source. Apple Silicon, macOS 14 or later.</p>
        </div>
        <div className="relative col-start-1 row-start-3 mt-8 lg:col-start-2 lg:row-span-2 lg:row-start-2 lg:mt-0 lg:self-end">
          <BlockDemo />
        </div>
      </div>
    </header>
  )
}

function Heading({ children, lead }: { children: ReactNode; lead?: ReactNode }): JSX.Element {
  return (
    <div className="max-w-[62ch]">
      <h2 className="m-0 text-[clamp(26px,3.4vw,34px)]/[1.12] font-(--mc-display-weight) tracking-[-0.02em] text-balance">
        {children}
      </h2>
      {lead !== undefined && <p className="mt-4 text-[17px]/[1.55] text-pretty text-(--mc-text-2)">{lead}</p>}
    </div>
  )
}

/** Two columns: the words in the narrow one, the picture or the list in the wide one. */
const SPLIT = 'grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]'

function Band({ id, children, className }: { id?: string; children: ReactNode; className?: string }): JSX.Element {
  return (
    <section id={id} className={cn('border-t border-(--mc-line) py-24 max-sm:py-16', className)}>
      <div className="mx-auto max-w-[1120px] px-7">{children}</div>
    </section>
  )
}

/** The app's own text size around its components, which size their text from it. */
function App({ className, children }: { className?: string; children: ReactNode }): JSX.Element {
  return <div className={cn('min-w-0 text-[13px]/[1.45]', className)}>{children}</div>
}

/**
 * One stop of the tour: what a feature does, beside the app's own drawing of it. Every second stop puts
 * the picture on the left, and the picture keeps the wide column on either side.
 */
function Stop({ title, children, picture }: { title: string; children: ReactNode; picture: ReactNode }): JSX.Element {
  return (
    <div className={cn(SPLIT, 'group items-center lg:even:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]')}>
      <div className="max-w-[46ch] lg:group-even:order-2">
        <h3 className="m-0 text-[22px]/[1.2] font-(--mc-display-weight) tracking-[-0.015em]">{title}</h3>
        <div className="mt-3 grid gap-3 text-[16px]/[1.55] text-(--mc-text-2) [&_b]:font-semibold [&_b]:text-(--mc-text) [&_code]:font-mono [&_code]:text-[0.92em]">
          {children}
        </div>
      </div>
      {/* The app draws its dialogs at their own width; a phone sees them smaller, whole. */}
      <App className="max-sm:[zoom:0.7]">{picture}</App>
    </div>
  )
}

function Facts({ items }: { items: [string, string][] }): JSX.Element {
  return (
    <ul className="m-0 grid list-none gap-0 p-0 text-(--mc-text-2)">
      {items.map(([title, text]) => (
        <li key={title} className="border-b border-(--mc-line) py-3.5 last:border-b-0">
          <b className="block font-semibold text-(--mc-text)">{title}</b>
          {text}
        </li>
      ))}
    </ul>
  )
}

function Prompt({ children }: { children: string }): JSX.Element {
  return (
    <>
      <span className="text-[#7f9cff]">$</span> {children}
    </>
  )
}

function Terminal(): JSX.Element {
  return (
    <div className="rounded-(--mc-r-l) bg-[#12151c] p-5 font-mono text-[13px]/[1.7] text-[#e8ecf4] shadow-(--mc-shadow)">
      <div>
        <Prompt>mycal next</Prompt>
      </div>
      <div>
        Standup <span className="text-[#a1abbc]">09:30, in 12 min</span>
      </div>
      <div className="mt-3">
        <Prompt>mycal events --from tomorrow --json | jq length</Prompt>
      </div>
      <div>6</div>
      <div className="mt-3">
        <Prompt>mycal skill show</Prompt>
      </div>
      <div className="text-[#a1abbc]"># MyCal: a guide for AI agents …</div>
    </div>
  )
}

const QUESTIONS: [string, ReactNode][] = [
  ['Is MyCal free?', 'Yes. It is open source under the MIT License, with no paid plan and no account to make.'],
  [
    'Why do I need a Google project of my own?',
    'MyCal has no server and no company behind it. A shared Google project would send every sign-in through one person’s project, and Google limits a project it has not reviewed to 100 users. Your own project keeps your sign-in yours. It takes about 10 minutes, once, and MyCal shows each step.',
  ],
  [
    'Does it work on an Intel Mac, on Windows or on my iPhone?',
    'No. MyCal needs a Mac with Apple Silicon and macOS 14 or later. There is no iPhone app, but blocks are real events on your calendars, so every calendar app on your phone shows them.',
  ],
  [
    'Does MyCal have to run for blocks to follow?',
    'Yes. A block follows its event when MyCal runs on one of your Macs. It stays in the menu bar when you close the window, so it keeps syncing.',
  ],
  [
    'What about Outlook or Exchange?',
    'Not directly. A calendar with a private iCal link works, read only, and you can block its events on your other calendars.',
  ],
  [
    'Is it ready for daily use?',
    'It is early software, and it gets full read and write access to the calendars you connect. Try it with accounts where a mistake is acceptable, and report what goes wrong.',
  ],
  [
    'Who makes MyCal?',
    'Ahmed El Gabri, as a personal project. AI coding agents write most of the code, tests and docs; he decides what MyCal does and how it works.',
  ],
]

/** The page at the root of MyCal's site: what MyCal is, how it works, and how to get it. */
export function Marketing({ hour }: { hour: number }): JSX.Element {
  return (
    <div className="min-h-screen overflow-x-clip bg-(--mc-canvas) font-(family-name:--mc-font) text-[17px]/[1.55] text-(--mc-text) [--logo-land:currentColor] [--logo-sun:currentColor]">
      <Hero hour={hour} />
      <main>
        <Band className="border-t-0 pt-8">
          <Heading lead="Day, week, month and year views. Pan through time with the trackpad. Each calendar keeps its color, and the sky behind the logo follows the hour.">
            Every account in one week
          </Heading>
          <App className="mt-10 max-lg:[zoom:0.7] max-sm:[zoom:0.42]">
            <Frame>
              <EventOpen />
            </Frame>
          </App>
          <p className="mt-3 text-sm text-(--mc-text-3)">This is MyCal itself, drawn with made-up events.</p>
        </Band>

        <Band id="tour">
          <div className="grid gap-28 max-sm:gap-20">
            <Stop
              title="Block an event on your other calendars"
              picture={
                <Backdrop>
                  <BlockOnTwo />
                </Backdrop>
              }
            >
              <p>
                Click an event and choose “Block on…”. For each calendar, pick what the block shows: <b>Busy</b> keeps
                only the time, <b>Details</b> adds the title, place and notes.
              </p>
              <Facts
                items={[
                  ['It moves with the event', 'In MyCal, in Google Calendar, in Apple Calendar or on your phone.'],
                  [
                    'It goes with the event',
                    'Cancel the event or decline the invitation, and MyCal deletes the block.',
                  ],
                  [
                    'The event decides what it shows',
                    'An edit to the block is put back, so the two never drift apart.',
                  ],
                ]}
              />
            </Stop>
            <Stop
              title="Join calls on time"
              picture={
                <Backdrop className="min-h-80">
                  <MeetingIdAndPasscode />
                </Backdrop>
              }
            >
              <p>
                A notification comes one minute before a call, with a <b>Join</b> button. The details show the meeting
                app, its ID and passcode, ready to copy.
              </p>
            </Stop>
            <Stop
              title="Answer invitations from the week"
              picture={
                <Backdrop className="min-h-80">
                  <Invitation />
                </Backdrop>
              }
            >
              <p>
                Yes, No or Maybe from the event itself. See who is coming, who said no and who has not answered yet.
                Guests are suggested from your contacts while you type, if you turn that on.
              </p>
            </Stop>
            <Stop
              title="Go anywhere with ⌘K"
              picture={
                <Backdrop className="min-h-80">
                  <NextFriday />
                </Backdrop>
              }
            >
              <p>
                Type “next friday” or “3 march” to go there. The same box finds every command and every setting, so you
                rarely need to open Settings.
              </p>
            </Stop>
            <Stop
              title="Bring in an .ics file"
              picture={
                <Backdrop>
                  <ImportOneEvent />
                </Backdrop>
              }
            >
              <p>
                Drop a file on the window, or open it from Finder. MyCal shows what is in it and asks which calendar it
                goes to. It copies the events once and sends nothing to the guests.
              </p>
            </Stop>
            <Stop title="The menu bar and the terminal" picture={<Terminal />}>
              <p>
                The next event of today sits in the menu bar, with the time until it starts. Close the window and MyCal
                keeps syncing there.
              </p>
              <p>
                <code>mycal</code> prints your events as a table or as JSON, for scripts. <code>mycal skill show</code>{' '}
                gives an AI agent a guide to MyCal, so it can help you set it up.
              </p>
            </Stop>
            <Stop
              title="Set up in a few minutes"
              picture={
                <Backdrop className="px-3 py-6 [zoom:0.7]">
                  <FlowStart />
                </Backdrop>
              }
            >
              <p>
                Pick where your calendars are: <b>Google</b>, <b>iCloud</b> directly with an app-specific password, or
                any calendar with a private <b>iCal link</b>. Add the others later.
              </p>
            </Stop>
            <Stop
              title="Four looks, light and dark"
              picture={
                <Backdrop>
                  <Themes />
                </Backdrop>
              }
            >
              <p>
                Classic, Daylight, Pebble and Dial, each with its own icon, fonts and motion. Pick one: this page
                changes with it.
              </p>
            </Stop>
          </div>
        </Band>

        <Band id="privacy">
          <div className={SPLIT}>
            <Heading lead="MyCal has no server, no account, no analytics and no crash reports. It talks to Google and Apple from your Mac.">
              Your calendars stay on your Mac
            </Heading>
            <Facts
              items={[
                ['Your sign-in is yours', 'Google sign-in happens in your browser, through your own Google project.'],
                [
                  'Secrets are encrypted',
                  'Tokens, passwords and your Google client are encrypted with a key in your Keychain. The events themselves are in a plain database in your user folder.',
                ],
                [
                  'What leaves your Mac',
                  'Calendar requests to Google and Apple, one request a day to GitHub for the newest version number, and what you type in a location to Apple Maps, which you can turn off.',
                ],
                ['Read every line', 'The whole app is on GitHub, under the MIT License.'],
              ]}
            />
          </div>
        </Band>

        <Band id="faq">
          <Heading>Questions</Heading>
          <div className="mt-8 grid max-w-[72ch]">
            {QUESTIONS.map(([question, answer]) => (
              <details key={question} className="group border-b border-(--mc-line) py-4">
                <summary className="cursor-pointer list-none font-semibold marker:hidden">
                  <span className="mr-3 inline-block text-(--mc-text-3) transition-transform group-open:rotate-90">
                    ›
                  </span>
                  {question}
                </summary>
                <p className="mt-2 ml-6 text-(--mc-text-2)">{answer}</p>
              </details>
            ))}
          </div>
        </Band>

        <Band id="developers">
          <div className={SPLIT}>
            <Heading lead="MyCal is a personal project, built in the open. Read the code, take what is useful, and fork it if you want it to go another way.">
              For developers
            </Heading>
            <div className="text-(--mc-text-2)">
              <Facts
                items={[
                  [
                    'How it is built',
                    'Electron, TypeScript and React around FullCalendar, Effect in the main process and in the window, and a small Swift helper for macOS Calendar.',
                  ],
                  [
                    'Built by AI agents',
                    'Agents write most of the code, tests and docs. The checks in the repository hold the rules, and docs/DECISIONS.md says why each choice was made.',
                  ],
                  ['Every component, live', 'The design system is in Storybook, with each theme, light and dark.'],
                  ['Every push is a release', 'Signed, notarized, with notes made from the commits.'],
                ]}
              />
              <div className="mt-6 flex flex-wrap gap-3">
                <a className={buttonClass()} href={REPO}>
                  Source on GitHub
                </a>
                <a className={buttonClass()} href="storybook/">
                  Components in Storybook
                </a>
                <a className={buttonClass({ look: 'quiet' })} href={`${REPO}/blob/main/CONTRIBUTING.md`}>
                  How to contribute
                </a>
              </div>
            </div>
          </div>
        </Band>

        <Band id="install">
          <div className={SPLIT}>
            <div>
              <Heading>Get MyCal</Heading>
              <div className="mt-7">
                <Get />
              </div>
            </div>
            <ol className="m-0 grid gap-3.5 pl-5 text-(--mc-text-2) [&_b]:font-semibold [&_b]:text-(--mc-text)">
              <li>
                <b>Open the DMG and drag MyCal to Applications.</b> It is signed and notarized by Apple.
              </li>
              <li>
                <b>Pick where your calendars are.</b> Google, iCloud or a link. You can add the others later.
              </li>
              <li>
                <b>Block your first event.</b> Click it and choose “Block on…”.
              </li>
            </ol>
          </div>
        </Band>
      </main>
      <footer className="border-t border-(--mc-line) py-8 text-sm text-(--mc-text-2)">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-7 gap-y-3 px-7">
          <span className="flex items-center gap-2 font-semibold text-(--mc-text)">
            <Mark className="size-5" />
            MyCal
          </span>
          <span>MIT License</span>
          <nav className="ml-auto flex gap-6 *:no-underline *:hover:text-(--mc-text)" aria-label="More">
            <a href={REPO}>Source</a>
            <a href={`${REPO}/releases`}>Releases</a>
            <a href="storybook/">Components</a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
