import { composeStories } from '@storybook/react-vite'
import type { JSX } from 'react'

import * as FormsStories from '../kit/forms/Forms.stories'
import { Backdrop, Section } from './page'

const Forms = composeStories(FormsStories)

export function DraftsPage(): JSX.Element {
  return (
    <div className="min-h-screen bg-[light-dark(#d9dbe0,#07080a)] text-(--mc-text)">
      <div className="mx-auto max-w-[1240px] px-6 py-7">
        <Section
          title="Guests and Google Meet"
          lead="Type “jo” and press Tab to add a guest. Google Meet follows the guest list until you change the switch. Try removing the last guest with Backspace. These examples do not save events or create links."
        >
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Backdrop>
              <Forms.NewEvent />
            </Backdrop>
            <Backdrop>
              <Forms.NewEventEveryField />
            </Backdrop>
          </div>
        </Section>
      </div>
    </div>
  )
}
