import { contextBridge, ipcRenderer } from 'electron'
import { channels, type CalendarApi } from '../shared/api'

const api: CalendarApi = {
  listAccounts: () => ipcRenderer.invoke(channels.listAccounts),
  addAccount: (provider) => ipcRenderer.invoke(channels.addAccount, provider),
  removeAccount: (id) => ipcRenderer.invoke(channels.removeAccount, id),
  events: (start, end) => ipcRenderer.invoke(channels.events, start, end),
  macCalendars: () => ipcRenderer.invoke(channels.macCalendars),
  requestMacAccess: () => ipcRenderer.invoke(channels.requestMacAccess),
  openMacPrivacySettings: () => ipcRenderer.invoke(channels.openMacPrivacySettings),
}

contextBridge.exposeInMainWorld('calendar', api)
