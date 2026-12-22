import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { installBridge } from './calendar-bridge'

installBridge({
  send: async (name, request) => invoke('calendar', { name, ...request }),
  receive(callback) {
    void listen<{ channel: string; value?: unknown }>('calendar', ({ payload }) => {
      callback(payload)
    })
  },
  flushed() {
    void invoke('flushed')
  },
})

// AppKit does not use Chromium's -webkit-app-region CSS.
// oxlint-disable-next-line eslint/no-restricted-properties -- The native bridge and the document have the same lifetime.
document.addEventListener('mousedown', (event) => {
  const target = event.target
  if (event.button !== 0 || !(target instanceof Element) || target.closest('button, a, input, [role="button"]')) return
  if (getComputedStyle(target).getPropertyValue('--window-region').trim() !== 'drag') return
  const win = getCurrentWindow()
  if (event.detail === 2) void win.toggleMaximize()
  else void win.startDragging()
})
