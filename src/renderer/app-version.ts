import { Atom } from 'effect/reactivity'

import { askMain } from './asked-list'

/** The MyCal that runs. It does not change while the window is open. */
export const versionAtom = Atom.keepAlive(Atom.make(askMain(async () => window.calendar.appVersion())))
