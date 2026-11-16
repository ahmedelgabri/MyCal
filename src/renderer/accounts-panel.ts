import type { AccountWithCalendars, Provider, SourceError } from '../shared/types'
import { colorFor } from './colors'
import { createColorButton, createSourceToggle } from './source-toggle'

interface Options {
  isVisible(sourceId: string): boolean
  onToggle(sourceId: string): void
  onRemove(account: AccountWithCalendars): void
  onReconnect(provider: Provider): void
  onColor(sourceId: string, anchor: DOMRect): void
  /** A color kept only in MyCal, for providers that cannot store one. */
  colorOverride(sourceId: string): string | undefined
}

const providerLabel: Record<Provider, string> = { google: 'Google', microsoft: 'Microsoft' }

const belongsTo = (sourceId: string, accountId: string): boolean =>
  sourceId === accountId || sourceId.startsWith(`${accountId}/`)

export function createAccountsPanel(list: HTMLUListElement, options: Options) {
  let accounts: AccountWithCalendars[] = []
  // Listing calendars and loading events fail independently; keep both so neither hides the other.
  let listErrors: SourceError[] = []
  let eventErrors: SourceError[] = []
  let colors = new Map<string, string>()

  function header(account: AccountWithCalendars): HTMLElement {
    const row = document.createElement('div')
    row.className = 'account account-header'

    const text = document.createElement('span')
    text.className = 'account-text'
    const email = document.createElement('span')
    email.className = 'account-email'
    email.textContent = account.email
    const provider = document.createElement('span')
    provider.className = 'account-provider'
    provider.textContent = providerLabel[account.provider]
    text.append(email, provider)
    row.append(text)

    const errors = [...listErrors, ...eventErrors].filter((e) => belongsTo(e.sourceId, account.id))
    if (errors.length > 0) {
      const warn = document.createElement('button')
      warn.type = 'button'
      warn.className = 'account-warning'
      warn.title = `${errors.map((e) => e.message).join('\n')}\n\nClick to sign in again.`
      warn.setAttribute('aria-label', 'Sign in again')
      warn.textContent = '!'
      warn.addEventListener('click', () => options.onReconnect(account.provider))
      row.append(warn)
    }

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'account-remove'
    remove.title = 'Remove account'
    remove.setAttribute('aria-label', `Remove ${account.email}`)
    remove.innerHTML = '<svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" /></svg>'
    remove.addEventListener('click', () => options.onRemove(account))
    row.append(remove)

    return row
  }

  function render(): void {
    list.replaceChildren(
      ...accounts.map((account) => {
        const group = document.createElement('li')
        group.className = 'account-group'

        const calendars = document.createElement('ul')
        calendars.className = 'account-list'
        calendars.append(
          ...account.calendars.map((calendar) => {
            const item = document.createElement('li')
            item.className = 'account'
            item.style.setProperty('--ev', colors.get(calendar.id)!)
            item.append(
              createSourceToggle({
                label: calendar.title,
                checked: options.isVisible(calendar.id),
                onToggle: () => options.onToggle(calendar.id),
              }),
              createColorButton(calendar.title, (anchor) => options.onColor(calendar.id, anchor)),
            )
            return item
          }),
        )

        group.append(header(account), calendars)
        return group
      }),
    )
  }

  return {
    setAccounts(next: AccountWithCalendars[], errors: SourceError[]): void {
      accounts = next
      listErrors = errors
      // A local choice wins, then the provider's color; the rest take the palette by account order.
      colors = new Map(
        next.flatMap((account, i) =>
          account.calendars.map((c) => [c.id, options.colorOverride(c.id) ?? c.color ?? colorFor(i)] as const),
        ),
      )
      render()
    },
    setErrors(errors: SourceError[]): void {
      eventErrors = errors
      render()
    },
    colorOf(sourceId: string): string | undefined {
      return colors.get(sourceId)
    },
    writableCalendars(): { sourceId: string; label: string; color: string }[] {
      return accounts.flatMap((account) =>
        account.calendars
          .filter((c) => c.writable)
          .map((c) => ({ sourceId: c.id, label: `${c.title} · ${account.email}`, color: colors.get(c.id)! })),
      )
    },
    labelOf(sourceId: string): { calendar: string; account: string } | undefined {
      for (const account of accounts) {
        const calendar = account.calendars.find((c) => c.id === sourceId)
        if (calendar) return { calendar: calendar.title, account: account.email }
      }
      return undefined
    },
    render,
  }
}
