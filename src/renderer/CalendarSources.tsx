import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useRef } from 'preact/hooks'

import type { AccountWithCalendars, MacCalendars, Provider, SourceError } from '../shared/types'
import { colorFor } from './colors'
import { accountsQuery, macAccountName, macCalendarsQuery, NO_MAC_CALENDARS, type Sources } from './sources'

const PROVIDER_LABELS: Record<Provider, string> = { google: 'Google' }

const belongsTo = (sourceId: string, accountId: string): boolean =>
  sourceId === accountId || sourceId.startsWith(`${accountId}/`)

export interface CalendarSourcesProps {
  sources: Sources
  onAddAccount: (provider: Provider) => void
  onRemoveAccount: (account: AccountWithCalendars) => void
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
    <li class="account" data-source-id={id} style={{ '--ev': color }}>
      <button
        type="button"
        class="account-toggle"
        role="checkbox"
        aria-checked={sources.isVisible(id)}
        onClick={() => {
          sources.toggle(id)
        }}
      >
        <span class="swatch" />
        <span class="account-text">
          <span class="account-email">{title}</span>
        </span>
      </button>
      <button
        type="button"
        class="calendar-color"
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
    <li class="account-group">
      <div class="account account-header">
        <span class="account-text">
          <span class="account-email">{account.email}</span>
          <span class="account-provider">{PROVIDER_LABELS[account.provider]}</span>
        </span>
        {own.length > 0 && (
          <button
            type="button"
            class="account-warning"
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
          class="account-remove"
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
      <ul class="account-list">
        {account.calendars.map((c) => (
          <CalendarRow key={c.id} {...props} id={c.id} title={c.title} color={c.color ?? colorFor(index)} />
        ))}
      </ul>
    </li>
  )
}

function AddAccount({ onAddAccount }: Pick<CalendarSourcesProps, 'onAddAccount'>): JSX.Element {
  const details = useRef<HTMLDetailsElement>(null)
  return (
    <details class="add-account" id="add-account" ref={details}>
      <summary>
        <span class="plus" aria-hidden="true">
          +
        </span>
        Add calendar account
      </summary>
      <div class="menu">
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
      </div>
    </details>
  )
}

function MacSection({ mac, ...props }: CalendarSourcesProps & { mac: MacCalendars }): JSX.Element | null {
  const error = props.sources.eventErrors.value.find((e) => e.sourceId === 'mac')?.message
  let body: JSX.Element | JSX.Element[]
  switch (mac.access) {
    case 'unsupported':
      return null
    case 'notDetermined':
      body = (
        <button type="button" class="sidebar-action" onClick={props.onRequestMacAccess}>
          Connect calendars on this Mac
        </button>
      )
      break
    case 'denied':
    case 'writeOnly':
      body = (
        <>
          <p class="sidebar-note">Calendar access is off for this app.</p>
          <button type="button" class="sidebar-action" onClick={props.onOpenMacSettings}>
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
              <div class="calendar-group">{macAccountName(account)}</div>
              <ul class="account-list">
                {calendars.map((c) => (
                  <CalendarRow key={c.id} {...props} id={c.id} title={c.title} color={c.color} />
                ))}
              </ul>
            </div>
          ))}
          {error !== undefined && <p class="sidebar-note">{error}</p>}
        </>
      )
      break
    default: {
      const unhandled: never = mac.access
      throw new TypeError(`Unknown calendar access: ${String(unhandled)}`)
    }
  }
  return (
    <section class="calendars" id="mac-section">
      <h2 class="section-title">This Mac</h2>
      <div id="mac-calendars">{body}</div>
    </section>
  )
}

/** The sidebar's calendar lists: one group per account, then the calendars on this Mac. */
export function CalendarSources(props: CalendarSourcesProps): JSX.Element {
  const accounts = useQuery(accountsQuery).data
  const mac = useQuery(macCalendarsQuery).data ?? NO_MAC_CALENDARS
  // Listing calendars and loading events fail independently; show both so neither hides the other.
  const errors = [...(accounts?.errors ?? []), ...props.sources.eventErrors.value]
  // Reading the signal here draws the rows again when a calendar is shown or hidden.
  void props.sources.hidden.value
  return (
    <>
      <section class="calendars">
        <h2 class="section-title">Calendars</h2>
        <ul class="account-list" id="account-list">
          {(accounts?.accounts ?? []).map((account, i) => (
            <AccountGroup key={account.id} {...props} account={account} index={i} errors={errors} />
          ))}
        </ul>
        <AddAccount onAddAccount={props.onAddAccount} />
      </section>
      <MacSection {...props} mac={mac} />
    </>
  )
}
