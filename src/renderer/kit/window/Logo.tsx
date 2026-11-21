import type { JSX } from 'react'

/**
 * MyCal's sunrise mark and name. The sun takes the accent color, the horizon the text color. With
 * `markOnly` the name is left out, for the corner of the top bar.
 */
export function Logo({ markOnly = false }: { markOnly?: boolean }): JSX.Element {
  return (
    <div className="logo" role={markOnly ? 'img' : undefined} aria-label={markOnly ? 'MyCal' : undefined}>
      <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
        <path d="M14 40a18 18 0 0 1 36 0z" fill="var(--today)" stroke="none" />
        <rect x="8" y="43" width="48" height="7" rx="3.5" fill="var(--text)" stroke="none" />
        <g fill="none" stroke="var(--today)" strokeWidth="4.5" strokeLinecap="round">
          <path d="M32 9v6" />
          <path d="M12.5 17.5l4.2 4.2" />
          <path d="M51.5 17.5l-4.2 4.2" />
        </g>
      </svg>
      {!markOnly && (
        <span className="logo-name">
          My<span>Cal</span>
        </span>
      )}
    </div>
  )
}
