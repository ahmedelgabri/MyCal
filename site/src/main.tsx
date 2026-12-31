import '@fontsource-variable/inter'
import '../../src/renderer/app.css'
import '../../.storybook/preview.css'
import './marketing.css'
import { Effect } from 'effect'
import { useLayoutEffect, useState, type JSX } from 'react'
import { hydrateRoot } from 'react-dom/client'

import { stopClock } from '../../.storybook/look'
import { reported, useScoped } from '../../src/renderer/dom-effects'
import { UP_NEXT_NOW } from '../../src/renderer/kit/window/story-data'
import { DEFAULT_SETTINGS } from '../../src/renderer/settings'
import { loadThemeFonts } from '../../src/renderer/theme-fonts'
import { Marketing } from './Marketing'

function Site(): JSX.Element {
  const [theme, setTheme] = useState(DEFAULT_SETTINGS.theme)
  const [trial, setTrial] = useState<JSX.Element | null>(null)
  useScoped(
    () =>
      Effect.tryPromise(async () => import('./Trial')).pipe(
        Effect.andThen(({ Trial }) => Effect.sync(() => setTrial(<Trial />))),
        reported,
        Effect.catch(() =>
          Effect.sync(() => setTrial(<p role="status">The demo could not load. Reload the page to try again.</p>)),
        ),
      ),
    [],
  )
  useLayoutEffect(() => {
    document.documentElement.dataset['theme'] = theme
  }, [theme])
  useScoped(() => loadThemeFonts(theme), [theme])
  return (
    <Marketing theme={theme} onThemeChange={setTheme}>
      {trial}
    </Marketing>
  )
}

const root = document.querySelector('#root')
if (!root) throw new Error('Missing #root in index.html')

// Today, the now line and the agenda must agree on the same fictional Friday.
stopClock(UP_NEXT_NOW)
hydrateRoot(root, <Site />)
