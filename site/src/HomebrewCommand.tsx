import { Effect } from 'effect'
import type { JSX, ReactNode } from 'react'

import { CopyButton } from '../../src/renderer/kit/CopyButton'
import { Copy } from '../../src/renderer/kit/icons'

export function HomebrewCommand({ action }: { action: 'install' | 'upgrade' }): JSX.Element {
  const command = `brew ${action} --cask ahmedelgabri/tap/mycal`
  return <CommandLine command={command} label={`Copy the ${action} command`} />
}

interface CommandProps {
  command: string
  label: string
  children?: ReactNode
}

export function CommandLine({ command, label, children }: CommandProps): JSX.Element {
  return (
    <div className="marketing-command">
      <code className="min-w-0 font-mono text-[13.5px]">{children ?? command}</code>
      <CopyButton
        key={command}
        look="quiet"
        size="icon-s"
        aria-label={label}
        title="Copy"
        copied={<span className="sr-only">Copied</span>}
        copy={Effect.tryPromise(async () => navigator.clipboard.writeText(command)).pipe(Effect.withSpan('site.copy'))}
      >
        <Copy />
      </CopyButton>
    </div>
  )
}
