import { formatTime } from './dates'
import { LOCAL_ZONE, MAX_ZONE_COLUMNS, zoneOf, type SettingsStore, type ZoneColumn } from './settings'

const ALL_ZONES = Intl.supportedValuesOf('timeZone')
const zoneName = (zone: string): string => zone.replaceAll('_', ' ')

function button(text: string, label: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'dialog-button is-small'
  el.textContent = text
  el.setAttribute('aria-label', label)
  el.disabled = disabled
  el.addEventListener('click', onClick)
  return el
}

/** "America/Los Angeles · 04:30": each zone with its current time, so picking the right one is easy. */
function zonePicker(
  column: ZoneColumn,
  index: number,
  use24Hour: boolean,
  onPick: (zone: string) => void,
): HTMLElement {
  if (column.zone === LOCAL_ZONE) {
    const local = document.createElement('span')
    local.className = 'settings-zone-local'
    local.textContent = `${zoneName(zoneOf(column))} (this Mac)`
    return local
  }
  const now = new Date()
  const select = document.createElement('select')
  select.setAttribute('aria-label', `Time zone ${index + 1}`)
  select.append(
    ...ALL_ZONES.map(
      (zone) =>
        new Option(
          `${zoneName(zone)} · ${formatTime(now, use24Hour, undefined, zone)}`,
          zone,
          false,
          zone === column.zone,
        ),
    ),
  )
  select.addEventListener('change', () => {
    onPick(select.value)
  })
  return select
}

/**
 * The hour columns of the time grid: up to four zones in the order they appear, this Mac's zone among them.
 * Each can have a friendly name, like "SF", and move left or right; added zones can be removed.
 */
export function timeZoneSettings(store: SettingsStore): HTMLElement {
  const el = document.createElement('section')
  el.className = 'settings-section'

  const render = (): void => {
    const { zoneColumns: columns, use24Hour } = store.get()
    const save = (next: ZoneColumn[]): void => {
      store.update({ zoneColumns: next })
      render()
    }
    const move = (from: number, to: number): void => {
      const next = [...columns]
      const [moved] = next.splice(from, 1)
      if (moved) save(next.toSpliced(to, 0, moved))
    }

    const heading = document.createElement('h3')
    heading.textContent = 'Time zones, left to right'

    const rows = columns.map((column, i) => {
      const row = document.createElement('div')
      row.className = 'settings-zone'
      const name = document.createElement('input')
      name.type = 'text'
      name.value = column.label
      name.placeholder = 'Name'
      name.setAttribute('aria-label', `Name for time zone ${i + 1}`)
      name.addEventListener('change', () => {
        save(columns.with(i, { ...column, label: name.value.trim() }))
      })
      row.append(
        zonePicker(column, i, use24Hour, (zone) => {
          save(columns.with(i, { ...column, zone }))
        }),
        name,
        button('←', `Move time zone ${i + 1} left`, () => move(i, i - 1), i === 0),
        button('→', `Move time zone ${i + 1} right`, () => move(i, i + 1), i === columns.length - 1),
        button('✕', `Remove time zone ${i + 1}`, () => save(columns.toSpliced(i, 1)), column.zone === LOCAL_ZONE),
      )
      return row
    })

    const add = button('Add time zone', 'Add time zone', () => {
      // New zones go first, to the left, as in Google Calendar.
      save([{ zone: 'UTC', label: '' }, ...columns])
    })
    add.className = 'dialog-button'
    add.hidden = columns.length >= MAX_ZONE_COLUMNS
    el.replaceChildren(heading, ...rows, add)
  }
  render()
  return el
}
