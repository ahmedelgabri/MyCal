import { Atom } from 'effect/reactivity'

import { mediaMatches } from './dom-effects-more'

/** Under this width the window has no room for the sidebar, or for more than one column of hours. */
const NARROW = '(max-width: 720px)'

/** Whether the window is narrow now; it follows the window as it is resized. */
export const narrowWindow = Atom.keepAlive(mediaMatches(NARROW))
