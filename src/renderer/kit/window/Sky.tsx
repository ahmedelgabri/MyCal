import type { CSSProperties, JSX } from 'react'

import { skyAt } from '../../sky'

/**
 * A sky behind the logo that follows the time of day: dawn, a sun that crosses, dusk, and a moon with
 * stars. It is decoration, so a screen reader passes over it. `hour` runs from 0 to 24.
 */
export function Sky({ hour }: { hour: number }): JSX.Element {
  const sky = skyAt(hour)
  return (
    <div
      className="sky"
      aria-hidden="true"
      data-bright={sky.bright}
      style={
        {
          '--sky-top': sky.top,
          '--sky-bottom': sky.bottom,
          '--sky-orb': sky.orb,
          '--sky-orb-x': `${sky.orbX}%`,
          '--sky-orb-y': `${sky.orbY}%`,
          '--sky-orb-size': sky.day ? '120px 80px' : '9px 9px',
          '--sky-orb-core': sky.day ? '0%' : '92%',
          '--sky-orb-edge': sky.day ? '70%' : '100%',
          '--sky-stars': sky.stars,
        } as CSSProperties
      }
    />
  )
}
