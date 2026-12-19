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

function rankOf(name: string, typed: string, words: string[], details: () => string): number {
  if (name === typed) return 0
  if (name.startsWith(typed)) return 1
  let rank = 2
  let extra: string | undefined
  let parts: string[] | undefined
  for (const word of words) {
    if (name.includes(word)) continue
    extra ??= fold(details())
    if (extra.includes(word)) {
      rank = Math.max(rank, 3)
      continue
    }
    // A typo in a two- or three-letter query would match almost everything.
    if (word.length < 4) return -1
    parts ??= (name + ' ' + extra).split(/[^\p{L}\p{N}]+/u)
    if (!parts.some((part) => closePrefix(part, word) || abbreviated(part, word))) return -1
    rank = 4
  }
  return rank
}

/** Best matches first. Every word must match, but they can be in different fields and in any order. */
export function ranked<T>(
  query: string,
  items: T[],
  label: (item: T) => string,
  details?: (item: T) => string,
  tie?: (a: T, b: T) => number,
): T[] {
  const typed = fold(query.trim())
  if (!typed) return items
  const words = typed.split(/\s+/u)
  const matches: { item: T; rank: number }[] = []
  for (const item of items) {
    const rank = rankOf(fold(label(item)), typed, words, () => details?.(item) ?? '')
    if (rank >= 0) matches.push({ item, rank })
  }
  return matches.toSorted((a, b) => a.rank - b.rank || (tie?.(a.item, b.item) ?? 0)).map(({ item }) => item)
}
