import { Effect } from 'effect'

import { promptText, openZonePicker } from './Dialogs'
import type { ViewHandlers } from './grid/HourAxis'
import { showMenu } from './Menu'
import { zoneMenu } from './menu-items'
import type { SettingsStore } from './settings'
import { zoneOf } from './settings'
import { addZoneColumn, moveZoneColumn, removeZoneColumn } from './zone-columns'

/** The time zone corner's actions, kept in Settings. */
export function zoneHandlers(settings: Pick<SettingsStore, 'get' | 'update'>): Omit<ViewHandlers, 'toggleAllDay'> {
  const columns = (): ReturnType<SettingsStore['get']>['zoneColumns'] => settings.get().zoneColumns
  return {
    addZone: (anchor) =>
      openZonePicker(anchor, settings.get().use24Hour).pipe(
        Effect.flatMap((zone) =>
          Effect.sync(() => {
            if (zone !== null) settings.update({ zoneColumns: addZoneColumn(columns(), zone) })
          }),
        ),
      ),
    moveZone(from, to) {
      settings.update({ zoneColumns: moveZoneColumn(columns(), from, to) })
    },
    zoneMenu: (index) =>
      Effect.gen(function* () {
        const column = columns()[index]
        if (!column) return
        const choice = yield* showMenu(zoneMenu(column.zone))
        if (choice === 'remove') settings.update({ zoneColumns: removeZoneColumn(columns(), index) })
        if (choice !== 'rename') return
        const label = yield* promptText(`Name for ${zoneOf(column).replaceAll('_', ' ')}`, 'Name', column.label)
        if (label !== null) settings.update({ zoneColumns: columns().with(index, { ...column, label }) })
      }),
  }
}
