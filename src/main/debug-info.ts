/** Mail addresses are in calendar IDs and in some of Google's error messages. A report carries none. */
export const withoutAddresses = (text: string): string => text.replaceAll(/[^\s"'<>/:]+@[^\s"'<>/:]+/gu, '<address>')

export interface ProblemLog {
  add: (message: string) => void
  recent: () => string[]
}

/** The last problems MyCal ran into, with their time, for a debug report. Kept in memory only. */
export function createProblemLog(limit = 30, now: () => Date = () => new Date()): ProblemLog {
  const lines: string[] = []
  let last = ''
  return {
    add(message) {
      // A sync that keeps failing would fill the log with one line.
      if (message === last) return
      last = message
      lines.push(`${now().toISOString()} ${withoutAddresses(message)}`)
      if (lines.length > limit) lines.shift()
    },
    recent: () => [...lines],
  }
}

/**
 * The text of "Copy Debug Info": facts about this MyCal and the problems it ran into. It holds no
 * event, no calendar name and no address, so a tester can paste it into an issue as it is.
 */
export function debugReport(facts: Record<string, string | number | boolean>, problems: string[]): string {
  return [
    ...Object.entries(facts).map(([name, value]) => `${name}: ${String(value)}`),
    '',
    problems.length === 0 ? 'Recent problems: none' : 'Recent problems:',
    ...problems.map((line) => `  ${line}`),
  ].join('\n')
}
