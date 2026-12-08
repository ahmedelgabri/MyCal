import { Effect, Schedule } from 'effect'

/*
 * What a story does to an overlay to bring it to the state it shows, such as a list that is open. The
 * steps are events sent to the elements, not a user's clicks and keys: in the design mockup an overlay is
 * a still, and moving the focus there would scroll the page to it. The mockup runs the same steps in its
 * picture, from the story's `parameters.still`.
 */

/** The steps of a still, on the element the overlay draws in. */
export type Steps = (root: HTMLElement) => Effect.Effect<void, unknown>

/**
 * Where a story's overlay is. Shown by itself, an overlay draws over the story, in the page's body; in
 * the design mockup it draws in the picture's own element.
 */
const overlayRoot = (canvasElement: HTMLElement): HTMLElement =>
  canvasElement.id === 'storybook-root' ? canvasElement.ownerDocument.body : canvasElement

const LOOK_EVERY = '50 millis'
const GIVE_UP_AFTER = '3 seconds'

/** The element under `root` that matches `selector` and, with `text`, has those words, once it is drawn. */
function find(root: HTMLElement, selector: string, text?: string): Effect.Effect<HTMLElement, unknown> {
  const match = (): HTMLElement | undefined =>
    [...root.querySelectorAll<HTMLElement>(selector)].find(
      (element) => text === undefined || element.textContent.trim() === text,
    )
  return Effect.sync(match).pipe(
    Effect.flatMap((element) => (element ? Effect.succeed(element) : Effect.fail(selector))),
    Effect.retry(Schedule.spaced(LOOK_EVERY)),
    Effect.timeout(GIVE_UP_AFTER),
  )
}

/**
 * A press of the mouse. With no size, pressure or count, a press reads as one from the keyboard or a
 * screen reader, and a list then moves the focus to its item and scrolls the page to it.
 */
const pointer = (element: HTMLElement, names: string[]): void => {
  for (const name of names) {
    const init = { bubbles: true, cancelable: true, button: 0, detail: 1, width: 1, height: 1, pressure: 0.5 }
    element.dispatchEvent(
      name.startsWith('pointer')
        ? new PointerEvent(name, { ...init, pointerType: 'mouse' })
        : new MouseEvent(name, init),
    )
  }
}

export const click = (root: HTMLElement, selector: string, text?: string): Effect.Effect<void, unknown> =>
  find(root, selector, text).pipe(
    Effect.flatMap((element) =>
      Effect.sync(() => {
        element.click()
      }),
    ),
  )

/** Puts `text` in the field named `label`, as typing would, so React sees the change. */
export const type = (root: HTMLElement, label: string, text: string): Effect.Effect<void, unknown> =>
  find(root, `input[aria-label="${label}"]`).pipe(
    Effect.flatMap((field) =>
      Effect.sync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }),
    ),
  )

/** Opens the list named `label`, and with `option` picks that from it. */
export const openList = (root: HTMLElement, label: string, option?: string): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    pointer(yield* find(root, `[role="combobox"][aria-label="${label}"]`), ['pointerdown', 'mousedown', 'click'])
    if (option === undefined) return
    pointer(yield* find(root, '[role="option"]', option), ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
  })

/** A story's part that brings its overlay to the state it shows: run as its play, and kept for the mockup. */
export const withSteps = (
  steps: Steps,
): { parameters: { still: Steps }; play: (context: { canvasElement: HTMLElement }) => Promise<void> } => ({
  parameters: { still: steps },
  // oxlint-disable-next-line eslint/no-restricted-properties -- A story has no main process: Storybook shows a play that fails.
  play: async ({ canvasElement }) => Effect.runPromise(steps(overlayRoot(canvasElement))),
})
