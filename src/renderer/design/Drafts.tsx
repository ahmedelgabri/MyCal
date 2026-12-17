import { composeStories } from '@storybook/react-vite'
import { useState, type JSX } from 'react'

import { updateHint } from '../../cli/format'
import { Button } from '../kit/Button'
import * as FormsStories from '../kit/forms/Forms.stories'
import { Menu } from '../kit/Menu'
import { UpdateNotice } from '../kit/UpdateNotice'
import { COLORS, LISTED, MOCKUP_NOW, UPDATE, WEEK } from '../kit/window/story-data'
import { StoryWindow } from '../kit/window/story-window'
import { Backdrop, Figure, Frame, Section } from './page'

const Forms = composeStories(FormsStories)

function ReleasePreview(): JSX.Element {
  const [dismissed, setDismissed] = useState(false)
  const [result, setResult] = useState('')
  const restart = (): void => setResult('Restart selected. This preview does not quit MyCal.')
  return (
    <Section
      title="Update ready"
      lead="Dismiss the banner or try Restart to Update. The menu bar is a preview of the native macOS menu. In Settings, try About → Check now."
    >
      <div className="grid gap-6">
        <Frame>
          <StoryWindow
            setup={{ events: WEEK, colors: COLORS, date: MOCKUP_NOW, show: WEEK[0] }}
            listed={LISTED}
            size={{ height: 410 }}
            banner={
              !dismissed && <UpdateNotice update={UPDATE} onRestart={restart} onDismiss={() => setDismissed(true)} />
            }
          />
        </Frame>
        {(dismissed || result !== '') && (
          <div className="flex items-center gap-3" role="status">
            {result || 'Hidden here. The update is still ready in the menu bar.'}
            <Button
              size="s"
              onClick={() => {
                setDismissed(false)
                setResult('')
              }}
            >
              Reset preview
            </Button>
          </div>
        )}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Figure caption="Settings → General and About">
            <Backdrop>
              <Forms.AllSettings />
            </Backdrop>
          </Figure>
          <div className="grid gap-6">
            <Figure caption="Menu bar · macOS draws the actual menu">
              <Backdrop>
                <Menu
                  at={{ x: 0, y: 0 }}
                  items={[
                    { id: 'launch', label: '12:00 Launch planning' },
                    { id: 'demo', label: '16:00 Friday demo' },
                    { separator: true },
                    { id: 'open', label: 'Open MyCal' },
                    { id: 'restart', label: `Restart to Update (${UPDATE.version})` },
                    { separator: true },
                    { id: 'quit', label: 'Quit MyCal Completely' },
                  ]}
                  onClose={(id) => {
                    if (id === 'restart') restart()
                    if (id === 'quit') setResult('Quit selected. The update installs without restarting.')
                  }}
                />
              </Backdrop>
            </Figure>
            <Figure caption="Terminal · only interactive commands show the notice">
              <pre className="rounded-xl bg-[#191c23] p-5 font-mono text-[12px] leading-5 whitespace-pre-wrap text-[#f3f5fa]">
                <span className="text-[#8edcd3]">$ mycal next{'\n'}</span>
                <span className="text-[#ffce81]">{updateHint(UPDATE.version, false, [{ isTTY: true }])}</span>
                {'Work  12:00–13:00  in 42 min  Launch planning\n\n'}
                <span className="text-[#8edcd3]">$ mycal next --json | jq -r '.next.title'{'\n'}</span>
                Launch planning
              </pre>
            </Figure>
          </div>
        </div>
      </div>
    </Section>
  )
}

export function DraftsPage(): JSX.Element {
  return (
    <div className="min-h-screen bg-[light-dark(#d9dbe0,#07080a)] text-(--mc-text)">
      <div className="mx-auto grid max-w-[1240px] gap-10 px-6 py-7">
        <ReleasePreview />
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
