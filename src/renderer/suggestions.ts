import { useEffect, useState } from 'react'

import type { Contact, PlaceSuggestion, RoomSuggestion } from '../shared/types'
import type { RoomQuery } from './kit/forms/EventForm'
import { savedSettings } from './settings'

// One function each for as long as the window lives, so a search runs again only when the text changes.
const searchContacts = async (text: string): Promise<Contact[]> => window.calendar.searchContacts(text)

/** What `search` answers for the query, kept up to date as the query changes. */
function useSearch<Q, T>(search: (query: Q) => Promise<T[]>, query: Q): T[] {
  const [found, setFound] = useState<T[]>([])
  useEffect(() => {
    let current = true
    const ask = async (): Promise<void> => {
      const answer = await search(query)
      // An answer for a query that was typed over since is dropped.
      if (current) setFound(answer)
    }
    void ask()
    return (): void => {
      current = false
    }
  }, [search, query])
  return found
}

/**
 * People whose name or mail address has the text, from the contacts MyCal may read. Empty while guest
 * suggestions are off in Settings.
 */
export const useContactSuggestions = (text: string): Contact[] => useSearch(searchContacts, text)

const searchPlaces = async (text: string): Promise<PlaceSuggestion[]> =>
  window.calendar.searchPlaces(text, savedSettings().suggestMapPlaces)

/** Places for an event's location that match the text: from past events, and from Apple Maps when Settings says so. */
export const usePlaceSuggestions = (text: string): PlaceSuggestion[] => useSearch(searchPlaces, text)

const searchRooms = async (query: RoomQuery | null): Promise<RoomSuggestion[]> =>
  query === null ? [] : window.calendar.searchRooms(query.sourceId, query.text, query.start, query.end)

/** Rooms for the event that match the text, each with whether it is free at the event's time. */
export const useRoomSuggestions = (query: RoomQuery | null): RoomSuggestion[] => useSearch(searchRooms, query)
