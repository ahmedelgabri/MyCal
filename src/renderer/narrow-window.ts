import { Atom } from 'effect/reactivity'

/** Under this width the window has no room for the sidebar, or for more than one column of hours. */
const NARROW = '(max-width: 720px)'

/** Whether the window is narrow now; it follows the window as it is resized. */
export const narrowWindow = Atom.keepAlive(
  Atom.make((get) => {
    const query = window.matchMedia(NARROW)
    const follow = (): void => {
      get.setSelf(query.matches)
    }
    query.addEventListener('change', follow)
    get.addFinalizer(() => {
      query.removeEventListener('change', follow)
    })
    return query.matches
  }),
)
