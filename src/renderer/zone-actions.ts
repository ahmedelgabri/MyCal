import { promptText } from './dialogs'
import { showMenu } from './menu'
import type { SettingsStore } from './settings'
import { LOCAL_ZONE, zoneOf } from './settings'
import type { ViewHandlers } from './view-options'
import { addZoneColumn, moveZoneColumn, removeZoneColumn } from './zone-columns'
import { openZonePicker } from './zone-picker'

/** The time zone corner's actions, kept in Settings. */
export function zoneHandlers(settings: SettingsStore): Omit<ViewHandlers, 'toggleAllDay'> {
  const columns = (): ReturnType<SettingsStore['get']>['zoneColumns'] => settings.get().zoneColumns
  return {
    async addZone(anchor) {
      const zone = await openZonePicker(anchor, settings.get().use24Hour)
      if (zone !== null) settings.update({ zoneColumns: addZoneColumn(columns(), zone) })
    },
    moveZone(from, to) {
      settings.update({ zoneColumns: moveZoneColumn(columns(), from, to) })
    },
    async zoneMenu(index) {
      const column = columns()[index]
      if (!column) return
      const choice = await showMenu([
        { id: 'rename', label: 'Rename…' },
        { id: 'remove', label: 'Remove', enabled: column.zone !== LOCAL_ZONE },
      ])
      if (choice === 'remove') settings.update({ zoneColumns: removeZoneColumn(columns(), index) })
      if (choice !== 'rename') return
      const label = await promptText(`Name for ${zoneOf(column).replaceAll('_', ' ')}`, 'Name', column.label)
      if (label !== null) settings.update({ zoneColumns: columns().with(index, { ...column, label }) })
    },
  }
}
