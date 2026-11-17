import { useEffect, useLayoutEffect, type JSX, type RefObject } from 'react'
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

/**
 * Closes a popup on Escape or a pointer press outside `inside`. It starts listening after the event that
 * opened the popup, which would otherwise close it at once.
 */
export function useDismiss(inside: (target: Node) => boolean, onDismiss: () => void): void {
  useEffect(() => {
    const outside = (e: PointerEvent): void => {
      if (!inside(e.target as Node)) onDismiss()
    }
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onDismiss()
    }
    const start = setTimeout(() => {
      document.addEventListener('pointerdown', outside, true)
      document.addEventListener('keydown', escape)
    })
    return (): void => {
      clearTimeout(start)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [inside, onDismiss])
}

/** Puts a fixed popup at a point, moved back inside the window if it would overflow it. */
export function usePlacement(ref: RefObject<HTMLElement | null>, x: number, y: number): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`
    el.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`
  }, [ref, x, y])
}
