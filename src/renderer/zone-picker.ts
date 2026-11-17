import { formatTime } from './dates'
import { searchZones, zoneCatalog, type ZoneEntry } from './zone-columns'

const MAX_RESULTS = 60

/**
 * A search box with zones listed as "Los Angeles · America" with their offset and current time.
 * Resolves with the picked zone ID, or null when dismissed.
 */
export async function openZonePicker(anchor: DOMRect, use24Hour: boolean): Promise<string | null> {
  const now = new Date()
  const catalog = zoneCatalog(now)
  const panel = document.createElement('div')
  panel.className = 'zone-picker'
  const search = document.createElement('input')
  search.type = 'search'
  search.placeholder = 'Search city, country or GMT+2'
  search.setAttribute('aria-label', 'Search time zones')
  const list = document.createElement('ul')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', 'Time zones')
  panel.append(search, list)
  document.body.append(panel)

  return new Promise((resolve) => {
    let results: ZoneEntry[] = []
    let active = 0

    const done = (zone: string | null): void => {
      document.removeEventListener('mousedown', outside)
      panel.remove()
      resolve(zone)
    }
    const outside = (e: MouseEvent): void => {
      if (!panel.contains(e.target as Node)) done(null)
    }

    const render = (): void => {
      results = searchZones(catalog, search.value).slice(0, MAX_RESULTS)
      active = Math.min(active, Math.max(results.length - 1, 0))
      list.replaceChildren(
        ...results.map((entry, i) => {
          const item = document.createElement('li')
          item.setAttribute('role', 'option')
          item.setAttribute('aria-selected', String(i === active))
          item.dataset['zone'] = entry.zone
          const name = document.createElement('span')
          name.className = 'zone-picker-name'
          name.textContent = entry.city
          const region = document.createElement('span')
          region.className = 'zone-picker-region'
          region.textContent = entry.region
          const offset = document.createElement('span')
          offset.className = 'zone-picker-offset'
          offset.textContent = `${entry.offset} · ${formatTime(now, use24Hour, undefined, entry.zone)}`
          item.append(name, region, offset)
          item.addEventListener('mousedown', (e) => {
            e.preventDefault()
            done(entry.zone)
          })
          return item
        }),
      )
      list.children[active]?.scrollIntoView({ block: 'nearest' })
    }

    search.addEventListener('input', () => {
      active = 0
      render()
    })
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        active = Math.min(Math.max(active + (e.key === 'ArrowDown' ? 1 : -1), 0), results.length - 1)
        render()
      } else if (e.key === 'Enter') {
        done(results[active]?.zone ?? null)
      } else if (e.key === 'Escape') {
        done(null)
      }
    })

    render()
    panel.style.left = `${Math.min(anchor.left, window.innerWidth - 340)}px`
    panel.style.top = `${Math.min(anchor.bottom + 4, window.innerHeight - 380)}px`
    search.focus()
    // Listen after this click finishes, or it would close the picker at once.
    setTimeout(() => {
      document.addEventListener('mousedown', outside)
    })
  })
}
