import { app, ipcMain, safeStorage, shell } from 'electron'
import path from 'node:path'
import { channels } from '../shared/api'
import type { EditScope, EventChange, EventFields, EventsResult, Provider } from '../shared/types'
import { createAccountService } from './accounts/service'
import { createAccountStore } from './accounts/store'
import { createEventKit, isMacSource } from './macos/eventkit'

const MAC_PRIVACY_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars'

function helperPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'eventkit-helper')
    : path.join(app.getAppPath(), 'resources', 'bin', 'eventkit-helper')
}

export function registerIpc(): void {
  const store = createAccountStore(path.join(app.getPath('userData'), 'accounts.json'), {
    encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
    decrypt: async (cipher) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))
      return { plain: result, stale: shouldReEncrypt }
    },
  })
  const accounts = createAccountService(store)
  const mac = createEventKit(helperPath())

  ipcMain.handle(channels.listAccounts, () => accounts.list())
  ipcMain.handle(channels.addAccount, (_e, provider: Provider) => accounts.add(provider))
  ipcMain.handle(channels.removeAccount, (_e, id: string) => accounts.remove(id))
  ipcMain.handle(channels.macCalendars, () => mac.calendars())
  ipcMain.handle(channels.requestMacAccess, () => mac.requestAccess())
  ipcMain.handle(channels.openMacPrivacySettings, () => shell.openExternal(MAC_PRIVACY_SETTINGS))

  ipcMain.handle(channels.createEvent, (_e, sourceId: string, fields: EventFields) =>
    isMacSource(sourceId) ? mac.createEvent(sourceId, fields) : accounts.createEvent(sourceId, fields),
  )
  ipcMain.handle(channels.updateEvent, (_e, change: EventChange) =>
    isMacSource(change.sourceId) ? mac.updateEvent(change) : accounts.updateEvent(change),
  )
  ipcMain.handle(channels.deleteEvent, (_e, sourceId: string, id: string, start: string, scope: EditScope) =>
    isMacSource(sourceId) ? mac.deleteEvent(id, start, scope) : accounts.deleteEvent(sourceId, id, scope),
  )

  ipcMain.handle(channels.setCalendarColor, async (_e, sourceId: string, color: string) => {
    if (isMacSource(sourceId)) {
      await mac.setCalendarColor(sourceId, color)
      return 'saved'
    }
    return (await accounts.setCalendarColor(sourceId, color)) ? 'saved' : 'local'
  })

  ipcMain.handle(channels.events, async (_e, start: string, end: string): Promise<EventsResult> => {
    const range = { start: new Date(start), end: new Date(end) }
    const results = await Promise.all([accounts.events(range), mac.events(range)])
    return {
      events: results.flatMap((r) => r.events),
      errors: results.flatMap((r) => r.errors),
    }
  })
}
