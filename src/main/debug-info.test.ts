import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { expect, it } from 'vitest'

import { createProblemLog, debugReport } from './debug-info'

it('reports facts and recent problems without any mail address', () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'mycal-problems-')), 'problems.log')
  const log = createProblemLog(file, 2, () => new Date('2026-11-18T10:00:00Z'))
  log.add('first')
  log.add('Calendar me@example.com/work@group.calendar.google.com: Not Found')
  log.add('Calendar me@example.com/work@group.calendar.google.com: Not Found')
  log.add('No connection to Google')

  // After a restart the problems are still there.
  expect(createProblemLog(file).recent()).toEqual(log.recent())
  expect(debugReport({ MyCal: '0.1.0', Accounts: 2 }, log.recent())).toBe(
    [
      'MyCal: 0.1.0',
      'Accounts: 2',
      '',
      'Recent problems:',
      '  2026-11-18T10:00:00.000Z Calendar <address>/<address>: Not Found',
      '  2026-11-18T10:00:00.000Z No connection to Google',
    ].join('\n'),
  )
})
