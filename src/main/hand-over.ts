/**
 * One thing macOS hands MyCal from outside, such as a file opened in Finder or a link opened in another
 * app. MyCal can still be starting then, so it waits until the window takes it; a newer one replaces it.
 */
export interface HandOver<T> {
  give: (value: T) => void
  /** Called each time something is given, once the window side is ready to hear it. */
  onGiven: (listener: () => void) => void
  /** What was given, once; undefined when there is nothing. */
  take: () => T | undefined
}

export function handOver<T>(): HandOver<T> {
  let waiting: T | undefined
  let announce: (() => void) | undefined
  return {
    give(value) {
      waiting = value
      announce?.()
    },
    onGiven(listener) {
      announce = listener
    },
    take() {
      const value = waiting
      waiting = undefined
      return value
    },
  }
}
