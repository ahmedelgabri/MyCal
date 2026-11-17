import { describe, expect, it } from 'vitest'

import { displayKey, keyFromEvent, resolveShortcuts } from './shortcut-keys'

const press = (
  key: string,
  code: string,
  mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {},
): string | null => keyFromEvent({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods })

describe('keyFromEvent', () => {
  it('writes key presses as accelerators', () => {
    expect(press('t', 'KeyT')).toBe('T')
    expect(press('K', 'KeyK', { metaKey: true, shiftKey: true })).toBe('Cmd+Shift+K')
    expect(press('ArrowRight', 'ArrowRight')).toBe('Right')
    expect(press(',', 'Comma', { metaKey: true })).toBe('Cmd+,')
  })

  it('reads letters from the physical key, so Option combinations stay readable', () => {
    expect(press('˚', 'KeyK', { altKey: true })).toBe('Alt+K')
  })

  it('leaves Shift out for punctuation, whose character already includes it', () => {
    expect(press('+', 'Equal', { metaKey: true, shiftKey: true })).toBe('Cmd+Plus')
  })

  it('ignores a modifier on its own', () => {
    expect(press('Meta', 'MetaLeft', { metaKey: true })).toBeNull()
  })
})

describe('shortcuts', () => {
  it('uses the user’s keys over the defaults', () => {
    expect(resolveShortcuts({ today: 'Cmd+T' })).toMatchObject({ today: 'Cmd+T', next: 'J' })
  })

  it('shows keys the way macOS menus do', () => {
    expect(displayKey('Cmd+Shift+K')).toBe('⌘⇧K')
    expect(displayKey('Cmd+Plus')).toBe('⌘+')
  })
})
