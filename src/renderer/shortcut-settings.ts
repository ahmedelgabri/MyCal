import type { SettingsStore } from './settings'
import { displayKey, keyFromEvent, resolveShortcuts, SHORTCUTS, type ShortcutAction } from './shortcut-keys'

/**
 * One row per action with its key. Click a key, then press the new one; Escape cancels. A key already in
 * use moves to the new action, and the action that had it is left without one.
 */
export function shortcutSettings(store: SettingsStore): HTMLElement {
  const el = document.createElement('section')
  el.className = 'settings-section'

  const render = (): void => {
    const keys = resolveShortcuts(store.get().shortcuts)
    const heading = document.createElement('h3')
    heading.textContent = 'Keyboard shortcuts'

    const rows = SHORTCUTS.map(({ action, label }) => {
      const row = document.createElement('div')
      row.className = 'settings-row'
      const text = document.createElement('span')
      text.textContent = label
      const key = document.createElement('button')
      key.type = 'button'
      key.className = 'shortcut-key'
      key.textContent = keys[action] === '' ? 'None' : displayKey(keys[action])
      key.setAttribute('aria-label', `Shortcut for ${label}`)
      key.addEventListener('click', () => {
        key.textContent = 'Press keys…'
        key.classList.add('is-recording')
        const record = (e: KeyboardEvent): void => {
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Escape') {
            window.removeEventListener('keydown', record, true)
            render()
            return
          }
          const pressed = keyFromEvent(e)
          if (pressed === null) return
          window.removeEventListener('keydown', record, true)
          const next: Partial<Record<ShortcutAction, string>> = { ...store.get().shortcuts, [action]: pressed }
          for (const other of SHORTCUTS) {
            if (other.action !== action && keys[other.action] === pressed) next[other.action] = ''
          }
          store.update({ shortcuts: next })
          render()
        }
        window.addEventListener('keydown', record, true)
      })
      row.append(text, key)
      return row
    })

    const reset = document.createElement('button')
    reset.type = 'button'
    reset.className = 'dialog-button'
    reset.textContent = 'Restore default shortcuts'
    reset.addEventListener('click', () => {
      store.update({ shortcuts: {} })
      render()
    })
    el.replaceChildren(heading, ...rows, reset)
  }
  render()
  return el
}
