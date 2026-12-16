import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import type { JSX, ReactNode, RefObject } from 'react'

import { Button } from './Button'
import { cn } from './cn'
import { Cross } from './icons'
import { useLeaving } from './Leaving'
import { useStage } from './Stage'

const WIDTHS = {
  question: 'w-[calc(100%-2rem)] max-w-sm',
  form: 'w-[calc(100%-2rem)] max-w-md',
  event: 'w-[calc(100%-2rem)] max-w-[478px]',
  command: 'w-[calc(100%-2rem)] max-w-lg',
  wide: 'w-[calc(100%-2rem)] max-w-xl',
  flow: 'w-[780px] max-w-[calc(100%-2rem)]',
  settings: 'w-[calc(100%-2rem)] max-w-3xl',
} as const

/**
 * A dialog over the window, always with a title. Escape closes it. A click outside closes it too, unless
 * `keepOnClickOutside`: what was typed in a form must not be lost to a stray click.
 */
export function Dialog({
  title,
  description,
  width = 'question',
  hideTitle = false,
  place = 'middle',
  flush = false,
  padded = true,
  closeButton = false,
  keepOnClickOutside = false,
  initialFocus,
  onClose,
  className,
  children,
}: {
  title: string
  description?: ReactNode
  width?: keyof typeof WIDTHS
  /** For a dialog whose content says what it is; the title is still read out. */
  hideTitle?: boolean
  keepOnClickOutside?: boolean
  /** "top" keeps the dialog a fixed way from the top of the window, for one whose height must not move it. */
  place?: 'middle' | 'top'
  /** Removes default single-column padding, gap and scroll so multi-pane or palette layouts own them. */
  flush?: boolean
  /** False lets callers supply their own padding without conflicting with `p-4`. */
  padded?: boolean
  /** A cross in the corner, for a dialog with no button that closes it. */
  closeButton?: boolean
  /** The field to start in; the first control by default. */
  initialFocus?: RefObject<HTMLElement | null> | (() => HTMLElement | null)
  onClose: () => void
  className?: string
  children?: ReactNode
}): JSX.Element {
  const { leaving, gone } = useLeaving()
  const stage = useStage()
  return (
    <BaseDialog.Root
      open={!leaving}
      modal={stage === null}
      onOpenChangeComplete={(open) => {
        if (!open) gone()
      }}
      disablePointerDismissal={keepOnClickOutside}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      {/* In a still the dialog sizes itself by the stage, not by the portal's own element. */}
      <BaseDialog.Portal container={stage ?? undefined} className={stage ? 'contents' : undefined}>
        <BaseDialog.Backdrop
          className={cn(
            'mc-fade inset-0 z-50 bg-(--mc-scrim) backdrop-blur-(--mc-scrim-blur)',
            stage ? 'absolute' : 'fixed',
          )}
        />
        <BaseDialog.Popup
          initialFocus={stage ? false : initialFocus}
          finalFocus={stage === null}
          // What tells a dialog from a popover, which has the same role: keyboard shortcuts rest in a dialog.
          data-dialog
          // On its way out it is no longer there for a screen reader, or for a test.
          aria-hidden={leaving || undefined}
          className={cn(
            // One column that may shrink, and words that may break: no text can run out of the dialog,
            // and the dialog cannot run out of the window.
            'mc-appear z-50 grid wrap-anywhere',
            flush ? 'gap-0 overflow-hidden p-0' : cn('grid-cols-1 gap-4 overflow-y-auto', padded && 'p-4'),
            'rounded-(--mc-r-xl) bg-(--mc-surface) text-(length:--mc-control-text) text-(--mc-text) shadow-(--mc-shadow) outline-none',
            stage
              ? 'relative'
              : cn(
                  'fixed left-1/2 -translate-x-1/2',
                  place === 'top'
                    ? 'top-[14vh] max-h-[calc(86vh-1rem)]'
                    : 'top-1/2 max-h-[calc(100%-2rem)] -translate-y-1/2',
                ),
            WIDTHS[width],
            className,
          )}
        >
          <div className={cn('grid gap-1', hideTitle && 'sr-only')}>
            <BaseDialog.Title className="font-(family-name:--mc-display) text-sm font-(--mc-display-weight)">
              {title}
            </BaseDialog.Title>
            {description !== undefined && (
              <BaseDialog.Description className="text-(--mc-text-2)">{description}</BaseDialog.Description>
            )}
          </div>
          {children}
          {closeButton && (
            <BaseDialog.Close
              aria-label="Close"
              render={<Button look="quiet" size="icon-s" className="absolute top-2 right-2" />}
            >
              <Cross />
            </BaseDialog.Close>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/** The buttons at the end of a dialog: the action at the right, and what leaves the dialog before it. */
export function DialogActions({ children }: { children: ReactNode }): JSX.Element {
  return <div className="mt-1 flex flex-wrap justify-end gap-2">{children}</div>
}
