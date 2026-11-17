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

function choice<K extends keyof Settings>(
  store: SettingsStore,
  key: K,
  label: string,
  choices: { label: string; value: Settings[K] }[],
): HTMLLabelElement {
  const row = document.createElement('label')
  row.className = 'settings-row'
  const select = document.createElement('select')
  select.name = key
  select.append(...choices.map((c, i) => new Option(c.label, String(i), false, c.value === store.get()[key])))
  select.addEventListener('change', () => {
    const picked = choices[select.selectedIndex]
    if (picked) store.update({ [key]: picked.value })
  })
  const text = document.createElement('span')
  text.textContent = label
  row.append(text, select)
  return row
}

// November 1, 2026 is a Sunday, so day i of that week has getDay() === i.
const WEEKDAYS = Array.from({ length: 7 }, (_day, i) => ({
  label: new Date(2026, 10, 1 + i).toLocaleDateString(undefined, { weekday: 'long' }),
  value: i,
}))

function timeInput(store: SettingsStore, key: 'workStart' | 'workEnd', label: string): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'time'
  input.name = key
  input.value = store.get()[key]
  input.setAttribute('aria-label', label)
  input.addEventListener('change', () => {
    if (input.value !== '') store.update({ [key]: input.value })
  })
  return input
}

function workingHours(store: SettingsStore): HTMLDivElement {
  const row = document.createElement('div')
  row.className = 'settings-row'
  const text = document.createElement('span')
  text.textContent = 'Working hours'
  const times = document.createElement('span')
  times.className = 'settings-times'
  times.append(
    timeInput(store, 'workStart', 'Working hours start'),
    '–',
    timeInput(store, 'workEnd', 'Working hours end'),
  )
  row.append(text, times)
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

const MAX_EXTRA_ZONES = 3
const ALL_ZONES = Intl.supportedValuesOf('timeZone')
const zoneName = (zone: string): string => zone.replaceAll('_', ' ')

/** Up to three more time zones next to the local one; each row picks a zone or removes it. */
function timeZones(store: SettingsStore): HTMLElement {
  const el = document.createElement('section')
  el.className = 'settings-section'

  const render = (): void => {
    const zones = store.get().timeZones
    const save = (next: string[]): void => {
      store.update({ timeZones: next })
      render()
    }
    const heading = document.createElement('h3')
    heading.textContent = 'Time zones'
    const local = document.createElement('div')
    local.className = 'settings-row'
    local.textContent = `${zoneName(Intl.DateTimeFormat().resolvedOptions().timeZone)} (this Mac)`

    const rows = zones.map((zone, i) => {
      const row = document.createElement('div')
      row.className = 'settings-row'
      const select = document.createElement('select')
      select.setAttribute('aria-label', `Time zone ${i + 1}`)
      select.append(...ALL_ZONES.map((z) => new Option(zoneName(z), z, false, z === zone)))
      select.addEventListener('change', () => {
        save(zones.with(i, select.value))
      })
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'dialog-button'
      remove.textContent = 'Remove'
      remove.addEventListener('click', () => {
        save(zones.toSpliced(i, 1))
      })
      row.append(select, remove)
      return row
    })

    const add = document.createElement('button')
    add.type = 'button'
    add.className = 'dialog-button'
    add.textContent = 'Add time zone'
    add.hidden = zones.length >= MAX_EXTRA_ZONES
    add.addEventListener('click', () => {
      save([...zones, 'UTC'])
    })
    el.replaceChildren(heading, ...rows, local, add)
  }
  render()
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
      'Calendar',
      choice(store, 'weekStart', 'Week starts on', WEEKDAYS),
      choice(store, 'use24Hour', 'Time format', [
        { label: '24 hour (13:00)', value: true },
        { label: '12 hour (1:00 PM)', value: false },
      ]),
      toggle(store, 'showWeekends', 'Show weekends'),
      toggle(store, 'showWeekNumbers', 'Show week numbers'),
      toggle(store, 'shadeWorkingHours', 'Shade time outside working hours'),
      workingHours(store),
    ),
    section(
      'Events',
      toggle(store, 'showDeclined', 'Show declined events'),
      toggle(store, 'showWorkingLocation', 'Show working location'),
    ),
    timeZones(store),
    section(
      'Sidebar',
      choice(store, 'sidebarSide', 'Position', [
        { label: 'Right', value: 'right' },
        { label: 'Left', value: 'left' },
      ]),
      toggle(store, 'sidebarHidden', 'Hide sidebar (⌘\\)'),
      toggle(store, 'revealSidebarAtEdge', 'When hidden, show it at the window edge'),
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
