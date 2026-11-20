import { useQuery } from '@tanstack/react-query'
import { useSelector } from '@tanstack/react-store'
import { useState, type CSSProperties, type JSX } from 'react'

import type {
  AccountCalendar,
  AccountWithCalendars,
  CalendarFeed,
  MacCalendar,
  MacCalendars,
  Provider,
  SourceError,
} from '../shared/types'
import { colorFor } from './colors'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu'
import { ContactLine, useContactSuggestions } from './contact-suggestions'
import { useDragOrder, type BindDrag, type DragProps } from './drag-order'
import { SearchList } from './SearchList'
import { sidebarGroups, type SidebarGroup } from './sidebar-order'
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
  /** Imports events from a file into a calendar of this account; `sourceId` is the calendar picked at first. */
  onImport: (sourceId: string) => void
  onRequestMacAccess: () => void
  onOpenMacSettings: () => void
}

/** What a group in the sidebar gets: how it is dragged itself, and how its calendars are. */
type GroupProps = CalendarSourcesProps & { drag: DragProps; bindDrag: BindDrag }

/** The `+` on a group: imports a file into it. Not there for a group with no calendar to write to. */
function ImportButton({
  name,
  calendars,
  onImport,
}: {
  name: string
  calendars: { id: string; writable: boolean }[]
  onImport: (sourceId: string) => void
}): JSX.Element | null {
  const target = calendars.find((c) => c.writable)
  if (!target) return null
  return (
    <button
      type="button"
      className="account-remove"
      title="Import events from a file"
      aria-label={`Import events into ${name}`}
      onClick={() => {
        onImport(target.id)
      }}
    >
      <svg viewBox="0 0 16 16">
        <path d="M8 3v10M3 8h10" />
      </svg>
    </button>
  )
}

function CalendarRow({
  sources,
  id,
  title,
  color,
  onColor,
  drag,
}: Pick<CalendarSourcesProps, 'sources' | 'onColor'> & {
  id: string
  title: string
  color: string
  /** Absent where the row is dragged with what is around it. */
  drag?: DragProps
}): JSX.Element {
  return (
    // The sidebar's right-click menu finds the calendar by data-source-id.
    <li className="account" data-source-id={id} style={{ '--ev': color } as CSSProperties} {...drag}>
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
  calendars,
  index,
  errors,
  drag,
  ...props
}: GroupProps & {
  account: AccountWithCalendars
  calendars: AccountCalendar[]
  index: number
  errors: SourceError[]
}): JSX.Element {
  const own = errors.filter((e) => belongsTo(e.sourceId, account.id))
  const ids = calendars.map((c) => c.id)
  return (
    <li className="account-group" {...drag}>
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
        <ImportButton name={account.email} calendars={calendars} onImport={props.onImport} />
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
        {calendars.map((c) => (
          <CalendarRow
            key={c.id}
            {...props}
            id={c.id}
            title={c.title}
            color={c.color ?? colorFor(index)}
            drag={props.bindDrag(c.id, ids)}
          />
        ))}
      </ul>
    </li>
  )
}

/** The menu of what MyCal can add calendars from. Like every menu, a click elsewhere or Escape closes it. */
export function AddAccount({
  onAddAccount,
  onAddFeed,
}: Pick<CalendarSourcesProps, 'onAddAccount' | 'onAddFeed'>): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="add-account" id="add-account">
        <span className="plus" aria-hidden="true">
          +
        </span>
        Add calendar account
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-44">
        <DropdownMenuItem
          data-provider="google"
          onClick={() => {
            onAddAccount('google')
          }}
        >
          Google
        </DropdownMenuItem>
        <DropdownMenuItem data-provider="ics" onClick={onAddFeed}>
          Calendar from a link…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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

/** Other people's calendars. One that was only looked up from the command menu can be kept. */
function PeopleGroup({ people, drag, ...props }: GroupProps & { people: AccountCalendar[] }): JSX.Element {
  const ids = people.map((person) => person.id)
  return (
    <li className="account-group" id="people-section" {...drag}>
      <h2 className="section-title">People</h2>
      <ul className="account-list">
        {people.map((person) => (
          <li className="account-group" key={person.id} {...props.bindDrag(person.id, ids)}>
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
    </li>
  )
}

function FeedGroup({ feeds, drag, ...props }: GroupProps & { feeds: CalendarFeed[] }): JSX.Element {
  const ids = feeds.map((feed) => feed.id)
  return (
    <li className="account-group" id="feed-section" {...drag}>
      <h2 className="section-title">From a link</h2>
      <ul className="account-list">
        {feeds.map((feed) => (
          <li className="account-group" key={feed.id} {...props.bindDrag(feed.id, ids)}>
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
    </li>
  )
}

function MacGroup({
  account,
  calendars,
  drag,
  ...props
}: GroupProps & { account: string; calendars: MacCalendar[] }): JSX.Element {
  const ids = calendars.map((c) => c.id)
  return (
    <li className="account-group" {...drag}>
      <div className="account account-header">
        <span className="account-text">
          <span className="account-email">{macAccountName(account)}</span>
          <span className="account-provider">This Mac</span>
        </span>
        <ImportButton name={macAccountName(account)} calendars={calendars} onImport={props.onImport} />
      </div>
      <ul className="account-list">
        {calendars.map((c) => (
          <CalendarRow
            key={c.id}
            {...props}
            id={c.id}
            title={c.title}
            color={c.color}
            drag={props.bindDrag(c.id, ids)}
          />
        ))}
      </ul>
    </li>
  )
}

/** What stands in for the calendars on this Mac while MyCal may not read them, or could not. */
function MacAccess({ mac, ...props }: CalendarSourcesProps & { mac: MacCalendars }): JSX.Element | null {
  const error = useSelector(props.sources.eventErrors).find((e) => e.sourceId === 'mac')?.message
  let body: JSX.Element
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
      if (error === undefined) return null
      body = <p className="sidebar-note">{error}</p>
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

function Group({ group, ...props }: GroupProps & { group: SidebarGroup; errors: SourceError[] }): JSX.Element {
  switch (group.kind) {
    case 'account':
      return <AccountGroup {...props} account={group.account} calendars={group.calendars} index={group.index} />
    case 'people':
      return <PeopleGroup {...props} people={group.calendars} />
    case 'feeds':
      return <FeedGroup {...props} feeds={group.calendars} />
    case 'mac':
      return <MacGroup {...props} account={group.account} calendars={group.calendars} />
    default: {
      const unhandled: never = group
      throw new TypeError(`Unknown sidebar group: ${String(unhandled)}`)
    }
  }
}

/**
 * The sidebar's calendar lists: a group per account, for other people, for links and per account on this
 * Mac. The user drags a group, or a calendar inside its group, to order them.
 */
export function CalendarSources(props: CalendarSourcesProps): JSX.Element {
  const accounts = useQuery(accountsQuery).data
  const mac = useQuery(macCalendarsQuery).data ?? NO_MAC_CALENDARS
  const feeds = useQuery(feedsQuery).data ?? []
  // Listing calendars and loading events fail independently; show both so neither hides the other.
  const errors = [...(accounts?.errors ?? []), ...useSelector(props.sources.eventErrors)]
  // Subscribing here draws the rows again when a calendar is shown or hidden.
  useSelector(props.sources.hidden)
  const order = useSelector(props.sources.order)
  const bindDrag = useDragOrder(props.sources.reorder)
  const groups = sidebarGroups({ accounts: accounts?.accounts ?? [], feeds, mac: mac.calendars }, order)
  const keys = groups.map((group) => group.key)
  return (
    <>
      <section className="calendars">
        <h2 className="section-title">Calendars</h2>
        <ul className="account-list" id="account-list">
          {groups.map((group) => (
            <Group
              key={group.key}
              {...props}
              group={group}
              errors={errors}
              bindDrag={bindDrag}
              drag={bindDrag(group.key, keys)}
            />
          ))}
        </ul>
      </section>
      <MacAccess {...props} mac={mac} />
    </>
  )
}
