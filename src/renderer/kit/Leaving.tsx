import { createContext, use } from 'react'

/**
 * How what shows an overlay tells it to go. An overlay that is taken off the page at once cannot animate
 * its leaving, so it is told that it is `leaving`, closes in its own time, and says when it is `gone`.
 */
export interface Leaving {
  leaving: boolean
  gone: () => void
}

const STAYING: Leaving = {
  leaving: false,
  gone: () => {
    // An overlay nobody asked to leave has nobody to tell.
  },
}

export const LeavingContext = createContext<Leaving>(STAYING)

export const useLeaving = (): Leaving => use(LeavingContext)
