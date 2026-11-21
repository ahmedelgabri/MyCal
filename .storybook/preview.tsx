import '@fontsource-variable/inter'
import '../src/renderer/app.css'
import './preview.css'
import type { Preview } from '@storybook/react-vite'
import { useEffect } from 'react'

const preview: Preview = {
  globalTypes: {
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
  initialGlobals: { scheme: 'light dark' },
  decorators: [
    (Story, { globals }) => {
      const scheme = String(globals['scheme'])
      useEffect(() => {
        document.documentElement.style.colorScheme = scheme
      }, [scheme])
      return <Story />
    },
  ],
}

export default preview
