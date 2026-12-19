import type { Contact } from './types'

export const matchingPeople = (people: Contact[], query: string): Contact[] =>
  ranked(
    query,
    people,
    (person) => person.name ?? person.email,
    (person) => person.email,
  )

const fold = (text: string): string => text.toLowerCase().normalize('NFD').replaceAll(/\p{M}/gu, '')

/** One missing, extra, changed or swapped letter in the part of a word typed so far. */
function closePrefix(word: string, typed: string): boolean {
  if (word.length < typed.length - 1) return false
  let i = 0
  while (i < typed.length && word[i] === typed[i]) i += 1
  const rest = typed.slice(i + 1)
  return (
    word.startsWith(rest, i) ||
    word.startsWith(rest, i + 1) ||
    word.startsWith(typed.slice(i), i + 1) ||
    (word[i] === typed[i + 1] && word[i + 1] === typed[i] && word.startsWith(typed.slice(i + 2), i + 2))
  )
}

/** Keep abbreviations in one word so a long description does not match every query. */
function abbreviated(word: string, typed: string): boolean {
  if (word[0] !== typed[0]) return false
  let at = 0
  for (const letter of typed) {
    const found = word.indexOf(letter, at)
    if (found < 0) return false
    at = found + letter.length
  }
  return true
}

interface SearchText {
  name: string
  extra: string
  parts?: string[]
}

function rankOf(text: SearchText, typed: string, words: string[]): number {
  const { name, extra } = text
  if (name === typed) return 0
  if (name.startsWith(typed)) return 1
  let rank = 2
  for (const word of words) {
    if (name.includes(word)) continue
    if (extra.includes(word)) {
      rank = Math.max(rank, 3)
      continue
    }
    // A typo in a two- or three-letter query would match almost everything.
    if (word.length < 4) return -1
    text.parts ??= (name + ' ' + extra).split(/[^\p{L}\p{N}]+/u)
    if (!text.parts.some((part) => closePrefix(part, word) || abbreviated(part, word))) return -1
    rank = 4
  }
  return rank
}

/** Best matches first. Every word must match, but they can be in different fields and in any order. */
export function ranked<T>(query: string, items: T[], label: (item: T) => string, details?: (item: T) => string): T[] {
  return query.trim() === '' ? items : prepareSearch(items, label, details)(query)
}

/** Reuse the folded fields and word boundaries while searching the same local snapshot. */
export function prepareSearch<T>(
  items: T[],
  label: (item: T) => string,
  details?: (item: T) => string,
): (query: string, tie?: (a: T, b: T) => number) => T[] {
  const entries = items.map((item) => ({ item, name: fold(label(item)), extra: fold(details?.(item) ?? '') }))
  return (query, tie) => {
    const typed = fold(query.trim())
    if (!typed) return items
    const words = typed.split(/\s+/u)
    const matches: { item: T; rank: number }[] = []
    for (const entry of entries) {
      const rank = rankOf(entry, typed, words)
      if (rank >= 0) matches.push({ item: entry.item, rank })
    }
    return matches.toSorted((a, b) => a.rank - b.rank || (tie?.(a.item, b.item) ?? 0)).map(({ item }) => item)
  }
}
