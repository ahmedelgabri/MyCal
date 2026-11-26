/** A piece of text: plain, or a link that shows `text` and opens `url`. */
export type TextPart = string | { text: string; url: string }

const WEB_LINK = /\bhttps?:\/\/[^\s<>"']+/gu
// After a link, these end the sentence rather than the address, as in "see https://example.com/page."
const AFTER_LINK = /[.,;:!?]+$/u

const count = (text: string, mark: string): number => text.split(mark).length - 1

/**
 * The address without what ends the sentence around it. A closing bracket stays only when the address
 * opens one too, as in a Wikipedia link.
 */
function trimmed(found: string): string {
  let url = found.replace(AFTER_LINK, '')
  while (url.endsWith(')') && count(url, ')') > count(url, '(')) url = url.slice(0, -1).replace(AFTER_LINK, '')
  return url
}

/** Plain text with its web links as links. Only http and https: the text comes from other people. */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = []
  let at = 0
  for (const match of text.matchAll(WEB_LINK)) {
    const url = trimmed(match[0])
    if (match.index > at) parts.push(text.slice(at, match.index))
    parts.push({ text: url, url })
    at = match.index + url.length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}
