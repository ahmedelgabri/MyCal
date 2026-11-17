import type { Settings, SettingsStore } from './settings'

type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

function toggle(store: SettingsStore, key: BooleanSetting, label: string): HTMLLabelElement {
  const row = document.createElement('label')
  row.className = 'settings-row'
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.name = key
  input.checked = store.get()[key]
  input.addEventListener('change', () => {
    store.update({ [key]: input.checked })
  })
  const text = document.createElement('span')
  text.textContent = label
  row.append(text, input)
  return row
}

function section(title: string, ...rows: HTMLElement[]): HTMLElement {
  const el = document.createElement('section')
  el.className = 'settings-section'
  const heading = document.createElement('h3')
  heading.textContent = title
  el.append(heading, ...rows)
  return el
}

let open: HTMLDialogElement | undefined

/** Changes apply as soon as they are made; the window only closes. */
export function openSettings(store: SettingsStore): void {
  if (open?.open === true) return
  const dialog = document.createElement('dialog')
  dialog.className = 'dialog settings-dialog'
  dialog.setAttribute('aria-label', 'Settings')

  const title = document.createElement('h2')
  title.className = 'dialog-title'
  title.textContent = 'Settings'
  const done = document.createElement('button')
  done.type = 'button'
  done.className = 'dialog-button is-primary'
  done.textContent = 'Done'
  done.addEventListener('click', () => {
    dialog.close()
  })
  const actions = document.createElement('div')
  actions.className = 'dialog-actions'
  actions.append(done)

  dialog.append(
    title,
    section(
      'Events',
      toggle(store, 'showDeclined', 'Show declined events'),
      toggle(store, 'showWorkingLocation', 'Show working location'),
    ),
    actions,
  )
  dialog.addEventListener('close', () => {
    dialog.remove()
  })
  dialog.addEventListener('mousedown', (e) => {
    if (e.target === dialog) dialog.close()
  })
  document.body.append(dialog)
  dialog.showModal()
  open = dialog
}
