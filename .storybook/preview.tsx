import '@fontsource-variable/inter'
import '@fontsource-variable/schibsted-grotesk'
import '@fontsource-variable/figtree'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader'
import '../src/renderer/app.css'
import './preview.css'
import type { Preview } from '@storybook/react-vite'
import { useEffect } from 'react'

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Theme',
      toolbar: {
        icon: 'paintbrush',
        dynamicTitle: true,
        items: [
          { value: 'legacy', title: 'Legacy' },
          { value: 'daylight', title: 'Daylight' },
          { value: 'pebble', title: 'Pebble' },
          { value: 'dial', title: 'Dial' },
        ],
      },
    },
    scheme: {
      description: 'Light or dark',
      toolbar: {
        icon: 'mirror',
        dynamicTitle: true,
        items: [
          { value: 'light dark', title: 'As macOS' },
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
      },
    },
  },
  initialGlobals: { scheme: 'light dark', theme: 'legacy' },
  decorators: [
    (Story, { globals }) => {
      const scheme = String(globals['scheme'])
      const theme = String(globals['theme'])
      useEffect(() => {
        document.documentElement.style.colorScheme = scheme
        // The values in tokens.css are the legacy theme: it needs no mark.
        if (theme === 'legacy') delete document.documentElement.dataset['theme']
        else document.documentElement.dataset['theme'] = theme
      }, [scheme, theme])
      return <Story />
    },
  ],
}

export default preview
