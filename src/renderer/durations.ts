/**
 * A CSS time from a custom property, in milliseconds. The build rewrites `220ms` as `.22s`, so both units
 * are read; anything else is no time at all.
 */
export function durationMs(value: string): number {
  const time = /^(\d*\.?\d+)(ms|s)$/u.exec(value.trim())
  if (!time) return 0
  return Number(time[1]) * (time[2] === 's' ? 1000 : 1)
}
