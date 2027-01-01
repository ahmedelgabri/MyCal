import type { ButtonHTMLAttributes, JSX, ReactNode } from 'react'

import type { Account } from '../../shared/types'
import { Button } from './Button'
import { cn } from './cn'
import { useStage } from './Stage'

export const GUEST_DRAG_MESSAGE = 'To move this event for everyone, open it in Google Calendar.'

/** A short message at the bottom of the window that goes by itself. The caller decides when. */
export function Toast({
  id,
  children,
  action,
  visible = true,
}: {
  id?: string
  children: ReactNode
  action?: ReactNode
  /** False fades it out and takes it from the pointer's way; the text stays for the fade. */
  visible?: boolean
}): JSX.Element {
  const stage = useStage()
  return (
    <div
      id={id}
      role="status"
      aria-live="polite"
      className={cn(
        'transition-[opacity,translate] duration-[calc(var(--mc-d-in)*var(--mc-k))] ease-(--mc-e-in)',
        visible
          ? 'pointer-events-auto translate-y-0 opacity-100'
          : 'pointer-events-none translate-y-[calc(var(--mc-rise)*var(--mc-k)*1.5)] opacity-0',
        stage ? 'relative' : 'fixed bottom-5 left-1/2 -translate-x-1/2',
        'z-50 flex max-w-[min(480px,calc(100vw-40px))] items-center gap-3 rounded-(--mc-r-l) bg-(--mc-text) py-[9px] pr-2.5 pl-3.5 text-(length:--mc-control-text) wrap-anywhere text-(--mc-canvas) shadow-(--mc-shadow)',
      )}
    >
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  )
}

/** What a message offers, such as "Undo". It takes the message's own colors. */
export function ToastButton(props: ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  return (
    <button
      type="button"
      className="shrink-0 rounded-(--mc-r-s) bg-[color-mix(in_srgb,var(--mc-canvas)_16%,transparent)] px-[9px] py-[3px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring)"
      {...props}
    />
  )
}

/** One line above the calendar that stays until its cause is gone, with what the user can do about it. */
export function SignedOutNotice({
  account,
  onSignIn,
}: {
  account: Pick<Account, 'email' | 'provider'>
  onSignIn: () => void
}): JSX.Element {
  return (
    <Banner
      urgent
      actions={
        <Button size="s" onClick={onSignIn}>
          Sign in again
        </Button>
      }
    >
      <strong>{account.email} is signed out.</strong>{' '}
      {account.provider === 'icloud'
        ? 'Its events may be out of date. Reconnect to make changes.'
        : 'Its events may be out of date, and changes wait until you sign in.'}
    </Banner>
  )
}

export function Banner({
  id,
  children,
  actions,
  urgent = false,
}: {
  id?: string
  children: ReactNode
  actions?: ReactNode
  /** Read out at once: something stopped working. */
  urgent?: boolean
}): JSX.Element {
  return (
    <div
      id={id}
      role={urgent ? 'alert' : 'status'}
      className={cn(
        'flex items-center gap-2.5 border-b border-(--mc-line) py-2 pr-3.5 pl-5 text-[13px] wrap-anywhere text-(--mc-text)',
        urgent
          ? 'bg-[color-mix(in_srgb,var(--mc-bad)_9%,var(--mc-card))]'
          : 'bg-[color-mix(in_srgb,var(--mc-accent)_8%,var(--mc-card))]',
      )}
    >
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', urgent ? 'bg-(--mc-bad)' : 'bg-(--mc-accent)')} />
      <span className="min-w-0 flex-1">{children}</span>
      {actions !== undefined && <span className="flex shrink-0 gap-2">{actions}</span>}
    </div>
  )
}
