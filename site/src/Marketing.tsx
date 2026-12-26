import type { JSX, ReactNode } from 'react'

import { Mark } from '../../src/renderer/kit/AppIcon'
import { Segmented } from '../../src/renderer/kit/Choices'
import { THEMES, type ThemeName } from '../../src/renderer/settings'
import { BlockDemo } from './BlockDemo'
import { HomebrewCommand } from './HomebrewCommand'
import { Showcase } from './Showcase'
import { WindowLights } from './WindowLights'

const REPO = 'https://github.com/ahmedelgabri/MyCal'

interface ThemeProps {
  children?: ReactNode
  theme: ThemeName
  onThemeChange: (theme: ThemeName) => void
}

function Navigation(): JSX.Element {
  return (
    <nav className="marketing-nav wrap" aria-label="Main">
      <a href="#home" className="marketing-brand">
        <Mark />
        MyCal
      </a>
      <a href="#tour">How it works</a>
      <a href="#setup">Get started</a>
      <a href={REPO}>
        GitHub <span aria-hidden>↗</span>
      </a>
    </nav>
  )
}

/** A few uneven ridges leave a quiet area behind the headline at any width. */
function HorizonArt(): JSX.Element {
  return (
    <div className="horizon-art" aria-hidden>
      <div className="horizon-sun" />
      <svg className="horizon-hills" viewBox="0 0 1440 440" preserveAspectRatio="none">
        <path d="M0 65 64 94 87 90 108 99 133 94 219 117 290 112 327 122 360 118 479 148 570 134 742 179 875 140 966 143 1032 112 1077 117 1147 90 1173 92 1255 67 1329 73 1355 64 1440 55V440H0Z" />
        <path d="M0 16 28 33 53 33 67 48 94 57 155 100 177 102 241 129 310 140 460 197 760 250 980 183 1105 150 1157 146 1205 121 1247 125 1290 112 1370 88 1440 100V440H0Z" />
        <path d="M0 93 58 111 123 119 188 161 256 178 334 207 491 218 651 304 913 296 1022 236 1140 218 1222 175 1262 174 1296 150 1330 137 1388 101 1440 82V440H0Z" />
        <path d="M0 149 53 166 75 182 128 203 216 246 356 289 500 360 940 360 1122 301 1225 262 1322 211 1370 203 1403 179 1440 178V440H0Z" />
      </svg>
      <svg className="horizon-birds" viewBox="0 0 130 44">
        <path d="M4 20q10 0 14 7 6-9 13-9M50 6q8-1 13 5 4-6 10-7M83 31q6 0 10 5 4-5 9-5" />
      </svg>
    </div>
  )
}

function CalendarPreview({ theme, onThemeChange, children }: ThemeProps): JSX.Element {
  return (
    <div className="marketing-product wrap">
      <a className="skip-calendar" href="#preview-themes">
        Skip calendar demo
      </a>
      <div className="marketing-window" role="region" aria-label="Interactive calendar demo">
        <WindowLights />
        {children}
      </div>
      <div className="marketing-themes" id="preview-themes" tabIndex={-1}>
        <span>Try a theme</span>
        <Segmented
          small
          label="Preview theme"
          value={theme}
          options={THEMES.map(({ name, label }) => ({ value: name, label }))}
          onChange={onThemeChange}
        />
      </div>
    </div>
  )
}

function Blocking(): JSX.Element {
  return (
    <div className="marketing-pair wrap" id="tour">
      <div>
        <h2>
          Keep the time.
          <br />
          Choose what to share.
        </h2>
        <p className="marketing-lede">
          Block a personal appointment on your work calendar. Show just “Busy”, or include the title, place and notes.
          If the appointment moves, MyCal moves the block while it’s running.
        </p>
      </div>
      <div className="marketing-demo">
        <BlockDemo />
      </div>
    </div>
  )
}

function Privacy(): JSX.Element {
  return (
    <section className="marketing-pair wrap">
      <h2>
        No MyCal account.
        <br />
        No tracking.
      </h2>
      <div className="marketing-data">
        <p>MyCal syncs directly with Google and iCloud. There’s no MyCal server in between and no analytics.</p>
        <p>
          MyCal encrypts your sign-in credentials with a key in the macOS Keychain. The local copy of your events is not
          encrypted.
        </p>
        <a href={`${REPO}#security-and-privacy`}>
          See what stays on your Mac and what leaves it <span aria-hidden>↗</span>
        </a>
      </div>
    </section>
  )
}

function Setup(): JSX.Element {
  return (
    <footer id="setup" className="wrap marketing-foot">
      <div>
        <h2>Get MyCal</h2>
        <div className="marketing-commands">
          <HomebrewCommand action="install" />
          <HomebrewCommand action="upgrade" />
        </div>
        <p>
          Homebrew also installs the{' '}
          <a href="#cli">
            <code>mycal</code> CLI
          </a>
          .
        </p>
        <p>
          <a href="/MyCal/storybook/">
            See MyCal’s design in Storybook <span aria-hidden>↗</span>
          </a>
        </p>
      </div>
      <div>
        <h2>Add an account</h2>
        <p>
          <a href={`${REPO}/blob/main/docs/GOOGLE.md`}>
            Set up Google Calendar <span aria-hidden>↗</span>
          </a>
          <br />
          Create a Google Cloud project once. It takes about 10 minutes.
        </p>
        <p>
          <a href={`${REPO}/blob/main/docs/ICLOUD.md`}>
            Set up iCloud Calendar <span aria-hidden>↗</span>
          </a>
          <br />
          Create an app-specific password for MyCal in your Apple Account.
        </p>
        <p>MyCal can read and write events on the calendars you connect.</p>
      </div>
    </footer>
  )
}

export function Marketing(props: ThemeProps): JSX.Element {
  return (
    <div id="home" className="marketing">
      <Navigation />
      <main>
        <HorizonArt />
        <div className="marketing-intro wrap">
          <h1>
            Your last calendar app.
            <br />
            Free and open source.
          </h1>
          <p className="marketing-lede">
            See Google and iCloud together on your Mac. Block time across calendars without sharing the details.
          </p>
          <HomebrewCommand action="install" />
          <p className="marketing-requirements">
            <a href="#setup">
              Get started <span aria-hidden>↓</span>
            </a>
            Apple Silicon · macOS 14+
          </p>
        </div>
        <CalendarPreview {...props} />
        <Blocking />
        <Showcase live={Boolean(props.children)} />
        <Privacy />
      </main>
      <Setup />
    </div>
  )
}
