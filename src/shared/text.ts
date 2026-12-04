/** Optional text from providers counts only when it has content. */
export function hasText(text: string | null | undefined): text is string {
  return text !== undefined && text !== null && text !== ''
}

/** A count with its noun: "1 block", "3 blocks". */
export const counted = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`
