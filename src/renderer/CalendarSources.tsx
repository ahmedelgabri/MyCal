import { useQuery } from '@tanstack/react-query'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState, type CSSProperties, type JSX } from 'react'

import type { AccountWithCalendars, CalendarFeed, MacCalendars, Provider, SourceError } from '../shared/types'
import { colorFor } from './colors'
import { ContactLine, useContactSuggestions } from './contact-suggestions'
import { SearchList } from './SearchList'
import { accountsQuery, feedsQuery, macAccountName, macCalendarsQuery, NO_MAC_CALENDARS, type Sources } from './sources'

const PROVIDER_LABELS: Record<Provider, string> = { google: 'Google' }

const belongsTo = (sourceId: string, accountId: string): boolean =>
  sourceId === accountId || sourceId.startsWith(`${accountId}/`)

export interface CalendarSourcesProps {
  sources: Sources
  onAddAccount: (provider: Provider) => void
  onRemoveAccount: (account: AccountWithCalendars) => void
  /** Asks for a calendar's link and subscribes to it. */
  onAddFeed: () => void
  onRemoveFeed: (feed: CalendarFeed) => void
  /** Shows another person's calendar, by its address, and keeps it in the sidebar. */
  onLookUpPerson: (address: string) => void
  onRemovePerson: (sourceId: string) => void
  /** Keeps a person's calendar that was only looked up. */
  onSavePerson: (sourceId: string) => void
  onColor: (sourceId: string, anchor: DOMRect) => void
  onRequestMacAccess: () => void
  onOpenMacSettings: () => void
}

/** A calendar row: its color checkbox and name, and a hover button that opens the color picker. */
function CalendarRow({
  sources,
  id,
  title,
  color,
  onColor,
}: Pick<CalendarSourcesProps, 'sources' | 'onColor'> & { id: string; title: string; color: string }): JSX.Element {
  return (
    // The sidebar's right-click menu finds the calendar by data-source-id.
    <li className="account" data-source-id={id} style={{ '--ev': color } as CSSProperties}>
      <button
        type="button"
        className="account-toggle"
        role="checkbox"
        aria-checked={sources.isVisible(id)}
        onClick={() => {
          sources.toggle(id)
        }}
      >
        <span className="swatch" />
        <span className="account-text">
          <span className="account-email">{title}</span>
        </span>
      </button>
      <button
        type="button"
        className="calendar-color"
        title="Change color"
        aria-label={`Change color of ${title}`}
        onClick={(e) => {
          onColor(id, e.currentTarget.getBoundingClientRect())
        }}
      />
    </li>
  )
}

function AccountGroup({
  account,
  index,
  errors,
  ...props
}: CalendarSourcesProps & { account: AccountWithCalendars; index: number; errors: SourceError[] }): JSX.Element {
  const own = errors.filter((e) => belongsTo(e.sourceId, account.id))
  return (
    <li className="account-group">
      <div className="account account-header">
        <span className="account-text">
          <span className="account-email">{account.email}</span>
          <span className="account-provider">{PROVIDER_LABELS[account.provider]}</span>
        </span>
        {own.length > 0 && (
          <button
            type="button"
            className="account-warning"
            title={`${own.map((e) => e.message).join('\n')}\n\nClick to sign in again.`}
            aria-label="Sign in again"
            onClick={() => {
              props.onAddAccount(account.provider)
            }}
          >
            !
          </button>
        )}
        <button
          type="button"
          className="account-remove"
          title="Remove account"
          aria-label={`Remove ${account.email}`}
          onClick={() => {
            props.onRemoveAccount(account)
          }}
        >
          <svg viewBox="0 0 16 16">
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <ul className="account-list">
        {account.calendars
          .filter((c) => !c.person)
          .map((c) => (
            <CalendarRow key={c.id} {...props} id={c.id} title={c.title} color={c.color ?? colorFor(index)} />
          ))}
      </ul>
    </li>
  )
}

function AddAccount({
  onAddAccount,
  onAddFeed,
}: Pick<CalendarSourcesProps, 'onAddAccount' | 'onAddFeed'>): JSX.Element {
  const details = useRef<HTMLDetailsElement>(null)
  return (
    <details className="add-account" id="add-account" ref={details}>
      <summary>
        <span className="plus" aria-hidden="true">
          +
        </span>
        Add calendar account
      </summary>
      <div className="menu">
        <button
          type="button"
          data-provider="google"
          onClick={() => {
            if (details.current) details.current.open = false
            onAddAccount('google')
          }}
        >
          Google
        </button>
        <button
          type="button"
          data-provider="ics"
          onClick={() => {
            if (details.current) details.current.open = false
            onAddFeed()
          }}
        >
          Calendar from a link…
        </button>
      </div>
    </details>
  )
}

/** The field that shows another person's calendar, by name or address. It stays above the scrolling lists. */
export function PersonSearch({ onLookUpPerson }: Pick<CalendarSourcesProps, 'onLookUpPerson'>): JSX.Element | null {
  const accounts = useQuery(accountsQuery).data?.accounts ?? []
  const [address, setAddress] = useState('')
  const suggestions = useContactSuggestions(address)
  // A person's calendar is read through an account, so without one there is nobody to look up.
  if (accounts.length === 0) return null
  const lookUp = (typed: string): void => {
    if (typed.trim() === '') return
    onLookUpPerson(typed)
    setAddress('')
  }
  return (
    <div className="person-search" id="person-search">
      <SearchList
        type="email"
        autoFocus={false}
        placeholder="Show a person's calendar"
        inputLabel="Person's mail address"
        listLabel="Suggested people"
        query={address}
        onQuery={setAddress}
        results={suggestions}
        keyOf={(contact) => contact.email}
        onPick={(contact) => {
          lookUp(contact.email)
        }}
        onSubmit={lookUp}
      >
        {(contact) => <ContactLine contact={contact} />}
      </SearchList>
    </div>
  )
}

/**
 * Other people's calendars: a row for each with its checkbox and color. One that was only looked up
 * from the command menu can be kept.
 */
function PeopleSection({
  accounts,
  ...props
}: CalendarSourcesProps & { accounts: AccountWithCalendars[] }): JSX.Element | null {
  const people = accounts.flatMap((account) => account.calendars.filter((c) => c.person))
  if (people.length === 0) return null
  return (
    <section className="calendars" id="people-section">
      <h2 className="section-title">People</h2>
      <ul className="account-list">
        {people.map((person) => (
          <li className="account-group" key={person.id}>
            <ul className="account-list">
              <CalendarRow {...props} id={person.id} title={person.title} color={props.sources.colorOf(person.id)} />
            </ul>
            <div className="person-actions">
              {person.person?.saved === false && (
                <button
                  type="button"
                  className="sidebar-action"
                  onClick={() => {
                    props.onSavePerson(person.id)
                  }}
                >
                  Keep
                </button>
              )}
              <button
                type="button"
                className="sidebar-action"
                aria-label={`Remove ${person.title}`}
                onClick={() => {
                  props.onRemovePerson(person.id)
                }}
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Calendars read from a link: shown like the others, with their link's host and a button to remove them. */
function FeedSection({ feeds, ...props }: CalendarSourcesProps & { feeds: CalendarFeed[] }): JSX.Element | null {
  if (feeds.length === 0) return null
  return (
    <section className="calendars" id="feed-section">
      <h2 className="section-title">From a link</h2>
      <ul className="account-list">
        {feeds.map((feed) => (
          <li className="account-group" key={feed.id}>
            <div className="account account-header">
              <span className="account-text">
                <span className="account-provider">{feed.host}</span>
              </span>
              {feed.error !== undefined && (
                <span className="account-warning" title={feed.error} role="img" aria-label={feed.error}>
                  !
                </span>
              )}
              <button
                type="button"
                className="account-remove"
                title="Remove calendar"
                aria-label={`Remove ${feed.title}`}
                onClick={() => {
                  props.onRemoveFeed(feed)
                }}
              >
                <svg viewBox="0 0 16 16">
                  <path d="m4 4 8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
            <ul className="account-list">
              <CalendarRow {...props} id={feed.id} title={feed.title} color={props.sources.colorOf(feed.id)} />
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}

function MacSection({ mac, ...props }: CalendarSourcesProps & { mac: MacCalendars }): JSX.Element | null {
  const error = useSelector(props.sources.eventErrors).find((e) => e.sourceId === 'mac')?.message
  let body: JSX.Element | JSX.Element[]
  switch (mac.access) {
    case 'unsupported':
      return null
    case 'notDetermined':
      body = (
        <button type="button" className="sidebar-action" onClick={props.onRequestMacAccess}>
          Connect calendars on this Mac
        </button>
      )
      break
    case 'denied':
    case 'writeOnly':
      body = (
        <>
          <p className="sidebar-note">Calendar access is off for this app.</p>
          <button type="button" className="sidebar-action" onClick={props.onOpenMacSettings}>
            Open System Settings
          </button>
        </>
      )
      break
    case 'granted':
      body = (
        <>
          {[...Map.groupBy(mac.calendars, (c) => c.account)].map(([account, calendars]) => (
            <div key={account}>
              <div className="calendar-group">{macAccountName(account)}</div>
              <ul className="account-list">
                {calendars.map((c) => (
                  <CalendarRow key={c.id} {...props} id={c.id} title={c.title} color={c.color} />
                ))}
              </ul>
            </div>
          ))}
          {error !== undefined && <p className="sidebar-note">{error}</p>}
        </>
      )
      break
    default: {
      const unhandled: never = mac.access
      throw new TypeError(`Unknown calendar access: ${String(unhandled)}`)
    }
  }
  return (
    <section className="calendars" id="mac-section">
      <h2 className="section-title">This Mac</h2>
      <div id="mac-calendars">{body}</div>
    </section>
  )
}

/** The sidebar's calendar lists: one group per account, then the calendars on this Mac. */
export function CalendarSources(props: CalendarSourcesProps): JSX.Element {
  const accounts = useQuery(accountsQuery).data
  const mac = useQuery(macCalendarsQuery).data ?? NO_MAC_CALENDARS
  const feeds = useQuery(feedsQuery).data ?? []
  // Listing calendars and loading events fail independently; show both so neither hides the other.
  const errors = [...(accounts?.errors ?? []), ...useSelector(props.sources.eventErrors)]
  // Subscribing here draws the rows again when a calendar is shown or hidden.
  useSelector(props.sources.hidden)
  return (
    <>
      <section className="calendars">
        <h2 className="section-title">Calendars</h2>
        <ul className="account-list" id="account-list">
          {(accounts?.accounts ?? []).map((account, i) => (
            <AccountGroup key={account.id} {...props} account={account} index={i} errors={errors} />
          ))}
        </ul>
        <AddAccount onAddAccount={props.onAddAccount} onAddFeed={props.onAddFeed} />
      </section>
      <PeopleSection {...props} accounts={accounts?.accounts ?? []} />
      <FeedSection {...props} feeds={feeds} />
      <MacSection {...props} mac={mac} />
    </>
  )
}
