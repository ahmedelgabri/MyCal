import { Atom } from 'effect/reactivity'

import { askMain } from './asked-list'
import { calendar } from './calendar-api'

/** The MyCal version string from the main process, shared by the update banner and Settings. */
export const versionAtom = Atom.keepAlive(Atom.make(askMain(calendar.appVersion())))
