import '@fontsource-variable/inter'
import '@fontsource-variable/schibsted-grotesk'
import '@fontsource-variable/figtree'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader'
import '../src/renderer/app.css'
import './preview.css'
import { RegistryContext } from '@effect/atom-react'
import type { Preview } from '@storybook/react-vite'
import { useEffect } from 'react'

import { useMenuPointer } from '../src/renderer/menu-pointer'
import { Popups } from '../src/renderer/popup'
import { registry } from '../src/renderer/registry'
import { StoryLookContext } from './look'

/** Enough hours to see the sky change: night, dawn, morning, midday, afternoon, dusk and evening. */
const HOURS = [0, 3, 6, 7, 9, 12, 15, 18, 19, 21]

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
    sky: {
      description: 'The sky behind the logo',
      toolbar: {
        icon: 'cloud',
        dynamicTitle: true,
        items: [
          { value: 'on', title: 'Sky' },
          { value: 'off', title: 'No sky' },
        ],
      },
    },
    hour: {
      description: 'Time of day, for the sky',
      toolbar: {
        icon: 'time',
        dynamicTitle: true,
        items: HOURS.map((hour) => ({ value: String(hour), title: `${String(hour).padStart(2, '0')}:00` })),
      },
    },
    sidebar: {
      description: "The side of the window's sidebar",
      toolbar: {
        icon: 'sidebar',
        dynamicTitle: true,
        items: [
          { value: 'left', title: 'Sidebar left' },
          { value: 'right', title: 'Sidebar right' },
        ],
      },
    },
  },
  initialGlobals: {
    scheme: 'light dark',
    theme: 'classic',
    motion: 'on',
    feel: 'natural',
    sky: 'on',
    hour: '12',
    sidebar: 'right',
  },
  decorators: [
    (Story, { globals }) => {
      useMenuPointer()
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
        marks['motion'] = motion
        marks['feel'] = feel
      }, [scheme, theme, motion, feel])
      const look = {
        sky: globals['sky'] !== 'off',
        hour: Number(globals['hour'] ?? 12),
        sidebar: globals['sidebar'] === 'right' ? ('right' as const) : ('left' as const),
      }
      return (
        <StoryLookContext value={look}>
          <Story />
          <RegistryContext value={registry}>
            <Popups />
          </RegistryContext>
        </StoryLookContext>
      )
    },
  ],
}

export default preview
