import { Effect } from 'effect'
import { useState } from 'react'

import type { Contact, PlaceSuggestion, RoomSuggestion } from '../shared/types'
import { calendar, type RequestFailed } from './calendar-api'
import { useScoped } from './dom-effects'
import type { RoomQuery } from './kit/forms/EventForm'
import { savedSettings } from './settings'

// One function each for as long as the window lives, so a search runs again only when the text changes.
const searchContacts = (text: string): Effect.Effect<Contact[], RequestFailed> => calendar.searchContacts(text)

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

const searchPeople = (text: string): Effect.Effect<Contact[], RequestFailed> => calendar.searchPeople(text)

/** People that match the text whose calendar MyCal can show: suggestions to look up another person. */
export const usePeopleSuggestions = (text: string): Contact[] => useSearch(searchPeople, text)

const searchPlaces = (text: string): Effect.Effect<PlaceSuggestion[], RequestFailed> =>
  calendar.searchPlaces(text, savedSettings().suggestMapPlaces)

/** Places for an event's location that match the text: from past events, and from Apple Maps when Settings says so. */
export const usePlaceSuggestions = (text: string): PlaceSuggestion[] => useSearch(searchPlaces, text)

const searchRooms = (query: RoomQuery | null): Effect.Effect<RoomSuggestion[], RequestFailed> =>
  query === null ? Effect.succeed([]) : calendar.searchRooms(query.sourceId, query.text, query.start, query.end)

/** Rooms for the event that match the text, each with whether it is free at the event's time. */
export const useRoomSuggestions = (query: RoomQuery | null): RoomSuggestion[] => useSearch(searchRooms, query)
