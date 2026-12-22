import { installBridge } from '../src/renderer/calendar-bridge'

declare global {
  interface Window {
    sendCalendar: (command: object) => Promise<unknown>
    receiveCalendar: (message: { channel: string; value?: unknown }) => void
  }
}

installBridge({
  send: async (name, request) => window.sendCalendar({ op: 'request', name, ...request }),
  receive(callback) {
    window.receiveCalendar = callback
  },
  flushed() {
    void window.sendCalendar({ op: 'flushed' })
  },
})
