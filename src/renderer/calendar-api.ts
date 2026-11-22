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
