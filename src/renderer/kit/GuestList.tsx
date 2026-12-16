import { useState } from 'react'
import type { JSX } from 'react'

import type { Guest, InviteResponse } from '../../shared/types'
import { Avatar } from './Avatars'
import { Badge } from './Badge'
import { cn } from './cn'
import { Cross, People, Tick } from './icons'
import { InfoLine } from './InfoLine'

/** The answers in the order the list shows them: who comes first, who does not last. */
const ANSWERS: { response: InviteResponse; label: string; tone: string }[] = [
  { response: 'accepted', label: 'Yes', tone: 'bg-(--mc-good)' },
  { response: 'maybe', label: 'Maybe', tone: 'bg-(--mc-maybe)' },
  { response: 'pending', label: 'No answer', tone: 'bg-(--mc-text-3)' },
  { response: 'declined', label: 'No', tone: 'bg-(--mc-bad)' },
]

/**
 * A guest's answer as a small round mark: a tick, a cross, or a question mark, in the answer's color. The
 * shape says it too, for someone who does not tell the colors apart.
 */
export function AnswerMark({ response, className }: { response: InviteResponse; className?: string }): JSX.Element {
  const answer = ANSWERS.find((known) => known.response === response)
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-3.5 shrink-0 place-items-center rounded-full text-[9px] leading-none font-bold text-white [&_svg]:size-2.5 [&_svg]:stroke-[2.4]',
        answer?.tone,
        className,
      )}
    >
      {response === 'accepted' && <Tick />}
      {response === 'declined' && <Cross />}
      {response === 'maybe' && '?'}
      {response === 'pending' && '…'}
    </span>
  )
}

const named = (guest: Guest): string => guest.name ?? guest.email

/**
 * Who is invited and what each said. Closed, it is one line: how many guests, then how many gave each
 * answer, each with its mark. Open, the guests stand under their answer, with the mark on each face.
 */
export function GuestList({ guests }: { guests: Guest[] }): JSX.Element {
  const [listed, setListed] = useState(false)
  const groups = ANSWERS.map((answer) => ({
    ...answer,
    // The organizer first among those who gave the same answer.
    guests: guests
      .filter((guest) => guest.response === answer.response)
      .toSorted((a, b) => Number(b.organizer === true) - Number(a.organizer === true)),
  })).filter((group) => group.guests.length > 0)
  const count = guests.length === 1 ? '1 guest' : `${guests.length} guests`
  return (
    <InfoLine icon={<People />}>
      <button
        type="button"
        className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-(--mc-r-s) text-left text-(--mc-text) outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring)"
        aria-expanded={listed}
        aria-description={groups.map((group) => `${group.guests.length} ${group.label.toLowerCase()}`).join(', ')}
        onClick={() => {
          setListed(!listed)
        }}
      >
        {count}
        <span aria-hidden className="flex items-center gap-2.5 [font-variant-numeric:var(--mc-numeric)]">
          {groups.map((group) => (
            <span key={group.response} className="flex items-center gap-1" title={group.label}>
              <AnswerMark response={group.response} />
              {group.guests.length}
            </span>
          ))}
        </span>
      </button>
      {listed && (
        <div role="group" aria-label="Guests" className="mt-2 grid gap-2.5">
          {groups.map((group) => (
            <div key={group.response} className="grid gap-1">
              <span className="text-xs text-(--mc-text-2)">
                {group.label} <span className="text-(--mc-text-3)">{group.guests.length}</span>
              </span>
              <ul className="grid gap-1.5" aria-label={group.label}>
                {group.guests.map((guest) => (
                  <li key={guest.email || guest.name} className="flex items-center gap-2">
                    <span className="relative shrink-0">
                      <Avatar person={guest} />
                      <AnswerMark
                        response={guest.response}
                        className="absolute -right-1.5 -bottom-1 size-3 shadow-[0_0_0_1.5px_var(--mc-surface)] [&_svg]:size-2"
                      />
                    </span>
                    <span
                      className={cn(
                        'grid min-w-0 flex-1',
                        guest.response === 'declined' ? 'text-(--mc-text-2)' : 'text-(--mc-text)',
                      )}
                    >
                      <span className="truncate">{named(guest)}</span>
                      {guest.name !== undefined && guest.email !== '' && (
                        <small className="truncate text-(--mc-text-2)">{guest.email}</small>
                      )}
                    </span>
                    {guest.self === true && <Badge>You</Badge>}
                    {guest.organizer === true && <Badge>Organizer</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </InfoLine>
  )
}
