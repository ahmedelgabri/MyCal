import { createContext, use } from 'react'

/** What the toolbar sets beyond the theme: the sky, the hour it shows, and the side of the window's sidebar. */
export interface StoryLook {
  sky: boolean
  /** From 0 to 24. */
  hour: number
  sidebar: 'left' | 'right'
}

export const StoryLookContext = createContext<StoryLook>({ sky: true, hour: 12, sidebar: 'right' })

export const useStoryLook = (): StoryLook => use(StoryLookContext)

/**
 * Stops the clock at one moment for as long as a story shows, so a calendar has the same today, the
 * same past events and the same line for now at each visit. Returns what starts the clock again.
 */
export function stopClock(at: Date): () => void {
  const Real = globalThis.Date
  const time = at.getTime()
  // A Date made with no value is this moment; one made with a value is as always.
  globalThis.Date = new Proxy(Real, {
    construct: (target, args: unknown[]): Date => Reflect.construct(target, args.length === 0 ? [time] : args) as Date,
    get: (target, key, receiver): unknown => (key === 'now' ? (): number => time : Reflect.get(target, key, receiver)),
  })
  return (): void => {
    globalThis.Date = Real
  }
}
