import { FALLBACK_COLOR } from '../shared/sources'

/** Notion's palette, minus red, which marks today and the current time. */
const PALETTE = ['#2383e2', '#9065b0', '#4dab9a', '#d9730d', '#c14c8a', '#cb912f', '#9f6b53']
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/iu

export function colorFor(index: number): string {
  return PALETTE[index % PALETTE.length] ?? '#2383e2'
}

/** Ensures a provider or calendar color is a strict hex literal before interpolating it into CSS. */
export const safeColor = (color: string): string => (HEX_COLOR.test(color.trim()) ? color.trim() : FALLBACK_COLOR)

const fit = (color: string, side: 'light' | 'dark'): string =>
  `oklch(from ${safeColor(color)} clamp(var(--mc-ev-min-${side}), l, var(--mc-ev-max-${side})) c h)`

const drawableCache = new Map<string, string>()

/**
 * A calendar's color, made fit to draw with: its hue and strength, but never so light or so dark that it
 * is lost on the ground. A yellow shows on white and a near-black on a dark window. It is a CSS color
 * that reads the limits from the tokens, so it follows the theme and light or dark without being set again.
 */
export function drawable(color: string): string {
  const cached = drawableCache.get(color)
  if (cached !== undefined) return cached
  const result = `light-dark(${fit(color, 'light')}, ${fit(color, 'dark')})`
  if (drawableCache.size > 512) drawableCache.clear()
  drawableCache.set(color, result)
  return result
}
