import { useEffect, useState } from 'react'
import { addons } from 'storybook/preview-api'

import type { ThemeName } from '../src/renderer/settings'

/** Storybook's own names for the two messages about its toolbar values. */
const UPDATE = 'updateGlobals'
const UPDATED = 'globalsUpdated'

/**
 * The theme of Storybook's toolbar, to read and to set from inside a story. A story that picks a theme,
 * such as the theme picker, changes the theme of everything on the page with it, as the app does.
 */
export function useToolbarTheme(): [ThemeName, (theme: ThemeName) => void] {
  const [theme, setTheme] = useState<ThemeName>(
    () => (document.documentElement.dataset['theme'] as ThemeName | undefined) ?? 'classic',
  )
  useEffect(() => {
    const channel = addons.getChannel()
    const follow = ({ globals }: { globals: { theme?: ThemeName } }): void => {
      setTheme(globals.theme ?? 'classic')
    }
    channel.on(UPDATED, follow)
    return (): void => {
      channel.off(UPDATED, follow)
    }
  }, [])
  return [
    theme,
    (next): void => {
      addons.getChannel().emit(UPDATE, { globals: { theme: next } })
    },
  ]
}
