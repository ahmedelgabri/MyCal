import { createContext, use, useState } from 'react'
import type { CSSProperties, JSX, ReactNode } from 'react'

/**
 * Where an overlay draws. The app sets none: a dialog covers the window, a popover or a menu floats over
 * it, and each takes the focus. A page that shows many overlays at once, as the design mockup does, gives
 * each picture an element. There an overlay is a still: it stands in that element's flow, and it leaves
 * the focus and the page's scrolling alone.
 */
const StageContext = createContext<HTMLElement | null>(null)

export const useStage = (): HTMLElement | null => use(StageContext)

/** For the positioner of a popover, a menu or a list: in a still it stays where the stage puts it. */
export const STILL = 'static! transform-none!'

/** An element that the overlays inside it draw in, as stills. */
export function Still({
  className,
  style,
  children,
}: {
  className?: string
  style?: CSSProperties
  children: ReactNode
}): JSX.Element {
  const [stage, setStage] = useState<HTMLElement | null>(null)
  return (
    <div ref={setStage} className={className} style={style}>
      {stage && <StageContext value={stage}>{children}</StageContext>}
    </div>
  )
}
