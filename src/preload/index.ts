import { contextBridge, ipcRenderer } from 'electron'

import { channels, type CalendarApi } from '../shared/api'

const api: CalendarApi = {
  listAccounts: () => ipcRenderer.invoke(channels.listAccounts),
  addAccount: (provider) => ipcRenderer.invoke(channels.addAccount, provider),
  removeAccount: (id) => ipcRenderer.invoke(channels.removeAccount, id),
  events: (start, end) => ipcRenderer.invoke(channels.events, start, end),
  createEvent: (sourceId, fields) => ipcRenderer.invoke(channels.createEvent, sourceId, fields),
  updateEvent: (change) => ipcRenderer.invoke(channels.updateEvent, change),
  deleteEvent: (sourceId, id, start, scope) => ipcRenderer.invoke(channels.deleteEvent, sourceId, id, start, scope),
  blockEvent: (source, fields, targetSourceId, mode) =>
    ipcRenderer.invoke(channels.blockEvent, source, fields, targetSourceId, mode),
  removeBlock: (block, start) => ipcRenderer.invoke(channels.removeBlock, block, start),
  macCalendars: () => ipcRenderer.invoke(channels.macCalendars),
  requestMacAccess: () => ipcRenderer.invoke(channels.requestMacAccess),
  openMacPrivacySettings: () => ipcRenderer.invoke(channels.openMacPrivacySettings),
  setCalendarColor: (sourceId, color) => ipcRenderer.invoke(channels.setCalendarColor, sourceId, color),
}

contextBridge.exposeInMainWorld('calendar', api)
