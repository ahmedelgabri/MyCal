import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { _electron as electron, expect, test } from '@playwright/test'

// Another build can be checked by pointing MYCAL_PACKAGED_APP at its MyCal.app.
const BUNDLE =
  process.env['MYCAL_PACKAGED_APP'] ?? path.join(import.meta.dirname, '..', 'dist', 'mac-arm64', 'MyCal.app')

/**
 * The packaged app differs from the built code the other tests run: only the files listed in
 * electron-builder.yml are in it. A file missing from that list once stopped the app before it opened a
 * window. The packaged app refuses test mode, so this starts it with an empty profile: no accounts, and
 * so no calendar data to read or change.
 */
test('the packaged app opens its window and draws the calendar', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'mycal-packaged-'))
  const app = await electron.launch({
    executablePath: path.join(BUNDLE, 'Contents', 'MacOS', 'MyCal'),
    args: [`--user-data-dir=${profile}`],
  })
  try {
    expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true)
    const page = await app.firstWindow()
    // A build without a Google client asks for one at once, and that dialog hides the calendar behind it
    // from role queries.
    await expect(page.getByRole('columnheader', { includeHidden: true }).first()).toBeVisible()
  } finally {
    await app.close()
    await rm(profile, { recursive: true, force: true })
  }
})
