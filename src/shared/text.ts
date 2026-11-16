/** Optional text from providers counts only when it has content. */
export function hasText(text: string | null | undefined): text is string {
  return text !== undefined && text !== null && text !== ''
}
