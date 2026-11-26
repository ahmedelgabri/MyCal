import { Effect } from 'effect'

import { signInAgain } from './GuestSuggestions'
import { Question } from './kit/forms/FormDialog'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'
import { agreed, request } from './user-action'

/**
 * Turns on the Workspace's list of rooms: says what it needs, then signs in again to each Google account
 * so the user can allow it. Answers what to tell the user, or null when the user cancels.
 */
export const enableWorkspaceRooms = async (store: SettingsStore): Promise<string | null> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const google = (yield* request(async () => window.calendar.listAccounts())).accounts.filter(
        (account) => account.provider === 'google',
      )
      yield* agreed(async () => {
        const go = await openPopup<true>((close) => (
          <Question
            title="Rooms from your Workspace"
            description="MyCal asks Google for your Workspace's list of rooms. Google gives it only to a Workspace admin, or to someone an admin let see it; without it, MyCal offers the room calendars you added in Google Calendar. Your Google project needs the Admin SDK API turned on. MyCal signs in to each Google account again to ask."
            answers={[{ label: 'Continue', value: true, look: 'primary' }]}
            onAnswer={close}
          />
        ))
        return go === true
      })
      // The main process must know before the sign-ins, so they ask for the extra permission.
      yield* request(async () => window.calendar.setWorkspaceRooms(true))
      store.update({ workspaceRooms: true })
      const failed = yield* signInAgain(google)
      return failed.length > 0 ? `Rooms: ${failed.join('\n')}` : 'MyCal asks your Workspace for its rooms.'
    }).pipe(
      Effect.catchTags({
        Cancelled: () => Effect.succeed(null),
        RequestFailed: (error) => Effect.succeed(error.message),
      }),
    ),
  )
