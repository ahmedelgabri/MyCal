import type { CalendarBridge } from '../shared/api'
import { channels, isRequest } from '../shared/channels'
import { packArgs } from '../shared/transport'

type Listener = (value: unknown) => void | Promise<void>

interface Message {
  channel: string
  value?: unknown
}
interface Transport {
  send: (name: string, request: ReturnType<typeof packArgs>) => Promise<unknown>
  receive: (callback: (message: Message) => void) => void
  flushed: () => void
}

export function installBridge(transport: Transport): void {
  const listeners = new Map<string, Set<Listener>>()

  transport.receive(({ channel, value }) => {
    const calls = [...(listeners.get(channel) ?? [])].map(async (listener) => listener(value))
    if (channel === channels.onQuit)
      void Promise.all(calls).finally(() => {
        transport.flushed()
      })
  })

  function subscribe(channel: string, listener: Listener): void {
    const handlers = listeners.get(channel) ?? new Set<Listener>()
    handlers.add(listener)
    listeners.set(channel, handlers)
  }

  window.calendarBridge = Object.fromEntries(
    Object.entries(channels).map(([name, channel]) => [
      name,
      isRequest(name)
        ? async (...args: unknown[]): Promise<unknown> => transport.send(name, packArgs(args))
        : (listener: Listener): void => subscribe(channel, listener),
    ]),
  ) as unknown as CalendarBridge
}
