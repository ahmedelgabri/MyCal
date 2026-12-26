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

// The app gives WebKit a language with the Mac's region, which only its date and time fields should follow.
// The page's texts name no locale and mean the language alone, as in Electron.
const language = window.calendarLanguage
for (const name of [
  'Collator',
  'DateTimeFormat',
  'ListFormat',
  'NumberFormat',
  'PluralRules',
  'RelativeTimeFormat',
] as const) {
  const spoken = (args: unknown[]): unknown[] => [args[0] ?? language, ...args.slice(1)]
  Reflect.set(
    Intl,
    name,
    new Proxy<object>(Intl[name], {
      construct: (Format: new (...args: unknown[]) => object, args) => new Format(...spoken(args)),
      apply: (Format: (...args: unknown[]) => unknown, self, args) => Reflect.apply(Format, self, spoken(args)),
    }),
  )
}
for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const) {
  const format = Date.prototype[name]
  // oxlint-disable-next-line eslint/no-extend-native -- Only the default changes, and libraries use it too.
  Date.prototype[name] = function (this: Date, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return format.call(this, locale ?? language, options)
  }
}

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
