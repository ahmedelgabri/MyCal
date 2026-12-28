import { contextBridge, ipcRenderer } from 'electron'

import type { AskedBlocks, CalendarApi, CalendarBridge } from '../shared/api'
import { channels } from '../shared/channels'
import type { SyncStatus } from '../shared/types'

type Method = keyof CalendarApi

/**
 * ipcRenderer.invoke resolves to `any`. This ties each call to its CalendarApi method, so the
 * channel, the arguments and the answer's type all come from one place.
 */
async function invoke<K extends Method>(
  name: K,
  ...args: Parameters<CalendarApi[K]>
): Promise<Awaited<ReturnType<CalendarBridge[K]>>> {
  return ipcRenderer.invoke(channels[name], ...args) as Promise<Awaited<ReturnType<CalendarBridge[K]>>>
}

const api: CalendarBridge = {
  listAccounts: async (cached) => invoke('listAccounts', cached),
  addAccount: async (provider) => invoke('addAccount', provider),
  connectICloud: async (email, password, reconnectId) => invoke('connectICloud', email, password, reconnectId),
  removeAccount: async (id, deleteBlocks) => invoke('removeAccount', id, deleteBlocks),
  blocksFromAccount: async (id) => invoke('blocksFromAccount', id),
  heldBlocks: async () => invoke('heldBlocks'),
  answerHeldBlocks: async (choice, batch) => invoke('answerHeldBlocks', choice, batch),
  onHeldBlocks: (listener) => {
    ipcRenderer.on(channels.onHeldBlocks, (_event, held: AskedBlocks) => {
      listener(held)
    })
  },
  reconnectAccount: async (id) => invoke('reconnectAccount', id),
  onAccountsChanged: (listener) => {
    ipcRenderer.on(channels.onAccountsChanged, () => {
      listener()
    })
  },
  events: async (start, end) => invoke('events', start, end),
  createEvent: async (sourceId, fields) => invoke('createEvent', sourceId, fields),
  updateEvent: async (change) => invoke('updateEvent', change),
  dismissWriteIssue: async (key) => invoke('dismissWriteIssue', key),
  deleteEvent: async (sourceId, id, start, scope, notifyGuests, revision, uid) =>
    invoke('deleteEvent', sourceId, id, start, scope, notifyGuests, revision, uid),
  repeatOf: async (event, start) => invoke('repeatOf', event, start),
  lookUpPerson: async (address, saved) => invoke('lookUpPerson', address, saved),
  removePerson: async (sourceId) => invoke('removePerson', sourceId),
  savePerson: async (sourceId) => invoke('savePerson', sourceId),
  listFeeds: async () => invoke('listFeeds'),
  reopenSignIn: async () => invoke('reopenSignIn'),
  addFeed: async (link, title) => invoke('addFeed', link, title),
  previewFeed: async (link) => invoke('previewFeed', link),
  renameFeed: async (sourceId, title) => invoke('renameFeed', sourceId, title),
  removeFeed: async (sourceId) => invoke('removeFeed', sourceId),
  onFeedsChanged: (listener) => {
    ipcRenderer.on(channels.onFeedsChanged, () => {
      listener()
    })
  },
  setFeedRefreshMinutes: async (minutes) => invoke('setFeedRefreshMinutes', minutes),
  searchContacts: async (text) => invoke('searchContacts', text),
  searchPeople: async (text) => invoke('searchPeople', text),
  searchEvents: async (text) => invoke('searchEvents', text),
  searchPlaces: async (text, maps) => invoke('searchPlaces', text, maps),
  searchRooms: async (sourceId, text, start, end) => invoke('searchRooms', sourceId, text, start, end),
  requestMacContacts: async () => invoke('requestMacContacts'),
  macPlace: async (ask) => invoke('macPlace', ask),
  secondaryDates: async (kind, language, first) => invoke('secondaryDates', kind, language, first),
  openLocationPrivacySettings: async () => invoke('openLocationPrivacySettings'),
  moveEvent: async (event, start, targetSourceId) => invoke('moveEvent', event, start, targetSourceId),
  setWorkingLocation: async (event, change) => invoke('setWorkingLocation', event, change),
  respond: async (event, reply, scope, note) => invoke('respond', event, reply, scope, note),
  blockEvent: async (source, fields, targetSourceId, mode) =>
    invoke('blockEvent', source, fields, targetSourceId, mode),
  removeBlock: async (block, start, of) => invoke('removeBlock', block, start, of),
  macCalendars: async () => invoke('macCalendars'),
  requestMacAccess: async () => invoke('requestMacAccess'),
  openMacPrivacySettings: async () => invoke('openMacPrivacySettings'),
  setCalendarColor: async (sourceId, color) => invoke('setCalendarColor', sourceId, color),
  copyText: async (text) => invoke('copyText', text),
  appVersion: async () => invoke('appVersion'),
  copyDebugInfo: async () => invoke('copyDebugInfo'),
  googleClient: async () => invoke('googleClient'),
  saveGoogleClient: async (client) => invoke('saveGoogleClient', client),
  setMenuShortcuts: async (keys) => invoke('setMenuShortcuts', keys),
  setAppearance: async (appearance) => invoke('setAppearance', appearance),
  setDockIcon: async (png) => invoke('setDockIcon', png),
  setOpenAtLogin: async (openAtLogin) => invoke('setOpenAtLogin', openAtLogin),
  setNotifications: async (prefs) => invoke('setNotifications', prefs),
  setMenuBar: async (prefs) => invoke('setMenuBar', prefs),
  setCalendarList: async (calendars) => invoke('setCalendarList', calendars),
  noteProblem: async (message) => invoke('noteProblem', message),
  commandLine: async () => invoke('commandLine'),
  installCommandLine: async () => invoke('installCommandLine'),
  removeCommandLine: async () => invoke('removeCommandLine'),
  takeEventToShow: async () => invoke('takeEventToShow'),
  takeOpenedLink: async () => invoke('takeOpenedLink'),
  testNotification: async () => invoke('testNotification'),
  setAutomaticUpdates: async (enabled, source) => invoke('setAutomaticUpdates', enabled, source),
  checkForUpdate: async () => invoke('checkForUpdate'),
  readyUpdate: async () => invoke('readyUpdate'),
  onUpdateReady: (listener) => {
    ipcRenderer.on(channels.onUpdateReady, () => {
      listener()
    })
  },
  restartToUpdate: async () => invoke('restartToUpdate'),
  openNotificationSettings: async () => invoke('openNotificationSettings'),
  onShowEvent: (listener) => {
    ipcRenderer.on(channels.onShowEvent, () => {
      listener()
    })
  },
  onNotice: (listener) => {
    ipcRenderer.on(channels.onNotice, (_event, message: string) => {
      listener(message)
    })
  },
  syncStatus: async () => invoke('syncStatus'),
  onSyncStatus: (listener) => {
    ipcRenderer.on(channels.onSyncStatus, (_event, status: SyncStatus) => {
      listener(status)
    })
  },
  onMacCalendarsChanged: (listener) => {
    ipcRenderer.on(channels.onMacCalendarsChanged, () => {
      listener()
    })
  },
  onQuit: (listener) => {
    ipcRenderer.on(channels.onQuit, () => {
      void listener().finally(() => {
        ipcRenderer.send(channels.onQuit)
      })
    })
  },
  onEventsChanged: (listener) => {
    ipcRenderer.on(channels.onEventsChanged, () => {
      listener()
    })
  },
  onToggleSidebar: (listener) => {
    ipcRenderer.on(channels.onToggleSidebar, () => {
      listener()
    })
  },
  onRefresh: (listener) => {
    ipcRenderer.on(channels.onRefresh, () => {
      listener()
    })
  },
  refresh: async () => invoke('refresh'),
  onImport: (listener) => {
    ipcRenderer.on(channels.onImport, () => {
      listener()
    })
  },
  onImportFile: (listener) => {
    ipcRenderer.on(channels.onImportFile, () => {
      listener()
    })
  },
  takeImportFile: async () => invoke('takeImportFile'),
  chooseImportFile: async () => invoke('chooseImportFile'),
  readImport: async (name, text) => invoke('readImport', name, text),
  importEvents: async (sourceId, events, again) => invoke('importEvents', sourceId, events, again),
  onZoom: (listener) => {
    ipcRenderer.on(channels.onZoom, (_event, step: number) => {
      listener(step)
    })
  },
  onOpenCommandMenu: (listener) => {
    ipcRenderer.on(channels.onOpenCommandMenu, () => {
      listener()
    })
  },
  onCheckForUpdates: (listener) => {
    ipcRenderer.on(channels.onCheckForUpdates, () => {
      listener()
    })
  },
  onOpenSettings: (listener) => {
    ipcRenderer.on(channels.onOpenSettings, () => {
      listener()
    })
  },
}

contextBridge.exposeInMainWorld('calendarBridge', api)
