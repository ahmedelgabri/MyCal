import { createStore, useSelector } from '@tanstack/react-store'
import { Fragment, type JSX } from 'react'
import { flushSync } from 'react-dom'

const open = createStore<{ id: number; element: JSX.Element }[]>([])
let lastId = 0

/**
 * Shows a popup and resolves with the value it closes with, or null when dismissed.
 * The popup gets `close`, which it calls with its result.
 */
export async function openPopup<T>(build: (close: (value: T | null) => void) => JSX.Element): Promise<T | null> {
  const { promise, resolve } = Promise.withResolvers<T | null>()
  lastId += 1
  const id = lastId
  const close = (value: T | null): void => {
    open.setState((now) => now.filter((popup) => popup.id !== id))
    resolve(value)
  }
  // Drawn at once, so the caller's next line can already find the popup.
  flushSync(() => {
    open.setState((now) => [...now, { id, element: build(close) }])
  })
  return promise
}

/** Draws the popups that are open. The app has one of these. */
export function Popups(): JSX.Element {
  const popups = useSelector(open)
  return (
    <>
      {popups.map((popup) => (
        <Fragment key={popup.id}>{popup.element}</Fragment>
      ))}
    </>
  )
}
