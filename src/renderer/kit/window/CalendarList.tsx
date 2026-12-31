import { Match } from 'effect'
import { useState } from 'react'
import type { CSSProperties, JSX, ReactNode } from 'react'

import { PROVIDER_LABELS } from '../../../shared/sources'
import type {
  AccountCalendar,
  AccountWithCalendars,
  CalendarFeed,
  Contact,
  MacCalendar,
  MacCalendars,
  SourceError,
} from '../../../shared/types'
import { colorFor, drawable } from '../../colors'
import { useDragOrder } from '../../drag-order'
import type { BindDrag, DragProps } from '../../drag-order'
import type { SidebarGroup } from '../../sidebar-order'
import { macAccountName } from '../../sources'
import { ContactLine } from '../forms/ContactLine'
import { Bell, MutedBell } from '../icons'
import { SearchList } from '../SearchList'

const belongsTo = (sourceId: string, accountId: string): boolean =>
  sourceId === accountId || sourceId.startsWith(`${accountId}/`)

/** What the calendar list shows of each calendar, and what its rows and buttons do. */
export interface CalendarListProps {
  mutedCalendars: readonly string[]
  onToggleMuted: (sourceId: string) => void
  isVisible: (sourceId: string) => boolean
  colorOf: (sourceId: string) => string
  /** Shows or hides a calendar. */
  onToggle: (sourceId: string) => void
  /** Whether an account's list of calendars is folded away, by the group's key. */
  isCollapsed: (key: string) => boolean
  /** Folds an account's list of calendars away, or shows it again. The calendars stay as they are. */
  onCollapse: (key: string) => void
  onReconnect: (account: AccountWithCalendars) => void
  onRemoveAccount: (account: AccountWithCalendars) => void
  /** Opens the steps that add calendars: from this Mac, from Google, or from a link. */
  onAdd: () => void
  onRemoveFeed: (feed: CalendarFeed) => void
  /** Shows another person's calendar, by its address, and keeps it in the sidebar. */
  onLookUpPerson: (address: string) => void
  onRemovePerson: (sourceId: string) => void
  /** Keeps a person's calendar that was only looked up. */
  onSavePerson: (sourceId: string) => void
  onColor: (sourceId: string, anchor: DOMRect) => void
  /** Imports events from a file into a calendar of this account; `sourceId` is the calendar picked at first. */
  onImport: (sourceId: string) => void
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  onRequestMacAccess: () => void
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  onOpenMacSettings: () => void
}

/** What a group in the sidebar gets: how it is dragged itself, and how its calendars are. */
type GroupProps = CalendarListProps & { drag: DragProps; bindDrag: BindDrag }

/**
 * Folds an account's calendars away, so a long list does not push the accounts under it out of view. It
 * only hides the list: the calendars stay shown or hidden, and their events stay in the calendar. While
 * the list is folded the button stays in view at the end of the heading, so the account does not look empty.
 */
function CollapseButton({
  name,
  collapsed,
  onCollapse,
}: {
  name: string
  collapsed: boolean
  onCollapse: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      className="account-remove account-collapse"
      title={collapsed ? 'Show calendars' : 'Hide calendars'}
      aria-label={`${collapsed ? 'Show' : 'Hide'} the calendars of ${name}`}
      aria-expanded={!collapsed}
      onClick={onCollapse}
    >
      <svg viewBox="0 0 16 16">
        <path d={collapsed ? 'M6 3.5 10.5 8 6 12.5' : 'M3.5 6 8 10.5 12.500 6'} />
      </svg>
    </button>
  )
}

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
  mutedCalendars,
  onToggleMuted,
  isVisible,
  onToggle,
  id,
  title,
  color,
  onColor,
  drag,
}: Pick<CalendarListProps, 'isVisible' | 'onToggle' | 'onColor' | 'mutedCalendars' | 'onToggleMuted'> & {
  id: string
  title: string
  color: string
  /** Absent where the row is dragged with what is around it. */
  drag?: DragProps
}): JSX.Element {
  const muted = mutedCalendars.includes(id)
  const label = muted ? 'Turn notifications on' : 'Turn notifications off'
  return (
    // The sidebar's right-click menu finds the calendar by data-source-id.
    <li className="account" data-source-id={id} style={{ '--ev': drawable(color) } as CSSProperties} {...drag}>
      <button
        type="button"
        className="account-toggle"
        role="checkbox"
        aria-checked={isVisible(id)}
        onClick={() => {
          onToggle(id)
        }}
      >
        <span className="swatch" />
        <span className="account-text">
          <span className="account-email" data-sidebar-name>
            {title}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="calendar-mute"
        data-muted={muted ? '' : undefined}
        title={label}
        aria-label={`${label} for ${title}`}
        onClick={() => onToggleMuted(id)}
      >
        {muted ? <MutedBell /> : <Bell />}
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

/**
 * The calendars of one account, or of one account in macOS Calendar: its name and buttons above them,
 * and the calendars, which can be folded away.
 */
function SourceGroup({
  name,
  label,
  calendars,
  groupKey,
  drag,
  children,
  ...props
}: GroupProps & {
  groupKey: string
  name: string
  /** Where the calendars come from, under the name. */
  label: string
  calendars: { id: string; title: string; color: string }[]
  /** The buttons before the one that folds the calendars away. */
  children: ReactNode
}): JSX.Element {
  const ids = calendars.map((c) => c.id)
  const collapsed = props.isCollapsed(groupKey)
  return (
    <li className="account-group" {...drag}>
      <div className="account account-header" data-group-header>
        <span className="account-text">
          <span className="account-email" data-sidebar-name>
            {name}
          </span>
          <span className="account-provider">{label}</span>
        </span>
        {children}
        <CollapseButton
          name={name}
          collapsed={collapsed}
          onCollapse={() => {
            props.onCollapse(groupKey)
          }}
        />
      </div>
      <ul className="account-list" hidden={collapsed}>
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

function AccountGroup({
  account,
  calendars,
  index,
  errors,
  ...props
}: GroupProps & {
  groupKey: string
  account: AccountWithCalendars
  calendars: AccountCalendar[]
  index: number
  errors: SourceError[]
}): JSX.Element {
  const own = errors.filter((e) => belongsTo(e.sourceId, account.id))
  return (
    <SourceGroup
      {...props}
      name={account.email}
      label={PROVIDER_LABELS[account.provider]}
      calendars={calendars.map((c) => ({ ...c, color: c.color ?? colorFor(index) }))}
    >
      {account.needsSignIn !== true && own.length > 0 && account.provider === 'icloud' && (
        <span
          className="account-warning"
          role="img"
          aria-label={own.map((e) => e.message).join('\n')}
          title={own.map((e) => e.message).join('\n')}
        >
          !
        </span>
      )}
      {(account.needsSignIn === true
        ? account.provider === 'icloud'
        : own.length > 0 && account.provider === 'google') && (
        <button
          type="button"
          className="account-warning"
          title={own.map((e) => e.message).join('\n')}
          aria-label={`Reconnect ${account.email}`}
          onClick={() => {
            props.onReconnect(account)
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
    </SourceGroup>
  )
}

/** Opens the steps that add calendars from another place. */
export function AddAccount({ onAdd }: Pick<CalendarListProps, 'onAdd'>): JSX.Element {
  return (
    <button type="button" id="add-account" className="add-account" onClick={onAdd}>
      <span className="plus" aria-hidden="true">
        +
      </span>
      Add an account
    </button>
  )
}

/** The field that shows another person's calendar, by name or address. */
export function PersonSearch({
  suggestions,
  onQuery,
  onLookUpPerson,
}: Pick<CalendarListProps, 'onLookUpPerson'> & {
  /** People that match what is typed. */
  suggestions: Contact[]
  /** Called with the text as it changes, to look for people. */
  onQuery: (text: string) => void
}): JSX.Element {
  const [address, setAddress] = useState('')
  const type = (text: string): void => {
    setAddress(text)
    onQuery(text)
  }
  const lookUp = (typed: string): void => {
    if (typed.trim() === '') return
    onLookUpPerson(typed)
    type('')
  }
  return (
    <div className="person-search" id="person-search">
      <svg className="person-search-icon" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" />
        <path d="m10.5 10.5 3 3" />
      </svg>
      <SearchList
        inputClassName="pl-7.5"
        type="email"
        autoFocus={false}
        placeholder="Show a person's calendar"
        inputLabel="Person's mail address"
        listLabel="Suggested people"
        query={address}
        onQuery={type}
        results={suggestions}
        keyOf={(contact) => contact.email}
        onPick={(contact) => {
          lookUp(contact.email)
        }}
        onSubmit={lookUp}
        // Over the lists below, as a list that drops down: they stay where they are.
        floating
      >
        {(contact) => <ContactLine contact={contact} typed={address} />}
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
              <CalendarRow {...props} id={person.id} title={person.title} color={props.colorOf(person.id)} />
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
            <div className="account account-header" data-group-header>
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
              <CalendarRow {...props} id={feed.id} title={feed.title} color={props.colorOf(feed.id)} />
            </ul>
          </li>
        ))}
      </ul>
    </li>
  )
}

/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
function MacGroup({
  account,
  calendars,
  ...props
}: GroupProps & { groupKey: string; account: string; calendars: MacCalendar[] }): JSX.Element {
  const name = macAccountName(account)
  return (
    <SourceGroup {...props} name={name} label="This Mac" calendars={calendars}>
      <ImportButton name={name} calendars={calendars} onImport={props.onImport} />
    </SourceGroup>
  )
}

/**
 * What stands in for the calendars on this Mac while MyCal may not read them, or could not.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
function MacAccess({
  mac,
  error,
  ...props
}: CalendarListProps & { mac: MacCalendars; error: string | undefined }): JSX.Element | null {
  let body: JSX.Element
  // oxlint-disable-next-line mycal/no-switch -- This code goes with the calendars on this Mac (#233).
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
  return Match.value(group).pipe(
    Match.discriminatorsExhaustive('kind')({
      account: ({ key, account, calendars, index }) => (
        <AccountGroup {...props} groupKey={key} account={account} calendars={calendars} index={index} />
      ),
      people: ({ calendars }) => <PeopleGroup {...props} people={calendars} />,
      feeds: ({ calendars }) => <FeedGroup {...props} feeds={calendars} />,
      mac: ({ key, account, calendars }) => (
        <MacGroup {...props} groupKey={key} account={account} calendars={calendars} />
      ),
    }),
  )
}

/**
 * The sidebar's calendar lists: a group per account, for other people, for links and per account on this
 * Mac. The user drags a group, or a calendar inside its group, to order them.
 */
export function CalendarList({
  groups,
  errors,
  mac,
  onReorder,
  ...props
}: CalendarListProps & {
  groups: SidebarGroup[]
  /** What went wrong per account or calendar; each is shown at its group. */
  errors: SourceError[]
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  mac: MacCalendars
  /** The group keys, or the calendars of one group, in their new order after a drag. */
  onReorder: (keys: string[]) => void
}): JSX.Element {
  const bindDrag = useDragOrder(onReorder)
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
      <MacAccess {...props} mac={mac} error={errors.find((e) => e.sourceId === 'mac')?.message} />
    </>
  )
}
