import type { JSX } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

/**
 * Renders a popup into its own container and resolves with the value it closes with, or null when dismissed.
 * The popup gets `close`, which it calls with its result.
 */
export async function openPopup<T>(build: (close: (value: T | null) => void) => JSX.Element): Promise<T | null> {
  const { promise, resolve } = Promise.withResolvers<T | null>()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const close = (value: T | null): void => {
    root.unmount()
    host.remove()
    resolve(value)
  }
  // Drawn at once, so the caller's next line can already find the popup.
  flushSync(() => {
    root.render(build(close))
  })
  return promise
}
