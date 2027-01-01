import type { JSX, ReactNode } from 'react'

import { cn } from '../kit/cn'
import { Still } from '../kit/Stage'

/** One section of the mockup: a heading, what the section shows, and its pictures. */
export function Section({
  title,
  lead,
  children,
}: {
  title: string
  lead: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section data-section>
      <h2 className="mb-1 text-[15px] font-semibold">{title}</h2>
      <p className="mb-3.5 max-w-[78ch] text-(--mc-text-2)">{lead}</p>
      {children}
    </section>
  )
}

/** A picture with what it shows under it: the name in bold, then the words. */
export function Figure({
  name,
  children,
  className,
  caption,
}: {
  name?: string
  /** The words under the picture. */
  caption?: ReactNode
  className?: string
  children: ReactNode
}): JSX.Element {
  return (
    <figure className={cn('m-0 min-w-0', className)}>
      {children}
      {caption !== undefined && (
        <figcaption className="mt-2.5 max-w-[78ch] text-[12.5px] text-(--mc-text-2)">
          {name !== undefined && <b className="mr-1.5 font-semibold text-(--mc-text)">{name}.</b>}
          {caption}
        </figcaption>
      )}
    </figure>
  )
}

/**
 * The ground of the window behind overlays, which stand on it as stills. A dialog brings the dim of its
 * own backdrop; a popover, a menu or a message stands on the window as it is.
 */
export function Backdrop({ className, children }: { className?: string; children: ReactNode }): JSX.Element {
  return (
    <Still
      className={cn(
        'relative isolate grid justify-items-center gap-[18px] overflow-hidden rounded-xl bg-(--mc-canvas) px-5 py-7',
        className,
      )}
    >
      {children}
    </Still>
  )
}

/** A whole window or the calendar's card, framed as a window on the page. */
export function Frame({ className, children }: { className?: string; children: ReactNode }): JSX.Element {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-xl shadow-[0_0_0_1px_#00000026,0_30px_70px_-20px_#00000059] [transform:translateZ(0)]',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function StoryLinks({ stories }: { stories: { id: string; storyName: string }[] }): JSX.Element {
  return (
    <nav aria-label="Related stories" className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {stories.map(({ id, storyName }) => (
        <a
          key={id}
          href={`./?path=/story/${id}`}
          target="_blank"
          rel="noreferrer"
          className="text-(--mc-accent) underline underline-offset-2"
        >
          {storyName.replaceAll(/([a-z])([A-Z])/gu, '$1 $2').replace('ICloud', 'iCloud')}
        </a>
      ))}
    </nav>
  )
}

/** A line of words between the pictures, such as where else something is drawn. */
export function Note({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p className="max-w-[70ch] text-sm text-(--mc-text-2) [&_b]:font-semibold [&_b]:text-(--mc-text)">{children}</p>
  )
}
