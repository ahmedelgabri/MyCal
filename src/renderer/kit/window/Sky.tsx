import type { CSSProperties, JSX } from 'react'

import { skyAt } from '../../sky'
import type { Sun } from '../../sky'

/**
 * A sky behind the logo that follows the time of day: dawn, a sun that crosses, dusk, and a moon with
 * stars. It is decoration, so a screen reader passes over it. `hour` runs from 0 to 24. With `sun` it follows
 * that day's real sunrise and sunset, otherwise fixed hours.
 */
export function Sky({ hour, sun }: { hour: number; sun?: Sun }): JSX.Element {
  const sky = skyAt(hour, sun)
  return (
    <div
      className="sky"
      aria-hidden="true"
      data-bright={sky.bright}
      data-day={sky.day}
      style={
        {
          '--sky-top': sky.top,
          '--sky-haze': sky.haze,
          '--sky-bottom': sky.bottom,
          '--sky-orb': sky.orb,
          '--sky-orb-x': `${sky.orbX}%`,
          '--sky-orb-y': `${sky.orbY}%`,
          '--sky-stars': sky.stars,
        } as CSSProperties
      }
    >
      {!sky.day && <span className="sky-moon" />}
      <span className="sky-clouds" />
    </div>
  )
}
