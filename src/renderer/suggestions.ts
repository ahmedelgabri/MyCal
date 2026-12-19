import { Effect } from 'effect'
import { useState } from 'react'

import { eventSearch } from '../shared/event-search'
import { matchingPeople } from '../shared/search'
import type { CalendarEvent, Contact, PlaceSuggestion, RoomSuggestion } from '../shared/types'
import { calendar, type RequestFailed } from './calendar-api'
import { useScoped } from './dom-effects'
import type { LocationQuery } from './kit/forms/EventForm'
import { savedSettings } from './settings'

// One function each for as long as the window lives, so a search runs again only when the text changes.
const searchContacts = (text: string): Effect.Effect<Contact[], RequestFailed> =>
  text.trim() === '' ? Effect.succeed([]) : calendar.searchContacts(text)

/** What `search` answers for the query, kept up to date as the query changes. */
function useSearch<Q, T, E>(
  search: (query: Q) => Effect.Effect<T[], E>,
  query: Q,
  refine?: (answer: T[], query: Q) => T[],
): T[] | undefined {
  const [found, setFound] = useState<{ query: Q; answer: T[] }>()
  // A newer query ends the search for the older one, so a late answer for text typed over is never shown.
  useScoped(
    () =>
      search(query).pipe(
        // A failed search is finished, with no suggestions.
        Effect.orElseSucceed((): T[] => []),
        Effect.flatMap((answer) =>
          Effect.sync(() => {
            setFound({ query, answer })
          }),
        ),
      ),
    [search, query],
  )
  if (found && found.query === query) return found.answer
  // While the full search runs, keep only rows that also match the new text.
  const kept = found && refine?.(found.answer, query)
  return kept && kept.length > 0 ? kept : undefined
}

/**
 * People whose name or mail address has the text, from the contacts MyCal may read. Empty while guest
 * suggestions are off in Settings.
 */
export const useContactSuggestions = (text: string): Contact[] => useSearch(searchContacts, text) ?? []

// Only people need a pause: checking access to their calendars can ask Google.
const searchPeople = (text: string): Effect.Effect<Contact[], RequestFailed> =>
  text === '' ? Effect.succeed([]) : Effect.delay(calendar.searchPeople(text), '80 millis')

const findEvents = (text: string): Effect.Effect<CalendarEvent[], RequestFailed> =>
  text === '' ? Effect.succeed([]) : calendar.searchEvents(text)

/** People that match the text whose calendar MyCal can show: suggestions to look up another person. */
export function usePeopleSuggestions(text: string): Contact[] | undefined {
  const found = useSearch(searchPeople, text.trim(), matchingPeople)
  return text.trim() === '' ? [] : found
}

export function useEventSuggestions(text: string, now: Date): CalendarEvent[] | undefined {
  const found = useSearch(findEvents, text.trim(), (events, query) => eventSearch(events)(query, now.getTime()))
  return text.trim() === '' ? [] : found
}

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
  useSearch(searchLocations, query) ?? []
