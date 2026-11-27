import { expect, it } from 'vitest'

import { caskVersion } from '../src/main/updates.ts'
import { cask } from './homebrew-cask.mjs'

it('writes a cask that MyCal can read its version from', () => {
  const file = cask({
    version: '0.2.0-412.g1a2b3c4',
    sha256: 'a'.repeat(64),
    assetUrl: 'https://api.github.com/repos/ahmedelgabri/MyCal/releases/assets/1',
  })
  expect(caskVersion(file)).toBe('0.2.0-412.g1a2b3c4')
  expect(file).toContain(`sha256 "${'a'.repeat(64)}"`)
  expect(file).toContain('url "https://api.github.com/repos/ahmedelgabri/MyCal/releases/assets/1",')
  // The `mycal` command comes with the app, on PATH.
  expect(file).toContain('binary "#{appdir}/MyCal.app/Contents/Resources/bin/mycal"')
})
