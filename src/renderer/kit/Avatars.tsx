import type { JSX } from 'react'

export interface Person {
  email: string
  name?: string
}

const COLORS = ['#c2569a', '#3b78e7', '#1e8e5a', '#8a5cd6', '#d99a1c', '#e0523d']

/** The first letters of a name's first two words, or the first two letters of a mail address. */
function initials({ name, email }: Person): string {
  const words = (name ?? '').split(/\s+/u).filter(Boolean)
  const letters = words.length > 1 ? `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}` : (words[0] ?? email).slice(0, 2)
  return letters.toUpperCase()
}

/** The same color for the same person every time, picked by their address. */
function colorOf(email: string): string {
  const sum = Array.from({ length: email.length }, (_, at) => email.codePointAt(at) ?? 0).reduce(
    (total, code) => total + code,
    0,
  )
  return COLORS[sum % COLORS.length] ?? '#3b78e7'
}

/** One person as a circle with their initials, for a line in a list of people. */
export function Avatar({ person }: { person: Person }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="grid size-[26px] shrink-0 place-items-center rounded-full text-[10.5px] font-semibold text-white"
      style={{ background: colorOf(person.email) }}
    >
      {initials(person)}
    </span>
  )
}

/** People as overlapping circles with their initials: the first few, the way a row of faces is drawn. */
export function Avatars({ people, most = 3 }: { people: Person[]; most?: number }): JSX.Element {
  return (
    <span className="flex" aria-hidden="true">
      {people.slice(0, most).map((person) => (
        <span
          key={person.email}
          className="-mr-1.5 grid size-5 place-items-center rounded-full text-[9.5px] font-semibold text-white shadow-[0_0_0_2px_var(--mc-surface)] last:mr-0"
          style={{ background: colorOf(person.email) }}
        >
          {initials(person)}
        </span>
      ))}
    </span>
  )
}
