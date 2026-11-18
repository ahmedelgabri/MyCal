import { readFileSync, writeFileSync } from 'node:fs'

/** Mail addresses are in calendar IDs and in some of Google's error messages. A report carries none. */
export const withoutAddresses = (text: string): string => text.replaceAll(/[^\s"'<>/:]+@[^\s"'<>/:]+/gu, '<address>')

export interface ProblemLog {
  add: (message: string) => void
  recent: () => string[]
}

/**
 * The last problems MyCal ran into, with their time, for a debug report. They are kept in `file`, so
 * a problem from before a restart or a crash is still in the report.
 */
export function createProblemLog(file: string, limit = 50, now: () => Date = () => new Date()): ProblemLog {
  let lines: string[] = []
  try {
    lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit)
  } catch {
    // No problems kept yet.
  }
  let last = ''
  return {
    add(message) {
      // A sync that keeps failing would fill the log with one line.
      if (message === last) return
      last = message
      lines = [...lines, `${now().toISOString()} ${withoutAddresses(message)}`].slice(-limit)
      try {
        writeFileSync(file, `${lines.join('\n')}\n`)
      } catch {
        // The report still has them until MyCal quits.
      }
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
