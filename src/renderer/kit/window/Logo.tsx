import type { JSX } from 'react'

import { Mark } from '../AppIcon'

/**
 * MyCal's sunrise mark and name. The theme colors the sun and the land. With
 * `markOnly` the name is left out, for the corner of the top bar.
 */
export function Logo({ markOnly = false }: { markOnly?: boolean }): JSX.Element {
  return (
    <div className="logo" role={markOnly ? 'img' : undefined} aria-label={markOnly ? 'MyCal' : undefined}>
      <Mark className="logo-mark" />
      {!markOnly && (
        <span className="logo-name">
          My<span>Cal</span>
        </span>
      )}
    </div>
  )
}
