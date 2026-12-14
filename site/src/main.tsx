import '@fontsource-variable/inter'
import '../../src/renderer/app.css'
import '../../.storybook/preview.css'
import { useLayoutEffect, useState, type JSX } from 'react'
import { createRoot } from 'react-dom/client'

import { stopClock } from '../../.storybook/look'
import { useScoped } from '../../src/renderer/dom-effects'
import { MOCKUP_NOW } from '../../src/renderer/kit/window/story-data'
import { DEFAULT_SETTINGS } from '../../src/renderer/settings'
import { loadThemeFonts } from '../../src/renderer/theme-fonts'
import { Marketing } from './Marketing'

function Site(): JSX.Element {
  const [theme, setTheme] = useState(DEFAULT_SETTINGS.theme)
  useLayoutEffect(() => {
    document.documentElement.dataset['theme'] = theme
  }, [theme])
  useScoped(() => loadThemeFonts(theme), [theme])
  return <Marketing theme={theme} onThemeChange={setTheme} />
}

const root = document.querySelector('#root')
if (!root) throw new Error('Missing #root in index.html')

// Today, the now line and the agenda must agree on the same fictional Friday.
stopClock(MOCKUP_NOW)
createRoot(root).render(<Site />)
