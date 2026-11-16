import { app, ipcMain, safeStorage } from 'electron'
import path from 'node:path'
import { channels } from '../shared/api'
import type { Provider } from '../shared/types'
import { createAccountService } from './accounts/service'
import { createAccountStore } from './accounts/store'

export function registerIpc(): void {
  const store = createAccountStore(path.join(app.getPath('userData'), 'accounts.json'), {
    encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
    decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64')),
  })
  const accounts = createAccountService(store)

  ipcMain.handle(channels.listAccounts, () => accounts.list())
  ipcMain.handle(channels.addAccount, (_e, provider: Provider) => accounts.add(provider))
  ipcMain.handle(channels.removeAccount, (_e, id: string) => accounts.remove(id))
  ipcMain.handle(channels.events, (_e, start: string, end: string) =>
    accounts.events({ start: new Date(start), end: new Date(end) }),
  )
}
