import type { JSX } from 'react'

import type { TextPart } from '../linked-text'
import { Link } from './Link'

/**
 * Text with links in it, such as an event's notes. With `oneLine` it is cut at the end of one line; a
 * link that is the whole text is cut itself, so its box stays inside what holds it.
 */
export function LinkedText({ parts, oneLine = false }: { parts: TextPart[]; oneLine?: boolean }): JSX.Element {
  const [only] = parts
  if (oneLine && parts.length === 1 && typeof only === 'object') {
    return (
      <Link href={only.url} className="block truncate">
        {only.text}
      </Link>
    )
  }
  return (
    <span className={oneLine ? 'block truncate' : undefined}>
      {parts.map((part, at) =>
        typeof part === 'string' ? (
          part
        ) : (
          // The same address can be there twice; its place tells the two apart.
          <Link key={`${String(at)} ${part.url}`} href={part.url}>
            {part.text}
          </Link>
        ),
      )}
    </span>
  )
}
