/** Notion's palette, minus red, which marks today and the current time. */
const PALETTE = ['#2383e2', '#9065b0', '#4dab9a', '#d9730d', '#c14c8a', '#cb912f', '#9f6b53']

export function colorFor(index: number): string {
  return PALETTE[index % PALETTE.length] ?? '#2383e2'
}

const fit = (color: string, side: 'light' | 'dark'): string =>
  `oklch(from ${color} clamp(var(--mc-ev-min-${side}), l, var(--mc-ev-max-${side})) c h)`

/**
 * A calendar's color, made fit to draw with: its hue and strength, but never so light or so dark that it
 * is lost on the ground. A yellow shows on white and a near-black on a dark window. It is a CSS color
 * that reads the limits from the tokens, so it follows the theme and light or dark without being set again.
 */
export const drawable = (color: string): string => `light-dark(${fit(color, 'light')}, ${fit(color, 'dark')})`
