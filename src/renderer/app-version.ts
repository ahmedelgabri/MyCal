import { Atom } from 'effect/reactivity'

import { askMain } from './asked-list'
import { calendar } from './calendar-api'

/** The installed version shown in Settings. */
export const versionAtom = Atom.keepAlive(Atom.make(askMain(calendar.appVersion())))
