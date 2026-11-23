import { channels, type Answer, type CalendarApi, type CalendarBridge } from '../shared/api'
import { received } from '../shared/errors'

function unwrap<T>(answer: Answer<T>): T {
  if (answer.ok) return answer.value
  throw received(answer.error)
}

/**
 * `CalendarApi` over the preload's bridge: a request resolves with its value, or rejects with the typed
 * error the main process failed with, such as `ApiError` or `Offline`.
 */
export function overBridge(bridge: CalendarBridge): CalendarApi {
  const methods = (Object.keys(channels) as (keyof CalendarApi)[]).map((name) => {
    const method = bridge[name] as (...args: unknown[]) => unknown
    return [
      name,
      (...args: unknown[]): unknown => {
        const result = method(...args)
        // Requests answer a Promise; listeners, such as `onRefresh`, answer nothing.
        return result instanceof Promise ? result.then(unwrap) : result
      },
    ]
  })
  return Object.fromEntries(methods) as CalendarApi
}

/**
 * Electron wraps errors from the main process; people only need the original message. The wrapper names
 * the error's class, such as `Error` or a typed error like `ApiError`.
 */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (?:\w+: )?/u, '')
}
