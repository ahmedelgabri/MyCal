/**
 * Shortcuts use Electron's accelerator format, such as "T", "Cmd+," or "Cmd+Shift+K", so one string drives
 * both the page's key handling and the app menu.
 */
export const SHORTCUT_ACTIONS = [
  'today',
  'next',
  'previous',
  'dayView',
  'weekView',
  'monthView',
  'yearView',
  'deleteEvent',
  'commandMenu',
  'settings',
  'toggleSidebar',
  'refresh',
  'zoomIn',
  'zoomOut',
  'zoomReset',
] as const
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number]

export interface ShortcutInfo {
  action: ShortcutAction
  label: string
  key: string
  /** The app menu item that handles it, shown there with its key; page shortcuts have none. */
  menuId?: string
}

export const SHORTCUTS: readonly ShortcutInfo[] = [
  { action: 'today', label: 'Go to today', key: 'T' },
  { action: 'next', label: 'Next period', key: 'J' },
  { action: 'previous', label: 'Previous period', key: 'K' },
  { action: 'dayView', label: 'Day view', key: 'D' },
  { action: 'weekView', label: 'Week view', key: 'W' },
  { action: 'monthView', label: 'Month view', key: 'M' },
  { action: 'yearView', label: 'Year view', key: 'Y' },
  { action: 'deleteEvent', label: 'Delete the open event', key: 'Delete' },
  { action: 'commandMenu', label: 'Command menu', key: 'Cmd+K', menuId: 'command-menu' },
  { action: 'settings', label: 'Settings', key: 'Cmd+,', menuId: 'settings' },
  { action: 'toggleSidebar', label: 'Hide or show the sidebar', key: 'Cmd+\\', menuId: 'toggle-sidebar' },
  { action: 'refresh', label: 'Refresh', key: 'Cmd+R', menuId: 'refresh' },
  { action: 'zoomIn', label: 'Zoom in', key: 'Cmd+Plus', menuId: 'zoom-in' },
  { action: 'zoomOut', label: 'Zoom out', key: 'Cmd+-', menuId: 'zoom-out' },
  { action: 'zoomReset', label: 'Actual size', key: 'Cmd+0', menuId: 'zoom-reset' },
]

/** Keys that always work next to the configurable ones. */
export const EXTRA_KEYS: Partial<Record<ShortcutAction, string>> = {
  next: 'Right',
  previous: 'Left',
  deleteEvent: 'Backspace',
}

/** The key for each action: the user's choice, or the default. */
export function resolveShortcuts(overrides: Partial<Record<ShortcutAction, string>>): Record<ShortcutAction, string> {
  return Object.fromEntries(SHORTCUTS.map((s) => [s.action, overrides[s.action] ?? s.key])) as Record<
    ShortcutAction,
    string
  >
}

const NAMED_KEYS: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ' ': 'Space',
  '+': 'Plus',
}

/**
 * The accelerator for a key press, or null for a modifier on its own. Letters and digits come from the
 * physical key, so Option combinations and other layouts still read as "Alt+K". Shift is kept for letters,
 * digits and named keys; for punctuation the character already says it.
 */
export function keyFromEvent(e: {
  key: string
  code: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return null
  const letter = /^Key(?<k>[A-Z])$/u.exec(e.code)?.groups?.['k'] ?? /^Digit(?<k>\d)$/u.exec(e.code)?.groups?.['k']
  const named = NAMED_KEYS[e.key]
  const key = letter ?? named ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key)
  const punctuation = letter === undefined && e.key.length === 1 && e.key !== ' '
  const modifiers = [
    e.metaKey && 'Cmd',
    e.ctrlKey && 'Ctrl',
    e.altKey && 'Alt',
    e.shiftKey && !punctuation && 'Shift',
  ].filter((m): m is string => typeof m === 'string')
  return [...modifiers, key].join('+')
}

const SYMBOLS: Record<string, string> = {
  Cmd: '⌘',
  Ctrl: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Plus: '+',
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  Delete: '⌫',
  Backspace: '⌫',
  Space: 'Space',
}

/** How macOS writes a shortcut: "⌘⇧K". */
export function displayKey(key: string): string {
  // A trailing "+" key is written "Plus", so splitting on "+" is safe.
  return key
    .split('+')
    .map((part) => SYMBOLS[part] ?? part)
    .join('')
}

/** The app menu's keys, keyed by menu item ID, for the main process. */
export function menuShortcuts(keys: Record<ShortcutAction, string>): Record<string, string> {
  return Object.fromEntries(
    SHORTCUTS.flatMap(({ action, menuId }) => (menuId === undefined ? [] : [[menuId, keys[action]]])),
  )
}
