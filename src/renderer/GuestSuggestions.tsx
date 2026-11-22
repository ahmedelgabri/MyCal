import { Effect } from 'effect'

import { GuestSuggestionsSetup } from './kit/forms/GuestSuggestionsSetup'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'
import { agreed, request } from './user-action'

/**
 * Turns guest suggestions on: explains what MyCal will read and what the user's Google project needs,
 * then signs in again to each account so the user can allow it. Answers what to tell the user, or null
 * when the user cancels.
 */
export const enableGuestSuggestions = async (store: SettingsStore): Promise<string | null> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { accounts } = yield* request(async () => window.calendar.listAccounts())
      yield* agreed(async () => {
        const go = await openPopup<boolean>((close) => (
          <GuestSuggestionsSetup
            copy={(text) => {
              void window.calendar.copyText(text)
            }}
            accounts={accounts.map((a) => a.email)}
            close={close}
          />
        ))
        return go === true
      })
      // The main process must know before the sign-ins, so they ask for the extra permissions.
      yield* request(async () => window.calendar.setContactSuggestions(true))
      store.update({ suggestGuests: true })
      // One browser sign-in at a time; two at once would land on one page.
      const failed = yield* Effect.forEach(accounts, (account) =>
        request(async () => window.calendar.reconnectAccount(account.id)).pipe(
          Effect.as<string[]>([]),
          Effect.catchTag('RequestFailed', (error) => Effect.succeed([`${account.email}: ${error.message}`])),
        ),
      )
      const read = (yield* request(async () => window.calendar.listAccounts())).accounts.filter(
        (a) => a.contacts === true,
      ).length
      if (failed.flat().length > 0) return `Guest suggestions: ${failed.flat().join('\n')}`
      return read === accounts.length
        ? 'Guest suggestions are on.'
        : `Guest suggestions are on for ${read} of ${accounts.length} accounts. The others did not allow MyCal to read contacts.`
    }).pipe(
      Effect.catchTags({
        Cancelled: () => Effect.succeed(null),
        RequestFailed: (error) => Effect.succeed(error.message),
      }),
    ),
  )
