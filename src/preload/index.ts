import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('calendar', {})
