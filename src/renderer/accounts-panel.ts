import type { Account, SourceError, Provider } from '../shared/types'
import { createSourceToggle } from './source-toggle'

interface Options {
  colorOf(sourceId: string): string
  isVisible(sourceId: string): boolean
  onToggle(sourceId: string): void
  onRemove(account: Account): void
  onReconnect(provider: Provider): void
}

const providerLabel: Record<Provider, string> = { google: 'Google', microsoft: 'Microsoft' }

export function createAccountsPanel(list: HTMLUListElement, options: Options) {
  let accounts: Account[] = []
  let errors = new Map<string, string>()

  function render(): void {
    list.replaceChildren(
      ...accounts.map((account) => {
        const item = document.createElement('li')
        item.className = 'account'
        item.style.setProperty('--ev', options.colorOf(account.id))

        item.append(
          createSourceToggle({
            label: account.email,
            detail: providerLabel[account.provider],
            checked: options.isVisible(account.id),
            onToggle: () => options.onToggle(account.id),
          }),
        )

        const error = errors.get(account.id)
        if (error) {
          const warn = document.createElement('button')
          warn.type = 'button'
          warn.className = 'account-warning'
          warn.title = `${error}\n\nClick to sign in again.`
          warn.setAttribute('aria-label', 'Sign in again')
          warn.textContent = '!'
          warn.addEventListener('click', () => options.onReconnect(account.provider))
          item.append(warn)
        }

        const remove = document.createElement('button')
        remove.type = 'button'
        remove.className = 'account-remove'
        remove.title = 'Remove account'
        remove.setAttribute('aria-label', `Remove ${account.email}`)
        remove.innerHTML = '<svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" /></svg>'
        remove.addEventListener('click', () => options.onRemove(account))
        item.append(remove)

        return item
      }),
    )
  }

  return {
    setAccounts(next: Account[]): void {
      accounts = next
      render()
    },
    setErrors(next: SourceError[]): void {
      errors = new Map(next.map((e) => [e.sourceId, e.message]))
      render()
    },
    render,
  }
}
