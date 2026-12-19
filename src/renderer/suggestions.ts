import { Effect } from 'effect'
import { useState } from 'react'

import type { CalendarEvent, Contact, PlaceSuggestion, RoomSuggestion } from '../shared/types'
import { calendar, type RequestFailed } from './calendar-api'
import { useScoped } from './dom-effects'
import type { LocationQuery } from './kit/forms/EventForm'
import { savedSettings } from './settings'

// One function each for as long as the window lives, so a search runs again only when the text changes.
const searchContacts = (text: string): Effect.Effect<Contact[], RequestFailed> =>
  text.trim() === '' ? Effect.succeed([]) : calendar.searchContacts(text)

/** What `search` answers for the query, kept up to date as the query changes. */
function useSearch<Q, T, E>(search: (query: Q) => Effect.Effect<T[], E>, query: Q): T[] {
  const [found, setFound] = useState<{ query: Q; answer: T[] }>()
  // A newer query ends the search for the older one, so a late answer for text typed over is never shown.
  useScoped(
    () =>
      search(query).pipe(
        Effect.flatMap((answer) =>
          Effect.sync(() => {
            setFound({ query, answer })
          }),
        ),
        // A search that fails suggests nothing; the field works without suggestions.
        Effect.ignore,
      ),
    [search, query],
  )
  // An old result must not remain selectable while the new query is in flight.
  return found && found.query === query ? found.answer : []
}

/**
 * People whose name or mail address has the text, from the contacts MyCal may read. Empty while guest
 * suggestions are off in Settings.
 */
export const useContactSuggestions = (text: string): Contact[] => useSearch(searchContacts, text)

// The query's scope closes on the next keystroke, before a pending lookup reaches the main process.
const afterTyping =
  <T>(search: (text: string) => Effect.Effect<T[], RequestFailed>) =>
  (text: string): Effect.Effect<T[], RequestFailed> =>
    text.trim() === '' ? Effect.succeed([]) : Effect.delay(search(text), '80 millis')

const searchPeople = afterTyping(calendar.searchPeople)
const searchEvents = afterTyping(calendar.searchEvents)

/** People that match the text whose calendar MyCal can show: suggestions to look up another person. */
export const usePeopleSuggestions = (text: string): Contact[] => useSearch(searchPeople, text)

export const useEventSuggestions = (text: string): CalendarEvent[] => useSearch(searchEvents, text)

type LocationSuggestion = PlaceSuggestion | RoomSuggestion

const searchLocations = Effect.fn('suggestions.locations')(function* (
  query: LocationQuery | null,
): Effect.fn.Return<LocationSuggestion[], RequestFailed> {
  if (!query) return []
  const { text, booking } = query
  const rooms = booking ? yield* calendar.searchRooms(booking.sourceId, text, booking.start, booking.end) : []
  // A known conference room is not a map search. Keep matching room names off Apple Maps.
  const places = yield* calendar.searchPlaces(text, rooms.length === 0 && savedSettings().suggestMapPlaces)
  return [...places, ...rooms]
})

export const useLocationSuggestions = (query: LocationQuery | null): LocationSuggestion[] =>
  useSearch(searchLocations, query)
