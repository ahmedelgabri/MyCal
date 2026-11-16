/** Notion's palette, minus red, which marks today and the current time. */
const PALETTE = ['#2383e2', '#9065b0', '#4dab9a', '#d9730d', '#c14c8a', '#cb912f', '#9f6b53']

export function colorFor(index: number): string {
  return PALETTE[index % PALETTE.length] ?? '#2383e2'
}
