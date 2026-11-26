import type { JSX } from 'react'

import { Key } from './Chip'
import { Dialog } from './Dialog'
import { CalendarIcon, Gear, Glass, PersonIcon, Plus, Refresh, Return } from './icons'
import { SearchList } from './SearchList'

/** One line of the palette: something MyCal can do or go to. */
export interface PaletteItem {
  id: string
  label: string
  /** The name of the group it stands under: "Go to", "Commands", "People". */
  group: string
  /** The keys that do the same, such as "⌘," or "T". */
  keys?: string
  /** A word at the end of the line where there are no keys, such as an address. */
  note?: string
  /** What kind of thing it is, drawn before its name. */
  icon?: keyof typeof ICONS
  /** An event's calendar color: a dot where other lines have an icon. */
  color?: string
}

const ICONS = {
  calendar: <CalendarIcon />,
  person: <PersonIcon />,
  plus: <Plus />,
  gear: <Gear />,
  refresh: <Refresh />,
}

function Hint({ label, keys }: { label: string; keys: JSX.Element }): JSX.Element {
  return (
    <span className="flex items-center gap-1">
      {keys}
      {label}
    </span>
  )
}

/**
 * The command menu: a bar to type in, the matches under it in groups, and the keys that work here at the
 * bottom. It keeps one size and one place, full or empty.
 */
export function CommandPalette<Item extends PaletteItem>({
  query,
  onQuery,
  items,
  onPick,
  onClose,
}: {
  query: string
  onQuery: (query: string) => void
  /** What matches the query, with the items of one group next to each other. */
  items: Item[]
  onPick: (item: Item) => void
  onClose: () => void
}): JSX.Element {
  return (
    <Dialog
      title="Command menu"
      hideTitle
      width="command"
      place="top"
      className="gap-0 overflow-hidden p-0"
      onClose={onClose}
    >
      <SearchList
        placeholder="Go to a date, find a person, or search for a command"
        inputLabel="Command"
        listLabel="Commands"
        lead={<Glass />}
        query={query}
        onQuery={onQuery}
        results={items}
        keyOf={(item) => item.id}
        groupOf={(item) => item.group}
        onPick={onPick}
        empty={(typed) => (
          <>
            <strong className="block font-medium text-(--mc-text)">Nothing matches “{typed}”.</strong>
            Try a date such as “next friday”, a view, or a person’s mail address.
          </>
        )}
        footer={
          <div className="flex shrink-0 items-center gap-4 border-t border-(--mc-line) px-4 py-2 text-xs text-(--mc-text-3)">
            <Hint
              label="Move"
              keys={
                <>
                  <Key>↑</Key>
                  <Key>↓</Key>
                </>
              }
            />
            <Hint
              label="Run"
              keys={
                <Key>
                  <Return />
                </Key>
              }
            />
            <span className="ml-auto">
              <Hint label="Close" keys={<Key>esc</Key>} />
            </span>
          </div>
        }
      >
        {(item) => (
          <>
            <span className="grid size-4 shrink-0 place-items-center text-(--mc-text-3) [&_svg]:size-4">
              {item.color === undefined ? (
                item.icon !== undefined && ICONS[item.icon]
              ) : (
                <span className="size-2.5 rounded-(--mc-check-r)" style={{ background: item.color }} />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.keys !== undefined && (
              <span className="flex gap-1">
                {Array.from(item.keys, (key, at) => (
                  <Key key={`${key}-${String(at)}`}>{key}</Key>
                ))}
              </span>
            )}
            {item.note !== undefined && <span className="text-xs text-(--mc-text-3)">{item.note}</span>}
          </>
        )}
      </SearchList>
    </Dialog>
  )
}
