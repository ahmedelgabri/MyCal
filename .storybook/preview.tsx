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
  // The mockup first: Storybook opens on the first page.
  parameters: { options: { storySort: { order: ['Design', '*'] } } },
  globalTypes: {
    theme: {
      description: 'Theme',
      toolbar: {
        icon: 'paintbrush',
        dynamicTitle: true,
        items: [
          { value: 'classic', title: 'Classic' },
          { value: 'daylight', title: 'Daylight' },
          { value: 'pebble', title: 'Pebble' },
          { value: 'dial', title: 'Dial' },
        ],
      },
    },
    motion: {
      description: 'Animations',
      toolbar: {
        icon: 'play',
        dynamicTitle: true,
        items: [
          { value: 'system', title: 'Motion: as macOS says' },
          { value: 'on', title: 'Motion: on' },
          { value: 'off', title: 'Motion: off' },
        ],
      },
    },
    feel: {
      description: 'Animation feel',
      toolbar: {
        icon: 'lightning',
        dynamicTitle: true,
        items: [
          { value: 'natural', title: 'Natural' },
          { value: 'snappy', title: 'Snappy' },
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
  initialGlobals: { scheme: 'light dark', theme: 'classic', motion: 'system', feel: 'natural' },
  decorators: [
    (Story, { globals }) => {
      const scheme = String(globals['scheme'])
      const theme = String(globals['theme'])
      const motion = String(globals['motion'])
      const feel = String(globals['feel'])
      // The marks the app puts on the page; see useLook in App.tsx.
      useEffect(() => {
        const marks = document.documentElement.dataset
        document.documentElement.style.colorScheme = scheme
        if (theme === 'classic') delete marks['theme']
        else marks['theme'] = theme
        if (motion === 'system') delete marks['motion']
        else marks['motion'] = motion
        marks['feel'] = feel
      }, [scheme, theme, motion, feel])
      return <Story />
    },
  ],
}

export default preview
